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
 * memory, the files it had are answered with `ColouringUnavailable`, never left
 * waiting, and a new worker is started for those still waiting and for the
 * next.
 */
import { Worker } from 'node:worker_threads';
import type { Language } from '#lib/core/highlight/language.ts';
import type { LineText } from '#lib/core/line-text.tiny.ts';
import { PackedColours } from './packed-colours.ts';
import { ColourReplySchema, type ColourRequest } from './worker-messages.ts';

/** How many files the worker colours at once, taking turns between their slices. */
export const MOST_AT_ONCE = 4;
/** How many more may wait for it; one past that is refused. */
export const MOST_WAITING = 256;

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
 * Why a file was not coloured that has nothing to do with the file: the
 * worker ended while colouring it, was stopped, or had too much waiting. Its
 * colours are not kept, so the file is coloured when next asked for.
 */
export class ColouringUnavailable extends Error {
	readonly why: 'ended' | 'closed' | 'busy';
	constructor(why: 'ended' | 'closed' | 'busy', detail?: string) {
		super(
			{
				ended: 'The highlighting worker ended while colouring it',
				closed: 'The highlighting worker was stopped',
				busy: 'Too many files were waiting to be coloured'
			}[why] + (detail === undefined ? '' : `: ${detail}`)
		);
		this.why = why;
	}
}

/** Colours a whole side of a file, packed. */
export type Colour = (lines: readonly LineText[], language: Language) => Promise<PackedColours>;

interface Job {
	readonly request: ColourRequest;
	readonly resolve: (colours: PackedColours) => void;
	readonly reject: (error: Error) => void;
}

export class ColourWorker {
	readonly #file: URL;
	readonly #log: (line: string) => void;
	#worker: Worker | undefined;
	readonly #waiting: Job[] = [];
	/** The files with the worker now, by request id. */
	readonly #working = new Map<number, Job>();
	#nextId = 0;
	#closed = false;

	/** `log` hears when the worker ends; `file` is the worker to run, which tests change. */
	constructor(log: (line: string) => void, file: URL = HIGHLIGHT_WORKER) {
		this.#log = log;
		this.#file = file;
	}

	/** The colours of a whole side of a file, worked out by the worker. */
	readonly colour: Colour = (lines, language) => {
		if (this.#closed) return Promise.reject(new ColouringUnavailable('closed'));
		if (this.#waiting.length >= MOST_WAITING) {
			return Promise.reject(new ColouringUnavailable('busy'));
		}
		return new Promise<PackedColours>((resolve, reject) => {
			const id = this.#nextId;
			this.#nextId += 1;
			this.#waiting.push({ request: { id, lines: [...lines], language }, resolve, reject });
			this.#send();
		});
	};

	/**
	 * Starts the worker, if it is not running, so that it is ready by the time
	 * colours are first asked for: loading it and making its highlighter take
	 * a fifth of a second. It holds the process open no more than before.
	 */
	prepare(): void {
		if (this.#closed) return;
		this.#started();
		this.#send();
	}

	/** Ends the worker, answering every file not yet coloured. Nothing is coloured afterwards. */
	async close(): Promise<void> {
		this.#closed = true;
		const worker = this.#worker;
		this.#worker = undefined;
		const unanswered = [...this.#working.values(), ...this.#waiting.splice(0)];
		this.#working.clear();
		for (const job of unanswered) job.reject(new ColouringUnavailable('closed'));
		if (worker !== undefined) await worker.terminate();
	}

	/** Hands the worker what it has room for, starting it if need be. */
	#send(): void {
		while (this.#working.size < MOST_AT_ONCE) {
			const job = this.#waiting.shift();
			if (job === undefined) break;
			const worker = this.#started();
			this.#working.set(job.request.id, job);
			worker.postMessage(job.request);
		}
		// Held open only while it has work.
		if (this.#working.size > 0) this.#worker?.ref();
		else this.#worker?.unref();
	}

	#started(): Worker {
		if (this.#worker !== undefined) return this.#worker;
		const worker = new Worker(this.#file);
		this.#worker = worker;
		worker.on('message', (message: unknown) => {
			this.#received(message);
		});
		worker.on('error', (error) => {
			this.#log(`The highlighting worker failed: ${String(error)}`);
		});
		worker.on('exit', (code) => {
			if (this.#worker !== worker) return;
			this.#worker = undefined;
			this.#log(
				`The highlighting worker ended (exit code ${String(code)}); starting another when needed.`
			);
			const lost = [...this.#working.values()];
			this.#working.clear();
			for (const job of lost)
				job.reject(new ColouringUnavailable('ended', `exit code ${String(code)}`));
			this.#send();
		});
		return worker;
	}

	#received(message: unknown): void {
		const reply = ColourReplySchema.safeParse(message);
		if (!reply.success) {
			this.#log(`The highlighting worker sent what cannot be read: ${reply.error.message}`);
			return;
		}
		const job = this.#working.get(reply.data.id);
		if (job === undefined) return;
		this.#working.delete(reply.data.id);
		if (reply.data.kind === 'failed') {
			job.reject(new Error(reply.data.why));
		} else {
			try {
				job.resolve(PackedColours.fromParts(reply.data.runs, reply.data.starts));
			} catch (error) {
				job.reject(error instanceof Error ? error : new Error(String(error)));
			}
		}
		this.#send();
	}
}
