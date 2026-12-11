/**
 * A code worker that says it is ready and fails every file it is sent, first
 * as if it could not load the grammar, then as if parsing went wrong. For the
 * tests of whose a failure is (`code-reader.test.ts`).
 */
import { parentPort } from 'node:worker_threads';
import { CodeRequestIdSchema } from '../../src/lib/server/code/code-messages.ts';

let count = 0;
parentPort?.on('message', (message: unknown) => {
	const request = CodeRequestIdSchema.safeParse(message);
	if (!request.success) return;
	count += 1;
	const { id } = request.data;
	if (count === 1) {
		parentPort?.postMessage({ id, kind: 'failed', cause: 'grammar', why: 'ENOMEM' });
		return;
	}
	parentPort?.postMessage({ kind: 'started', id });
	parentPort?.postMessage({ id, kind: 'failed', cause: 'parse', why: 'RuntimeError: unreachable' });
});
parentPort?.postMessage({ kind: 'ready' });
