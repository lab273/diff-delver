/**
 * The daemon's side of its highlighting worker (`highlight-worker.ts`):
 * colouring a side of a file off the daemon's own thread, so a grammar
 * prepared the first time its language is used (half a second for C++) holds
 * up no other request.
 *
 * The worker is started when first needed, or before, when a page is about
 * to ask for colours (`prepare`), and ended with `close`, which the
 * report service calls when it closes. It holds the process open only while
 * it has work, so it never keeps a test's process alive. At most
 * `MOST_AT_ONCE` files are with it at a time, taking turns slice by slice;
 * the rest wait here in order, at most `MOST_WAITING` of them, and one more is
 * refused at once. Should the worker end, as it would if it ran out of
 * memory, or still have a file `COLOUR_TIME_LIMIT_MS` after it took it (from
 * when it was ready, its highlighter made, if the file came before), as
 * when a grammar's pattern backtracks without end on some line, when it is
 * ended, the files it had are answered as unavailable, never left waiting,
 * and a new worker is started for those still waiting and for the next. A
 * file the worker kept past the time limit is answered as `too-long` instead,
 * but only when the worker has said nothing for `SILENT_TO_BLAME_MS`, as when
 * it is stuck on one slice: the file it last said it was colouring, or, when
 * it said nothing of the files it has, the one file it had, if it had only
 * one. Files
 * taking turns are each named before their slices, so a silence that long is
 * never two slow files sharing the worker. A file waiting with the same lines
 * and language as the one answered `too-long` is answered so too, never sent.
 * A worker that ends `MOST_FAILED_STARTS` times in a row before it says it
 * is ready, as from an incomplete install, is not started again until the
 * daemon is: colouring is off, said once in the log, and files are shown
 * plain.
 */
import { Worker } from 'node:worker_threads';
import type { Language } from '#lib/core/highlight/language.ts';
import type { LineText } from '#lib/core/line-text.tiny.ts';
import { err, ok, type Result } from '#lib/core/result.ts';
import { PackedColours } from './packed-colours.ts';
import { ColourReplySchema, type ColourRequest } from './worker-messages.ts';

/** How many files the worker colours at once, taking turns between their slices. */
export const MOST_AT_ONCE = 4;
/** How many more may wait for it; one past that is refused. */
export const MOST_WAITING = 256;
/**
 * How long the worker may have a file, from when it took it, before it is
 * ended: 30 seconds, far past what any file within the limits on colouring
 * takes (`limits.ts`), so it never decides how an ordinary file is coloured.
 */
export const COLOUR_TIME_LIMIT_MS = 30_000;
/**
 * How long the worker must have said nothing, when the time limit passes, for
 * the file it was on to be blamed: 5 seconds, a sixth of the time limit and far
 * past one slice (`highlighter.ts`), while files taking turns are named about
 * every slice. Shorter, the worker is ended with every file answered as
 * `ended`, as a file that is slow but not stuck should be.
 */
export const SILENT_TO_BLAME_MS = 5_000;
/** How many starts in a row that end before the worker is ready turn colouring off. */
export const MOST_FAILED_STARTS = 3;

/**
 * The worker's file, beside this module: from the sources, as under Vitest or
 * `pnpm dev`, the TypeScript itself, which Node runs as it is; in the build,
 * the worker's own entry beside the command, `build/cli/highlight-worker.js`.
 * The name is not written inside `new URL`, so the build leaves it alone.
 */
const workerFile = import.meta.url.endsWith('.ts')
	? './highlight-worker.ts'
	: './highlight-worker.js';
export const HIGHLIGHT_WORKER: URL = new URL(workerFile, import.meta.url);

/**
 * Why a file was not coloured. `unavailable` has nothing to do with the file:
 * the worker ended while it had it (`ended`, as when another file kept it past
 * the time limit), was stopped (`closed`), had too much waiting (`busy`) or
 * could not be started (`off`), and the file is coloured when next asked for.
 * `failed` is the file's own: colouring it went wrong. `too-long` is the
 * file's own too: the worker was ended for keeping it past the time limit, so
 * asking again would cost as long again.
 */
export type ColourFailure =
	| {
			readonly kind: 'unavailable';
			readonly why: 'ended' | 'closed' | 'busy' | 'off';
			readonly detail?: string;
	  }
	| { readonly kind: 'failed'; readonly why: string }
	| { readonly kind: 'too-long'; readonly seconds: number };

/** A number of seconds in words. */
function inSeconds(seconds: number): string {
	return `${String(seconds)} ${seconds === 1 ? 'second' : 'seconds'}`;
}

/** A colour failure in words, for the log. */
export function describeColourFailure(failure: ColourFailure): string {
	switch (failure.kind) {
		case 'failed':
			return failure.why;
		case 'too-long':
			return `The highlighting worker took longer than ${inSeconds(failure.seconds)} over it`;
		case 'unavailable': {
			const what = {
				ended: 'The highlighting worker ended while colouring it',
				closed: 'The highlighting worker was stopped',
				busy: 'Too many files were waiting to be coloured',
				off: 'Colouring is off, since the highlighting worker could not be started'
			}[failure.why];
			return failure.detail === undefined ? what : `${what}: ${failure.detail}`;
		}
		default: {
			const never: never = failure;
			return never;
		}
	}
}

/** Colours a whole side of a file, packed, or says why it could not. */
export type Colour = (
	lines: readonly LineText[],
	language: Language
) => Promise<Result<PackedColours, ColourFailure>>;

/** Whether two requests are the same file: the same language and lines. */
function sameFile(a: ColourRequest, b: ColourRequest): boolean {
	return (
		a.language === b.language &&
		a.lines.length === b.lines.length &&
		a.lines.every((line, i) => line === b.lines[i])
	);
}

type Answer = (result: Result<PackedColours, ColourFailure>) => void;

interface Job {
	readonly request: ColourRequest;
	readonly answer: Answer;
}

/**
 * A file with the worker, and the timer that ends the worker should it keep
 * it too long, set once the worker is ready to take it.
 */
interface Working {
	readonly job: Job;
	timer: NodeJS.Timeout | undefined;
}

export interface ColourWorkerOptions {
	/** The worker to run; tests give a stand-in. */
	readonly file?: URL;
	/** How long the worker may have a file; tests give a short one. */
	readonly timeLimitMs?: number;
	/** How long the worker must have said nothing to blame a file; tests give a short one with a short time limit. */
	readonly silentToBlameMs?: number;
}

export class ColourWorker {
	readonly #file: URL;
	readonly #timeLimitMs: number;
	readonly #silentToBlameMs: number;
	readonly #log: (line: string) => void;
	#worker: Worker | undefined;
	/** Whether the running worker has said it is ready. */
	#ready = false;
	/** The file the running worker last said it was colouring, by request id. */
	#colouring: number | undefined;
	/** When the running worker last said anything, by `performance.now()`. */
	#heardAt = 0;
	/** Starts in a row that ended before the worker was ready. */
	#failedStarts = 0;
	/** Set once colouring is off, the worker never started again. */
	#off = false;
	readonly #waiting: Job[] = [];
	/** The files with the worker now, by request id. */
	readonly #working = new Map<number, Working>();
	#nextId = 0;
	#closed = false;

	/** `log` hears when the worker ends and why colouring is off. */
	constructor(log: (line: string) => void, options: ColourWorkerOptions = {}) {
		this.#log = log;
		this.#file = options.file ?? HIGHLIGHT_WORKER;
		this.#timeLimitMs = options.timeLimitMs ?? COLOUR_TIME_LIMIT_MS;
		this.#silentToBlameMs = options.silentToBlameMs ?? SILENT_TO_BLAME_MS;
	}

	/** The colours of a whole side of a file, worked out by the worker. */
	readonly colour: Colour = (lines, language) => {
		if (this.#closed) return Promise.resolve(err({ kind: 'unavailable', why: 'closed' }));
		if (this.#off) return Promise.resolve(err({ kind: 'unavailable', why: 'off' }));
		if (this.#waiting.length >= MOST_WAITING) {
			return Promise.resolve(err({ kind: 'unavailable', why: 'busy' }));
		}
		return new Promise((answer) => {
			const id = this.#nextId;
			this.#nextId += 1;
			this.#waiting.push({ request: { id, lines: [...lines], language }, answer });
			this.#send();
		});
	};

	/**
	 * Starts the worker, if it is not running, so that it is ready by the time
	 * colours are first asked for: loading it and making its highlighter take
	 * a fifth of a second. It holds the process open no more than before.
	 */
	prepare(): void {
		if (this.#closed || this.#off) return;
		this.#started();
		this.#send();
	}

	/** Ends the worker, answering every file not yet coloured. Nothing is coloured afterwards. */
	async close(): Promise<void> {
		this.#closed = true;
		const worker = this.#worker;
		this.#worker = undefined;
		this.#answerAll({ kind: 'unavailable', why: 'closed' });
		if (worker !== undefined) await worker.terminate();
	}

	/** Answers every file with the worker and every one waiting with `failure`. */
	#answerAll(failure: ColourFailure): void {
		this.#answerWorking(failure);
		for (const job of this.#waiting.splice(0)) job.answer(err(failure));
	}

	/** Answers every file with the worker with `failure`. */
	#answerWorking(failure: ColourFailure): void {
		const lost = [...this.#working.values()];
		this.#working.clear();
		for (const { job, timer } of lost) {
			clearTimeout(timer);
			job.answer(err(failure));
		}
	}

	/** Hands the worker what it has room for, starting it if need be. */
	#send(): void {
		while (!this.#off && this.#working.size < MOST_AT_ONCE) {
			const job = this.#waiting.shift();
			if (job === undefined) break;
			const worker = this.#started();
			const working: Working = { job, timer: undefined };
			this.#working.set(job.request.id, working);
			if (this.#ready) this.#timed(working, worker);
			worker.postMessage(job.request);
		}
		// Held open only while it has work.
		if (this.#working.size > 0) this.#worker?.ref();
		else this.#worker?.unref();
	}

	/** Starts the time limit on a file the worker now has. */
	#timed(working: Working, worker: Worker): void {
		working.timer = setTimeout(() => {
			// One turn later, so what the worker said while this thread was busy is heard first.
			setImmediate(() => {
				this.#tooLong(worker);
			});
		}, this.#timeLimitMs);
		// The worker, held open while it has work, holds the process open.
		working.timer.unref();
	}

	#started(): Worker {
		if (this.#worker !== undefined) return this.#worker;
		const worker = new Worker(this.#file);
		this.#worker = worker;
		this.#ready = false;
		this.#colouring = undefined;
		this.#heardAt = performance.now();
		worker.on('message', (message: unknown) => {
			if (this.#worker !== worker) return;
			this.#heardAt = performance.now();
			this.#received(message, worker);
		});
		worker.on('error', (error) => {
			this.#log(`The highlighting worker failed: ${String(error)}`);
		});
		worker.on('exit', (code) => {
			if (this.#worker !== worker) return;
			this.#ended(`exit code ${String(code)}`);
		});
		return worker;
	}

	/**
	 * The worker kept a file past the time limit: it is ended, the file it was
	 * on answered as too long, if it is known and the worker has been silent long
	 * enough to be stuck on it, with any waiting that are the same file, and
	 * another started for what waits.
	 */
	#tooLong(worker: Worker): void {
		if (this.#worker !== worker) return;
		const limit = this.#timeLimitMs / 1000;
		const seconds = inSeconds(limit);
		this.#log(`The highlighting worker took longer than ${seconds} over a file; ending it.`);
		void worker.terminate();
		const stuck = performance.now() - this.#heardAt >= this.#silentToBlameMs;
		const culprit = stuck ? this.#culprit() : undefined;
		if (culprit !== undefined) {
			const failure: ColourFailure = { kind: 'too-long', seconds: limit };
			this.#working.delete(culprit.job.request.id);
			clearTimeout(culprit.timer);
			culprit.job.answer(err(failure));
			const same = this.#waiting.filter((job) => sameFile(job.request, culprit.job.request));
			for (const job of same) {
				this.#waiting.splice(this.#waiting.indexOf(job), 1);
				job.answer(err(failure));
			}
		}
		this.#ended(`it took longer than ${seconds}`);
	}

	/**
	 * The file the worker is stuck on: the one it last said it was colouring,
	 * or, if it said nothing of those it has, the one file it has, if only one.
	 */
	#culprit(): Working | undefined {
		const said = this.#colouring === undefined ? undefined : this.#working.get(this.#colouring);
		if (said !== undefined) return said;
		const [only, ...others] = this.#working.values();
		return others.length === 0 ? only : undefined;
	}

	/** The running worker has ended, or been ended: what it had is answered, and what waits is sent on. */
	#ended(why: string): void {
		const wasReady = this.#ready;
		this.#worker = undefined;
		this.#ready = false;
		this.#answerWorking({ kind: 'unavailable', why: 'ended', detail: why });
		if (wasReady) {
			this.#failedStarts = 0;
		} else {
			this.#failedStarts += 1;
			if (this.#failedStarts >= MOST_FAILED_STARTS) {
				this.#off = true;
				this.#log(
					`Colouring is off until diff delver is started again: the highlighting worker ended ${String(this.#failedStarts)} times in a row before it was ready (last, ${why}). Files are shown plain.`
				);
				this.#answerAll({ kind: 'unavailable', why: 'off' });
				return;
			}
		}
		this.#log(`The highlighting worker ended (${why}); starting another when needed.`);
		this.#send();
	}

	#received(message: unknown, worker: Worker): void {
		const reply = ColourReplySchema.safeParse(message);
		if (!reply.success) {
			this.#log(`The highlighting worker sent what cannot be read: ${reply.error.message}`);
			return;
		}
		if (!this.#ready) {
			this.#ready = true;
			// What it was given while it was getting ready is timed from now.
			for (const working of this.#working.values()) {
				if (working.timer === undefined) this.#timed(working, worker);
			}
		}
		if (reply.data.kind === 'ready') return;
		if (reply.data.kind === 'colouring') {
			this.#colouring = reply.data.id;
			return;
		}
		const working = this.#working.get(reply.data.id);
		if (working === undefined) return;
		this.#working.delete(reply.data.id);
		clearTimeout(working.timer);
		const { answer } = working.job;
		if (reply.data.kind === 'failed') {
			answer(err({ kind: 'failed', why: reply.data.why }));
		} else {
			try {
				answer(ok(PackedColours.fromParts(reply.data.runs, reply.data.starts)));
			} catch (error) {
				answer(err({ kind: 'failed', why: String(error) }));
			}
		}
		this.#send();
	}
}
