/**
 * The daemon's code worker, a thread of its own (`worker_threads`): the one
 * place tree-sitter runs in the daemon (DESIGN 8.7), so loading a grammar,
 * which takes about a tenth of a second for Kotlin's, and reading a file
 * never hold up the daemon's own thread.
 *
 * It takes a side of a file's lines and the grammar to read them with, loads
 * the grammar the first time a file of it arrives, parses the lines and sends
 * back what it found as plain data (`ParsedCode`): whether the tree has
 * errors, and on which lines. `code-reader.ts` starts it and sends it work.
 *
 * In the build it is an entry of its own, `build/cli/code-worker.js`, beside
 * the command, with the runtime's and the grammars' WebAssembly beside it
 * (`vite.cli.config.ts`, `grammar-files.ts`); from the sources, as under
 * Vitest, Node runs this file as it is.
 */
import { readFile } from 'node:fs/promises';
import { parentPort, type MessagePort } from 'node:worker_threads';
import { Language, Parser, type Node } from 'web-tree-sitter';
import { errorLinesOf, type ErrorSpan } from '#lib/core/code/parsed-code.ts';
import { GRAMMARS, type GrammarName } from '#lib/core/code/grammars.ts';
import { grammarFilesFor } from './grammar-files.ts';
import { CodeRequestIdSchema, CodeRequestSchema, type CodeReply } from './code-messages.ts';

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

/** The runtime, loaded once, before anything else. */
const runtime = Parser.init({ locateFile: () => files.runtime });

/** Each grammar's parser, made the first time a file of it arrives. */
const parsers = new Map<GrammarName, Promise<Parser>>();

function parserFor(name: GrammarName): Promise<Parser> {
	const known = parsers.get(name);
	if (known !== undefined) return known;
	const made = (async () => {
		const grammar = GRAMMARS.find((each) => each.name === name);
		if (grammar === undefined) throw new Error(`There is no grammar ${name}`);
		await runtime;
		const language = await Language.load(await readFile(files.grammar(grammar)));
		const parser = new Parser();
		parser.setLanguage(language);
		return parser;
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

/** The reply to a request: what its lines' tree holds, or why it could not be read. */
async function replyTo(message: unknown): Promise<CodeReply | undefined> {
	const request = CodeRequestSchema.safeParse(message);
	if (!request.success) {
		// Never thrown, which would end the worker and every file it has.
		const id = CodeRequestIdSchema.safeParse(message);
		if (id.success) {
			return {
				id: id.data.id,
				kind: 'failed',
				why: `It was sent what it cannot read: ${request.error.message}`
			};
		}
		say(`it was sent what it cannot read, with no id to answer: ${request.error.message}`);
		return undefined;
	}
	const { id, grammar, lines } = request.data;
	try {
		const parser = await parserFor(grammar);
		const tree = parser.parse(lines.join('\n'));
		if (tree === null) return { id, kind: 'failed', why: 'The parser gave no tree' };
		try {
			const root = tree.rootNode;
			const errorLines = root.hasError ? errorLinesOf(errorSpans(root), lines.length) : [];
			return {
				id,
				kind: 'parsed',
				found: { hasErrors: root.hasError, errorLines: [...errorLines] }
			};
		} finally {
			tree.delete();
		}
	} catch (error) {
		return { id, kind: 'failed', why: String(error) };
	}
}

port.on('message', (message: unknown) => {
	replyTo(message).then(
		(reply) => {
			if (reply !== undefined) port.postMessage(reply);
		},
		(error: unknown) => {
			say(`it could not answer: ${String(error)}`);
		}
	);
});

// Loaded at once: the worker is started only when a file is about to be read.
// Once loaded, it says it is ready, so the daemon knows it started.
void runtime.then(() => {
	const ready: CodeReply = { kind: 'ready' };
	port.postMessage(ready);
});
