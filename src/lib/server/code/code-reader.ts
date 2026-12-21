/**
 * The daemon's side of its code worker (`code-worker.ts`): reading a side of
 * a file with its language's grammar off the daemon's own thread (DESIGN 8.7).
 * A file in a language with no grammar (`grammarOf`) gives no result, and
 * starts no worker.
 *
 * The worker is started when the first file with a grammar arrives, and ended
 * with `close`, which the report service calls when it closes. It holds the
 * process open only while it has work, so it never keeps a test's process
 * alive. At most `MOST_AT_ONCE` files are with it at a time; the rest wait
 * here in order, at most `MOST_WAITING` of them, and one more is refused at
 * once. Should the worker end, as it would if it ran out of memory, or still
 * have a file `CODE_TIME_LIMIT_MS` after it said it started on it, when it is
 * ended and that file is answered as too long. A file the worker had started
 * on when it ended otherwise is answered as failed, since it may be why; the
 * other files it had, held up behind it, are given to the next worker, once,
 * and answered as unavailable if they are held up again, never left waiting.
 * A new worker is started for them and for the next. A file that went wrong
 * while it was parsed ends the worker too, since what went wrong may have
 * damaged it. A worker that
 * ends before it says it is ready, as from an incomplete install, or is still
 * not ready `CODE_START_LIMIT_MS` after it was started, when it is ended, has
 * failed to start; after `MOST_FAILED_STARTS` such starts in a row it is not
 * started again until the daemon is: reading code is off, said once in the log.
 */
import { PackedColours } from '../highlight/packed-colours.ts';
import { Worker } from 'node:worker_threads';
import { grammarOf } from '#lib/core/code/grammars.ts';
import type { ParsedCode } from '#lib/core/code/parsed-code.ts';
import type { Language } from '#lib/core/highlight/language.ts';
import { lineNumberOf } from '#lib/core/line-number.tiny.ts';
import { textColumnOf } from '#lib/core/code/text-column.tiny.ts';
import type { LineText } from '#lib/core/line-text.tiny.ts';
import { err, ok, type Result } from '#lib/core/result.ts';
import { CodeReplySchema, type CodeRequest, type TagsMessage } from './code-messages.ts';
import { parseCodeHeader } from '#lib/core/code/code-header.tiny.ts';
import { parseCodeName } from '#lib/core/code/code-name.tiny.ts';
import { parseLineLead } from '#lib/core/code/line-lead.tiny.ts';
import type { CodeDefinition, CodeImport, CodeReference, CodeTags } from '#lib/core/code/tags.ts';
import { parseTextHash } from '#lib/core/code/text-hash.tiny.ts';

/** How many files the worker has at once. */
export const MOST_AT_ONCE = 4;
/** How many more may wait for it; one past that is refused. */
export const MOST_WAITING = 1024;
/**
 * How long the worker may have a file, from when it took it, before it is
 * ended: 30 seconds, far past the 50 milliseconds a file of 2,000 lines takes.
 */
export const CODE_TIME_LIMIT_MS = 30_000;
/**
 * How long a worker may take to say it is ready, from when it was started,
 * before it is ended as a failed start: 10 seconds, far past the tenth of a
 * second loading the runtime takes.
 */
export const CODE_START_LIMIT_MS = 10_000;
/** How many starts in a row that end before the worker is ready turn reading code off. */
export const MOST_FAILED_STARTS = 3;

/**
 * The worker's file, beside this module: from the sources, the TypeScript
 * itself, which Node runs as it is; in the build, the worker's own entry
 * beside the command, `build/cli/code-worker.js`. The name is not written
 * inside `new URL`, so the build leaves it alone.
 */
const workerFile = import.meta.url.endsWith('.ts') ? './code-worker.ts' : './code-worker.js';
export const CODE_WORKER: URL = new URL(workerFile, import.meta.url);

/**
 * Why a file was not read. `unavailable` has nothing to do with the file: the
 * worker ended while it had it (`ended`), was stopped (`closed`), had too much
 * waiting (`busy`), could not be started (`off`), could not load the grammar
 * (`grammar`) or could not read what it was sent (`request`). `failed` is the
 * file's own: parsing it went wrong, or took longer than the time limit, when
 * the worker was ended over it (`tooLong`) and the other files it had are
 * `ended`.
 */
export type CodeFailure =
	| {
			readonly kind: 'unavailable';
			readonly why: 'ended' | 'closed' | 'busy' | 'off' | 'grammar' | 'request';
			readonly detail?: string;
	  }
	| { readonly kind: 'failed'; readonly why: string; readonly tooLong?: true };

/** What a side of a file's lines hold, and which WebAssembly read it (`wasmIdentity`). */
export type CodeRead = ParsedCode & { readonly wasm: string; readonly colours?: PackedColours };

/** What a side of a file's lines hold, read with the grammar of `language`; undefined when it has none. */
export type ReadCode = (
	lines: readonly LineText[],
	language: Language,
	mode?: CodeRequest['mode']
) => Promise<Result<CodeRead | undefined, CodeFailure>>;

type Answer = (result: Result<CodeRead, CodeFailure>) => void;

interface Job {
	readonly request: CodeRequest;
	readonly answer: Answer;
	/** Whether it was given back to wait for another worker once already. */
	givenBack?: true;
}

/**
 * A file with the worker, the timer that ends the worker should it keep it too
 * long, and whether the worker has started on it, so that only then is it
 * the file's own fault.
 */
interface Working {
	readonly job: Job;
	timer: NodeJS.Timeout | undefined;
	started: boolean;
}

export interface CodeReaderOptions {
	/** The worker to run; tests give the built one, or a stand-in. */
	readonly file?: URL;
	/** How long the worker may have a file; tests give a short one. */
	readonly timeLimitMs?: number;
	/** How long the worker may take to be ready; tests give a short one. */
	readonly startLimitMs?: number;
}

export class CodeReader {
	readonly #file: URL;
	readonly #timeLimitMs: number;
	readonly #startLimitMs: number;
	/** The timer that ends the running worker should it not be ready in time. */
	#startTimer: NodeJS.Timeout | undefined;
	readonly #log: (line: string) => void;
	#worker: Worker | undefined;
	/** Whether the running worker has said it is ready. */
	#ready = false;
	/** Starts in a row that ended before the worker was ready. */
	#failedStarts = 0;
	/** Set once reading code is off, the worker never started again. */
	#off = false;
	readonly #waiting: Job[] = [];
	/** The files with the worker now, by request id. */
	readonly #working = new Map<number, Working>();
	#nextId = 0;
	#closed = false;

	/** `log` hears when the worker ends and why reading code is off. */
	constructor(log: (line: string) => void, options: CodeReaderOptions = {}) {
		this.#log = log;
		this.#file = options.file ?? CODE_WORKER;
		this.#timeLimitMs = options.timeLimitMs ?? CODE_TIME_LIMIT_MS;
		this.#startLimitMs = options.startLimitMs ?? CODE_START_LIMIT_MS;
	}

	/** Whether a worker is running now. */
	get running(): boolean {
		return this.#worker !== undefined;
	}

	readonly read: ReadCode = (lines, language, mode) => {
		const grammar = grammarOf(language);
		if (grammar === undefined) return Promise.resolve(ok(undefined));
		if (this.#closed) return Promise.resolve(err({ kind: 'unavailable', why: 'closed' }));
		if (this.#off) return Promise.resolve(err({ kind: 'unavailable', why: 'off' }));
		if (this.#waiting.length >= MOST_WAITING) {
			return Promise.resolve(err({ kind: 'unavailable', why: 'busy' }));
		}
		return new Promise((answer) => {
			const id = this.#nextId;
			this.#nextId += 1;
			this.#waiting.push({
				request: { id, grammar: grammar.name, mode, lines: [...lines] },
				answer
			});
			this.#send();
		});
	};

	/** Ends the worker, answering every file not yet read. Nothing is read afterwards. */
	async close(): Promise<void> {
		this.#closed = true;
		const worker = this.#worker;
		this.#worker = undefined;
		clearTimeout(this.#startTimer);
		this.#answerAll({ kind: 'unavailable', why: 'closed' });
		if (worker !== undefined) await worker.terminate();
	}

	#answerAll(failure: CodeFailure): void {
		this.#answerWorking(failure);
		for (const job of this.#waiting.splice(0)) job.answer(err(failure));
	}

	#answerWorking(failure: CodeFailure): void {
		const lost = [...this.#working.values()];
		this.#working.clear();
		for (const { job, timer } of lost) {
			clearTimeout(timer);
			job.answer(err(failure));
		}
	}

	/** Hands the worker what it has room for, starting it if need be. */
	#send(): void {
		while (!this.#off && !this.#closed && this.#working.size < MOST_AT_ONCE) {
			const job = this.#waiting.shift();
			if (job === undefined) break;
			const worker = this.#started();
			const working: Working = { job, timer: undefined, started: false };
			this.#working.set(job.request.id, working);
			if (this.#ready) this.#timed(working, worker);
			worker.postMessage(job.request);
		}
		// Held open only while it has work.
		if (this.#working.size > 0) this.#worker?.ref();
		else this.#worker?.unref();
	}

	/**
	 * Starts the time limit on a file the worker now has, again when it says
	 * it started on it. Past it, the worker is ended: the file is answered as
	 * too long when the worker had started on it, and otherwise, held up
	 * behind another, as ended. A file not started on waits longer while
	 * another is, since that one's own limit decides.
	 */
	#timed(working: Working, worker: Worker): void {
		clearTimeout(working.timer);
		working.timer = setTimeout(() => {
			if (this.#worker !== worker) return;
			// Waiting behind a file the worker started on, whose own time limit decides.
			if (!working.started && [...this.#working.values()].some((other) => other.started)) {
				this.#timed(working, worker);
				return;
			}
			const seconds = String(this.#timeLimitMs / 1000);
			this.#log(`The code worker took longer than ${seconds} seconds over a file; ending it.`);
			if (working.started) {
				this.#working.delete(working.job.request.id);
				working.job.answer(
					err({ kind: 'failed', why: `it took longer than ${seconds} seconds`, tooLong: true })
				);
			}
			void worker.terminate();
			this.#ended(`it took longer than ${seconds} seconds`);
		}, this.#timeLimitMs);
		// The worker, held open while it has work, holds the process open.
		working.timer.unref();
	}

	#started(): Worker {
		if (this.#worker !== undefined) return this.#worker;
		const worker = new Worker(this.#file);
		this.#worker = worker;
		this.#ready = false;
		this.#startTimer = setTimeout(() => {
			if (this.#worker !== worker || this.#ready) return;
			const seconds = String(this.#startLimitMs / 1000);
			this.#log(`The code worker was not ready after ${seconds} seconds; ending it.`);
			void worker.terminate();
			this.#ended(`it was not ready after ${seconds} seconds`);
		}, this.#startLimitMs);
		// Only while the worker has work, which holds the process open itself, does it matter.
		this.#startTimer.unref();
		worker.on('message', (message: unknown) => {
			if (this.#worker !== worker) return;
			this.#received(message, worker);
		});
		worker.on('error', (error) => {
			this.#log(`The code worker failed: ${String(error)}`);
		});
		worker.on('exit', (code) => {
			if (this.#worker !== worker) return;
			this.#ended(`exit code ${String(code)}`);
		});
		return worker;
	}

	/** The running worker has ended, or been ended: what it had is answered, and what waits is sent on. */
	#ended(why: string): void {
		const wasReady = this.#ready;
		this.#worker = undefined;
		clearTimeout(this.#startTimer);
		this.#ready = false;
		const had = [...this.#working.values()];
		this.#working.clear();
		const back: Job[] = [];
		for (const { job, timer, started } of had) {
			clearTimeout(timer);
			if (started) {
				// It ended while it read this file: the file may be why, so it is the file's failure.
				job.answer(err({ kind: 'failed', why: `the code worker ended while it read it (${why})` }));
			} else if (wasReady && job.givenBack !== true) {
				// Not started on, held up behind another: the next worker reads it, once.
				job.givenBack = true;
				back.push(job);
			} else {
				job.answer(err({ kind: 'unavailable', why: 'ended', detail: why }));
			}
		}
		this.#waiting.unshift(...back);
		if (wasReady) {
			this.#failedStarts = 0;
		} else {
			this.#failedStarts += 1;
			if (this.#failedStarts >= MOST_FAILED_STARTS) {
				this.#off = true;
				this.#log(
					`Reading code is off until diff delver is started again: the code worker ended ${String(this.#failedStarts)} times in a row before it was ready (last, ${why}).`
				);
				this.#answerAll({ kind: 'unavailable', why: 'off' });
				return;
			}
		}
		this.#log(`The code worker ended (${why}); starting another when needed.`);
		this.#send();
	}

	#received(message: unknown, worker: Worker): void {
		const reply = CodeReplySchema.safeParse(message);
		if (!reply.success) {
			this.#log(`The code worker sent what cannot be read: ${reply.error.message}`);
			return;
		}
		if (!this.#ready) {
			this.#ready = true;
			clearTimeout(this.#startTimer);
			// What it was given while it was getting ready is timed from now.
			for (const working of this.#working.values()) {
				if (working.timer === undefined) this.#timed(working, worker);
			}
		}
		const { data } = reply;
		if (data.kind === 'ready') return;
		const working = this.#working.get(data.id);
		if (working === undefined) return;
		if (data.kind === 'started') {
			working.started = true;
			this.#timed(working, worker);
			return;
		}
		this.#working.delete(data.id);
		clearTimeout(working.timer);
		const { answer } = working.job;
		if (data.kind === 'failed') {
			switch (data.cause) {
				case 'grammar':
				case 'request':
					answer(err({ kind: 'unavailable', why: data.cause, detail: data.why }));
					break;
				case 'parse': {
					answer(err({ kind: 'failed', why: data.why }));
					// What went wrong may have left the worker damaged: another is started.
					this.#log(`The code worker failed over a file (${data.why}); ending it.`);
					void worker.terminate();
					this.#ended('it failed over a file');
					return;
				}
				default: {
					const never: never = data.cause;
					return never;
				}
			}
		} else {
			const { hasErrors, errorLines, tags } = data.found;
			const read = tags === undefined ? ok(undefined) : tagsFromMessage(tags);
			if (read.ok) {
				let colours: PackedColours | undefined;
				if (data.colours !== undefined) {
					try {
						const packed = PackedColours.fromParts(data.colours.runs, data.colours.starts);
						if (packed.lineCount === working.job.request.lines.length) colours = packed;
					} catch (error) {
						this.#log(`Invalid tree colours: ${String(error)}`);
					}
				}
				answer(
					ok({
						hasErrors,
						errorLines: errorLines.map(lineNumberOf),
						tags: read.value,
						...(colours === undefined ? {} : { colours }),
						wasm: data.wasm
					})
				);
			} else {
				answer(err({ kind: 'failed', why: read.error }));
			}
		}
		this.#send();
	}
}

/** The tags the worker sent, as tiny types, or why they cannot be. */
export function tagsFromMessage(message: TagsMessage): Result<CodeTags, string> {
	const definitions: CodeDefinition[] = [];
	for (const each of message.definitions) {
		const name = parseCodeName(each.name);
		const header = parseCodeHeader(each.header);
		const lead = parseLineLead(each.headerLead);
		const text = parseTextHash(each.text);
		const shape = parseTextHash(each.shape);
		const { scope, value } = each;
		if (
			!name.ok ||
			!header.ok ||
			!lead.ok ||
			!text.ok ||
			!shape.ok ||
			each.last < each.first ||
			(scope !== undefined && scope.last < scope.first) ||
			(value !== undefined && value.to.line < value.from.line) ||
			each.headerAt.length !== each.header.split('\n').length
		) {
			return err(`a definition it found cannot be read: ${each.name}`);
		}
		if (each.parent !== undefined && each.parent >= definitions.length) {
			return err(`a definition it found is inside one after it: ${each.name}`);
		}
		definitions.push({
			kind: each.kind,
			name: name.value,
			parent: each.parent,
			local: each.local,
			first: lineNumberOf(each.first),
			last: lineNumberOf(each.last),
			...(scope === undefined
				? {}
				: { scope: { first: lineNumberOf(scope.first), last: lineNumberOf(scope.last) } }),
			...(value === undefined
				? {}
				: {
						value: {
							from: {
								line: lineNumberOf(value.from.line),
								column: textColumnOf(value.from.column)
							},
							to: { line: lineNumberOf(value.to.line), column: textColumnOf(value.to.column) }
						}
					}),
			header: header.value,
			headerAt: each.headerAt.map((at) => ({
				line: lineNumberOf(at.line),
				column: textColumnOf(at.column)
			})),
			headerLead: lead.value,
			text: text.value,
			shape: shape.value
		});
	}
	const references: CodeReference[] = [];
	for (const each of message.references) {
		const name = parseCodeName(each.name);
		if (!name.ok) return err(`a name it found cannot be read: ${each.name}`);
		references.push({
			name: name.value,
			line: lineNumberOf(each.line),
			column: textColumnOf(each.column)
		});
	}
	const imports: CodeImport[] = [];
	for (const each of message.imports) {
		const name = parseCodeName(each.name);
		if (!name.ok) return err(`an import it found cannot be read: ${each.name}`);
		imports.push({ name: name.value, member: each.member });
	}
	const declared = message.package === undefined ? undefined : parseCodeName(message.package);
	if (declared?.ok === false) return err(`its package cannot be read: ${declared.error.value}`);
	return ok({ definitions, references, imports, package: declared?.value });
}
