/**
 * A code worker that says it is ready and reads files one at a time, as the
 * real one does: it says it started on each and answers it as parsed, with no
 * errors and no tags, unless its first line is `hang`, when it never answers
 * and starts on nothing after it, or `exit`, when it ends. For the tests of
 * what the files held up behind a stuck or ending file become
 * (`code-reader.test.ts`).
 */
import { parentPort } from 'node:worker_threads';
import { CodeRequestSchema } from '../../src/lib/server/code/code-messages.ts';

let stuck = false;
parentPort?.on('message', (message: unknown) => {
	const request = CodeRequestSchema.safeParse(message);
	if (stuck || !request.success) return;
	const { id, lines } = request.data;
	parentPort?.postMessage({ kind: 'started', id });
	if (lines[0] === 'hang') {
		stuck = true;
		return;
	}
	if (lines[0] === 'exit') process.exit(4);
	parentPort?.postMessage({
		id,
		kind: 'parsed',
		wasm: 'stand-in',
		found: { hasErrors: false, errorLines: [] }
	});
});
parentPort?.postMessage({ kind: 'ready' });
