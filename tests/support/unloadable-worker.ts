/**
 * A worker that cannot load, as from an incomplete install: it fails as it
 * starts, before it says it is ready, every time. For the tests that the
 * daemon stops starting its highlighting worker and shows files plain
 * (`colour-worker.test.ts`), and stops starting its code worker
 * (`code-reader.test.ts`).
 */
throw new Error('The worker could not load (a stand-in)');

export {};
