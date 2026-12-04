/**
 * Colouring off the daemon's thread (`colour-worker.ts`): the first C++ file,
 * whose grammar takes half a second to prepare, holds up no other request; a
 * worker that ends, or keeps a file past the time limit, is started again,
 * and what it had is answered, never left waiting; one that cannot start is
 * given up on; a message the worker cannot read does not end it; and the
 * built worker colours as the sources do.
 */
import { createServer } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { afterEach, describe, expect, it } from 'vitest';
import { lineNumberOf } from '#lib/core/line-number.tiny.ts';
import { parseLineText, type LineText } from '#lib/core/line-text.tiny.ts';
import { ensureBuild } from '../../../../tests/support/build.ts';
import type { Result } from '#lib/core/result.ts';
import {
	ColourWorker,
	HIGHLIGHT_WORKER,
	MOST_FAILED_STARTS,
	MOST_WAITING,
	type ColourFailure,
	type ColourWorkerOptions
} from './colour-worker.ts';
import { colourLines } from './highlighter.ts';
import { PackedColours } from './packed-colours.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..', '..');

function linesOf(...texts: string[]): readonly LineText[] {
	return texts.map((text) => {
		const parsed = parseLineText(text);
		if (!parsed.ok) throw new Error(text);
		return parsed.value;
	});
}

const CPP = linesOf(
	'#include <vector>',
	'template <typename T> int f(T t) { return std::max<int>(0, t); } // x'
);

const MISBEHAVING = pathToFileURL(
	join(ROOT, 'tests', 'support', 'misbehaving-highlight-worker.ts')
);

const workers: ColourWorker[] = [];
function worker(
	options?: ColourWorkerOptions,
	log: (line: string) => void = () => undefined
): ColourWorker {
	const made = new ColourWorker(log, options);
	workers.push(made);
	return made;
}

/** The colours, or a failure thrown, for a test that expects them. */
function coloured(result: Result<PackedColours, ColourFailure>): PackedColours {
	if (!result.ok) throw new Error(`not coloured: ${JSON.stringify(result.error)}`);
	return result.value;
}

/** Why a file was unavailable to colour, or a failure thrown. */
function unavailable(result: Result<PackedColours, ColourFailure>): string {
	if (result.ok || result.error.kind !== 'unavailable') throw new Error('not unavailable');
	return result.error.why;
}

afterEach(async () => {
	await Promise.all(workers.splice(0).map((w) => w.close()));
});

/** Whether a promise has settled, asked without waiting for it. */
function settledYet(promise: Promise<unknown>): () => boolean {
	let settled = false;
	promise.then(
		() => (settled = true),
		() => (settled = true)
	);
	return () => settled;
}

describe('colouring off the daemon’s thread', () => {
	it('answers another request while the first C++ file is still being coloured', async () => {
		const colours = worker();
		// The worker is started and Shiki made, so only the C++ grammar is left to prepare.
		coloured(await colours.colour(linesOf('const a = 1;'), 'typescript'));
		// Another request, as the daemon answers one, over HTTP on this thread.
		const server = createServer((_, res) => res.end('answered'));
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
		try {
			const address = server.address();
			if (address === null || typeof address === 'string') throw new Error('no port');
			const cpp = colours.colour(CPP, 'cpp');
			const done = settledYet(cpp);
			// Colouring in this thread would prepare the grammar before any request is answered.
			const answer = await fetch(`http://127.0.0.1:${String(address.port)}/`);
			expect(await answer.text()).toBe('answered');
			expect(done()).toBe(false);
			expect(coloured(await cpp).line(lineNumberOf(2))).toEqual((await colourLines(CPP, 'cpp'))[1]);
		} finally {
			server.close();
		}
	});

	it('colours exactly as the highlighter does in this thread', async () => {
		const file = linesOf('/*', 'still a comment', '*/', 'let b = "x";\r');
		const colours = worker();
		// Started before it is asked, as for a page about to ask.
		colours.prepare();
		const packed = coloured(await colours.colour(file, 'typescript'));
		expect(packed.bytes).toBe(PackedColours.of(await colourLines(file, 'typescript')).bytes);
		const expected = await colourLines(file, 'typescript');
		for (const [i, runs] of expected.entries()) {
			expect(packed.line(lineNumberOf(i + 1))).toEqual(runs);
		}
	});

	it('starts a worker again once it ends, answering what it had', async () => {
		const logged: string[] = [];
		const colours = worker({ file: MISBEHAVING }, (line) => logged.push(line));
		const before = coloured(await colours.colour(linesOf('const a = 1;'), 'typescript'));
		expect(unavailable(await colours.colour(linesOf('die'), 'typescript'))).toBe('ended');
		expect(logged.some((line) => line.includes('ended'))).toBe(true);
		const after = coloured(await colours.colour(linesOf('const a = 1;'), 'typescript'));
		expect(after.line(lineNumberOf(1))).toEqual(before.line(lineNumberOf(1)));
	});

	it('ends a worker that keeps a file past the time limit, and starts another for what waits', async () => {
		const logged: string[] = [];
		const colours = worker({ file: MISBEHAVING, timeLimitMs: 1000 }, (line) => logged.push(line));
		const before = coloured(await colours.colour(linesOf('const a = 1;'), 'typescript'));
		// The worker takes four at once; the hanging file is answered by nothing after it, and the fifth waits.
		const sent = [
			colours.colour(linesOf('hang'), 'typescript'),
			...Array.from({ length: 3 }, () => colours.colour(linesOf('const b = 2;'), 'typescript'))
		];
		const waiting = colours.colour(linesOf('const a = 1;'), 'typescript');
		for (const result of await Promise.all(sent)) expect(unavailable(result)).toBe('ended');
		// A new worker was started for the file still waiting.
		expect(coloured(await waiting).line(lineNumberOf(1))).toEqual(before.line(lineNumberOf(1)));
		expect(logged.some((line) => line.includes('longer than 1 second'))).toBe(true);
	});

	it('gives up on a worker that cannot start, saying so once', async () => {
		const logged: string[] = [];
		const colours = worker(
			{ file: pathToFileURL(join(ROOT, 'tests', 'support', 'unloadable-highlight-worker.ts')) },
			(line) => logged.push(line)
		);
		// Each file is with a worker that ends before it is ready, the last of them too.
		for (let start = 1; start <= MOST_FAILED_STARTS; start += 1) {
			expect(unavailable(await colours.colour(linesOf('const a = 1;'), 'typescript'))).toBe(
				'ended'
			);
		}
		const said = logged.length;
		expect(logged.filter((line) => line.startsWith('Colouring is off'))).toHaveLength(1);
		// Refused at once from now on, starting nothing and saying nothing more.
		colours.prepare();
		expect(unavailable(await colours.colour(linesOf('const a = 1;'), 'typescript'))).toBe('off');
		expect(logged).toHaveLength(said);
	});

	it('answers what waits when it is closed, and colours nothing afterwards', async () => {
		const colours = worker();
		const waiting = colours.colour(linesOf('const a = 1;'), 'typescript');
		await colours.close();
		expect(unavailable(await waiting)).toBe('closed');
		expect(unavailable(await colours.colour(linesOf('x'), 'typescript'))).toBe('closed');
	});

	it('refuses a file at once when too many are waiting', async () => {
		const colours = worker();
		const file = linesOf('const a = 1;');
		const results = await Promise.all(
			Array.from({ length: MOST_WAITING + 8 }, () => colours.colour(file, 'typescript'))
		);
		const busy = results.filter(
			(r) => !r.ok && r.error.kind === 'unavailable' && r.error.why === 'busy'
		);
		expect(busy.length).toBeGreaterThan(0);
		expect(results.filter((r) => r.ok).length).toBeGreaterThanOrEqual(MOST_WAITING);
	});

	it('answers a request it cannot read as failed, or drops it, and goes on colouring', async () => {
		const thread = new Worker(HIGHLIGHT_WORKER);
		try {
			const answers: unknown[] = [];
			const twoAnswers = new Promise<void>((resolve) => {
				thread.on('message', (message: unknown) => {
					// Its word that it is ready aside.
					if (typeof message === 'object' && message !== null && 'id' in message) {
						answers.push(message);
						if (answers.length === 2) resolve();
					}
				});
			});
			thread.postMessage({ id: 7, lines: 'not a list', language: 'typescript' });
			thread.postMessage({ nothing: 'to answer by' });
			thread.postMessage({ id: 8, lines: ['const a = 1;'], language: 'typescript' });
			await twoAnswers;
			expect(answers).toEqual([
				expect.objectContaining({ id: 7, kind: 'failed' }),
				expect.objectContaining({ id: 8, kind: 'coloured' })
			]);
		} finally {
			await thread.terminate();
		}
	});

	it('runs the built worker, beside the command', async () => {
		ensureBuild();
		const built = worker({
			file: pathToFileURL(join(ROOT, 'build', 'cli', 'highlight-worker.js'))
		});
		const packed = coloured(await built.colour(CPP, 'cpp'));
		expect(packed.line(lineNumberOf(2))).toEqual((await colourLines(CPP, 'cpp'))[1]);
	});
});
