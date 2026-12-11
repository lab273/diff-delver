/**
 * A code worker that says it is ready and then never answers, as one stuck on
 * a file would. For the tests of the time limit on a file and of the files
 * waiting for a worker (`code-reader.test.ts`).
 */
import { parentPort } from 'node:worker_threads';

parentPort?.on('message', () => undefined);
parentPort?.postMessage({ kind: 'ready' });
