/**
 * The daemon's highlighting worker, which ends at once, as one that ran out of
 * memory would, when it is sent a file whose first line is `die`: for the
 * test that a worker that ends is started again (`colour-worker.test.ts`).
 * Every other file it colours as the real one does, since it is the real one.
 */
import { parentPort } from 'node:worker_threads';

parentPort?.on('message', (message: unknown) => {
	if (
		typeof message === 'object' &&
		message !== null &&
		'lines' in message &&
		Array.isArray(message.lines) &&
		message.lines[0] === 'die'
	) {
		process.exit(3);
	}
});

await import('../../src/lib/server/highlight/highlight-worker.ts');
