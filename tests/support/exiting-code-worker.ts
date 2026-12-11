/**
 * A code worker that says it is ready, then ends as soon as it is sent a
 * file, as one that ran out of memory would. For the test that a worker that
 * ended after it was ready is started again (`code-reader.test.ts`).
 */
import { parentPort } from 'node:worker_threads';

parentPort?.on('message', () => {
	process.exit(3);
});
parentPort?.postMessage({ kind: 'ready' });
