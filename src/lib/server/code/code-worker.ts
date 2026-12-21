/**
 * The daemon's code worker, a thread of its own (`worker_threads`): the one
 * place tree-sitter runs in the daemon (DESIGN 8.7), so loading a grammar,
 * which takes about a tenth of a second for Kotlin's, and reading a file
 * never hold up the daemon's own thread.
 *
 * It takes a side of a file's lines and the grammar to read them with, loads
 * the grammar the first time a file of it arrives, parses the lines and sends
 * back what it found as plain data (`ParsedCode`): whether the tree has
 * errors, and on which lines, and, for a grammar with a pack, what the pack's
 * tag query finds (`tags-of.ts`), with which WebAssembly it read it. It says
 * when it starts on a file, so the time limit counts from there, and says
 * whose a failure is: the grammar's, the request's or the file's.
 * `code-reader.ts` starts it and sends it work.
 *
 * In the build it is an entry of its own, `build/cli/code-worker.js`, beside
 * the command, with the runtime's and the grammars' WebAssembly beside it
 * (`vite.cli.config.ts`, `grammar-files.ts`); from the sources, as under
 * Vitest, Node runs this file as it is.
 */
import { readFile } from 'node:fs/promises';
import { parentPort, type MessagePort } from 'node:worker_threads';
import { Language, Parser, Query, type Node } from 'web-tree-sitter';
import { errorLinesOf, type ErrorSpan } from '#lib/core/code/parsed-code.ts';
import { GRAMMARS, type GrammarName } from '#lib/core/code/grammars.ts';
import { bytesHash, grammarFilesFor, wasmIdentity } from './grammar-files.ts';
import { CodeRequestIdSchema, CodeRequestSchema, type CodeReply } from './code-messages.ts';
import { PACKS } from './packs/packs.ts';
import { COLOUR_QUERIES, treeColours } from './tree-colours.ts';
import { tagsOf } from './tags-of.ts';

function workerPort(): MessagePort {
	if (parentPort === null) throw new Error('The code worker runs only as a worker thread');
	return parentPort;
}
const port = workerPort();

const files = grammarFilesFor(import.meta.url);

/** What the worker says it could not do, on standard error, which reaches the daemon's log. */
function say(line: string): void {
	process.stderr.write(`The code worker: ${line}\n`);
}

/** The runtime, loaded once, before anything else, with the hash of its WebAssembly. */
const runtime = (async () => {
	const bytes = await readFile(files.runtime);
	await Parser.init({ wasmBinary: bytes, locateFile: () => files.runtime });
	return bytesHash(bytes);
})();

/** A grammar's parser, its pack's tag query when it has a pack, and the WebAssembly loaded. */
interface Reading {
	readonly parser: Parser;
	readonly colours: Query | undefined;
	readonly query: Query | undefined;
	readonly wasm: string;
}

/** Each grammar's parser and query, made the first time a file of it arrives. */
const parsers = new Map<GrammarName, Promise<Reading>>();

function parserFor(name: GrammarName): Promise<Reading> {
	const known = parsers.get(name);
	if (known !== undefined) return known;
	const made = (async () => {
		const grammar = GRAMMARS.find((each) => each.name === name);
		if (grammar === undefined) throw new Error(`There is no grammar ${name}`);
		const runtimeHash = await runtime;
		const bytes = await readFile(files.grammar(grammar));
		const language = await Language.load(bytes);
		const parser = new Parser();
		parser.setLanguage(language);
		const pack = PACKS.get(name);
		let colours: Query | undefined;
		const query = COLOUR_QUERIES[name];
		if (query !== undefined) {
			try {
				colours = new Query(language, query);
			} catch (error) {
				say(`Cannot load ${name} colours: ${String(error)}`);
			}
		}
		return {
			parser,
			colours,
			query: pack === undefined ? undefined : new Query(language, pack.tags),
			wasm: wasmIdentity(runtimeHash, bytesHash(bytes))
		};
	})();
	// A grammar that failed to load is tried again with the next file of it.
	made.catch(() => parsers.delete(name));
	parsers.set(name, made);
	return made;
}

/** Where the tree's error and missing nodes are, looking only under nodes that have one. */
function errorSpans(root: Node): readonly ErrorSpan[] {
	const spans: ErrorSpan[] = [];
	const waiting: Node[] = [root];
	for (let node = waiting.pop(); node !== undefined; node = waiting.pop()) {
		if (node.isError || node.isMissing) {
			spans.push({ start: node.startPosition, end: node.endPosition });
		} else if (node.hasError) {
			waiting.push(...node.children);
		}
	}
	return spans;
}

/**
 * Answers a request: what its lines' tree holds, or why it could not be read.
 * Once the grammar is loaded, it says it started, parses and replies with
 * nothing in between, so the two bracket exactly one parse.
 */
async function answer(message: unknown): Promise<void> {
	const reply = await replyTo(message, (started) => {
		port.postMessage(started);
	});
	if (reply === undefined) return;
	const parts = reply.kind === 'parsed' ? reply.colours : undefined;
	port.postMessage(reply, parts === undefined ? [] : [parts.runs.buffer, parts.starts.buffer]);
}

/** The reply to a request, saying with `start` when it starts parsing. */
async function replyTo(
	message: unknown,
	start: (started: CodeReply) => void
): Promise<CodeReply | undefined> {
	const request = CodeRequestSchema.safeParse(message);
	if (!request.success) {
		// Never thrown, which would end the worker and every file it has.
		const id = CodeRequestIdSchema.safeParse(message);
		if (id.success) {
			return {
				id: id.data.id,
				kind: 'failed',
				cause: 'request',
				why: `It was sent what it cannot read: ${request.error.message}`
			};
		}
		say(`it was sent what it cannot read, with no id to answer: ${request.error.message}`);
		return undefined;
	}
	const { id, grammar, lines, mode = 'tags' } = request.data;
	let reading: Reading;
	try {
		reading = await parserFor(grammar);
	} catch (error) {
		// Nothing to do with the file: the next file of it tries again.
		return { id, kind: 'failed', cause: 'grammar', why: String(error) };
	}
	const { parser, query, wasm } = reading;
	// Timed from now, not from when it was sent.
	start({ kind: 'started', id });
	try {
		const source = lines.join('\n');
		const tree = parser.parse(source);
		if (tree === null)
			return { id, kind: 'failed', cause: 'parse', why: 'The parser gave no tree' };
		try {
			const root = tree.rootNode;
			const errorLines = root.hasError ? errorLinesOf(errorSpans(root), lines.length) : [];
			const pack = PACKS.get(grammar);
			const tags =
				mode === 'colours' || pack === undefined || query === undefined
					? undefined
					: tagsOf(root, source, query, pack);
			// A malformed file or a failed colour query falls back to Shiki.
			// Neither should prevent the declaration reader getting its tags.
			let colours;
			if (mode !== 'tags' && !root.hasError && reading.colours !== undefined) {
				try {
					colours = treeColours(root, source, lines, reading.colours).parts;
				} catch (error) {
					say(`Cannot colour ${grammar}: ${String(error)}`);
				}
			}
			return {
				id,
				kind: 'parsed',
				colours,
				wasm,
				found: {
					hasErrors: root.hasError,
					errorLines: [...errorLines],
					...(tags === undefined ? {} : { tags })
				}
			};
		} finally {
			tree.delete();
		}
	} catch (error) {
		return { id, kind: 'failed', cause: 'parse', why: String(error) };
	}
}

/** The requests, answered one at a time, in the order they came. */
let answering: Promise<void> = Promise.resolve();

port.on('message', (message: unknown) => {
	answering = answering
		.then(() => answer(message))
		.catch((error: unknown) => {
			say(`it could not answer: ${String(error)}`);
		});
});

// Loaded at once: the worker is started only when a file is about to be read.
// Once loaded, it says it is ready, so the daemon knows it started.
void runtime.then(() => {
	const ready: CodeReply = { kind: 'ready' };
	port.postMessage(ready);
});
