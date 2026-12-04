/**
 * The daemon's highlighting worker, misbehaving on cue, for the tests that
 * the daemon copes (`colour-worker.test.ts`): sent a file whose first line is
 * `die`, it ends at once, as one that ran out of memory would; sent one whose
 * first line is `hang`, it spins for good without answering, as one whose
 * grammar's pattern backtracks without end would, having said it is on it,
 * until it is ended; sent one whose first line is `slow`, it colours it a turn
 * at a time without end, saying which file it turns to as the real one does,
 * so two such files take turns, each slow but never stuck. Every other file it
 * colours as the real one does, since it is the real one.
 */
import { parentPort } from 'node:worker_threads';

function idOf(message: unknown): unknown {
	return typeof message === 'object' && message !== null && 'id' in message
		? message.id
		: undefined;
}

function firstLine(message: unknown): unknown {
	if (typeof message !== 'object' || message === null || !('lines' in message)) return undefined;
	return Array.isArray(message.lines) ? message.lines[0] : undefined;
}

/** The file it last said it was on. */
/** An id the daemon never gives a request, which its colour worker ignores an answer to. */
const NEVER_GIVEN_ID = Number.MAX_SAFE_INTEGER;

let colouring: unknown;

/** A turn of about 10 milliseconds on a `slow` file, then the next, until the thread is ended. */
function slowTurn(id: unknown): void {
	if (colouring !== id) {
		colouring = id;
		parentPort?.postMessage({ id, kind: 'colouring' });
	}
	Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
	setImmediate(() => {
		slowTurn(id);
	});
}

parentPort?.on('message', (message: unknown) => {
	const first = firstLine(message);
	if (first === 'slow' && typeof message === 'object' && message !== null && 'id' in message) {
		const id = message.id;
		// The real one hears the same message next: given an id the daemon never gave, its answer is not this file's.
		message.id = NEVER_GIVEN_ID;
		slowTurn(id);
		return;
	}
	if (first === 'die') process.exit(3);
	if (first === 'hang') {
		// Said before each slice by the real one, so the daemon knows which file it is on.
		parentPort?.postMessage({ id: idOf(message), kind: 'colouring' });
		// Synchronous, as a regular expression that backtracks is: only ending the thread stops it.
		for (;;) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
	}
});

await import('../../src/lib/server/highlight/highlight-worker.ts');
