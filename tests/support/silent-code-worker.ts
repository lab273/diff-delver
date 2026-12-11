/**
 * A code worker that says it is ready, says it started on the first file it
 * is sent, and then never answers, as one stuck on a file would; it never
 * starts on the others, which wait behind it. For the tests of the time limit
 * on a file and of the files waiting for a worker (`code-reader.test.ts`).
 */
import { parentPort } from 'node:worker_threads';
import { CodeRequestIdSchema } from '../../src/lib/server/code/code-messages.ts';

let first = true;
parentPort?.on('message', (message: unknown) => {
	const request = CodeRequestIdSchema.safeParse(message);
	if (!first || !request.success) return;
	first = false;
	parentPort?.postMessage({ kind: 'started', id: request.data.id });
});
parentPort?.postMessage({ kind: 'ready' });
