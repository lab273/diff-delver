/**
 * A worker that starts but never says it is ready, as one stuck loading would.
 * For the test of the code worker's start-up time limit (`code-reader.test.ts`).
 */
import { parentPort } from 'node:worker_threads';

parentPort?.on('message', () => undefined);
