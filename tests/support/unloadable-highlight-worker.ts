/**
 * A highlighting worker that cannot load, as from an incomplete install: it
 * fails as it starts, before it says it is ready, every time. For the test
 * that the daemon stops starting it and shows files plain
 * (`colour-worker.test.ts`).
 */
throw new Error('The highlighting worker could not load (a stand-in)');

export {};
