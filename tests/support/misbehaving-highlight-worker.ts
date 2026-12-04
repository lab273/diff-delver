/**
 * The daemon's highlighting worker, misbehaving on cue, for the tests that
 * the daemon copes (`colour-worker.test.ts`): sent a file whose first line is
 * `die`, it ends at once, as one that ran out of memory would; sent one whose
 * first line is `hang`, it spins for good without answering, as one whose
 * grammar's pattern backtracks without end would, having said it is on it,
 * until it is ended. Every
 * other file it colours as the real one does, since it is the real one.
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

parentPort?.on('message', (message: unknown) => {
	const first = firstLine(message);
	if (first === 'die') process.exit(3);
	if (first === 'hang') {
		// Said before each slice by the real one, so the daemon knows which file it is on.
		parentPort?.postMessage({ id: idOf(message), kind: 'colouring' });
		// Synchronous, as a regular expression that backtracks is: only ending the thread stops it.
		for (;;) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
	}
});

await import('../../src/lib/server/highlight/highlight-worker.ts');
