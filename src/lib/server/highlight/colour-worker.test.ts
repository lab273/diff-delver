/**
 * Colouring off the daemon's thread (`colour-worker.ts`): the first C++ file,
 * whose grammar takes half a second to prepare, holds up no other request; a
 * worker that ends is started again, and what it had is answered, never left
 * waiting; and the built worker colours as the sources do.
 */
import { createServer } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { lineNumberOf } from '#lib/core/line-number.tiny.ts';
import { parseLineText, type LineText } from '#lib/core/line-text.tiny.ts';
import { ensureBuild } from '../../../../tests/support/build.ts';
import { ColourWorker, ColouringUnavailable, MOST_WAITING } from './colour-worker.ts';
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

const workers: ColourWorker[] = [];
function worker(file?: URL): ColourWorker {
	const made = new ColourWorker(() => undefined, file);
	workers.push(made);
	return made;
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
		await colours.colour(linesOf('const a = 1;'), 'typescript');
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
			const coloured = await cpp;
			expect(coloured.line(lineNumberOf(2))).toEqual((await colourLines(CPP, 'cpp'))[1]);
		} finally {
			server.close();
		}
	});

	it('colours exactly as the highlighter does in this thread', async () => {
		const file = linesOf('/*', 'still a comment', '*/', 'let b = "x";\r');
		const colours = worker();
		// Started before it is asked, as for a page about to ask.
		colours.prepare();
		const coloured = await colours.colour(file, 'typescript');
		expect(coloured.bytes).toBe(PackedColours.of(await colourLines(file, 'typescript')).bytes);
		const expected = await colourLines(file, 'typescript');
		for (const [i, runs] of expected.entries()) {
			expect(coloured.line(lineNumberOf(i + 1))).toEqual(runs);
		}
	});

	it('starts a worker again once it ends, answering what it had', async () => {
		const logged: string[] = [];
		const colours = new ColourWorker(
			(line) => logged.push(line),
			pathToFileURL(join(ROOT, 'tests', 'support', 'dying-highlight-worker.ts'))
		);
		workers.push(colours);
		const before = colours.colour(linesOf('const a = 1;'), 'typescript');
		await before;
		const dying = colours.colour(linesOf('die'), 'typescript');
		await expect(dying).rejects.toBeInstanceOf(ColouringUnavailable);
		expect(logged.some((line) => line.includes('ended'))).toBe(true);
		const after = await colours.colour(linesOf('const a = 1;'), 'typescript');
		expect(after.line(lineNumberOf(1))).toEqual((await before).line(lineNumberOf(1)));
	});

	it('answers what waits when it is closed, and colours nothing afterwards', async () => {
		const colours = worker();
		const waiting = colours.colour(linesOf('const a = 1;'), 'typescript').catch((e: unknown) => e);
		await colours.close();
		expect(await waiting).toBeInstanceOf(ColouringUnavailable);
		await expect(colours.colour(linesOf('x'), 'typescript')).rejects.toBeInstanceOf(
			ColouringUnavailable
		);
	});

	it('refuses a file at once when too many are waiting', async () => {
		const colours = worker();
		const file = linesOf('const a = 1;');
		const queued = Array.from({ length: MOST_WAITING + 8 }, () =>
			colours.colour(file, 'typescript')
		);
		const refused = await Promise.allSettled(queued);
		const busy = refused.filter(
			(r) => r.status === 'rejected' && r.reason instanceof ColouringUnavailable
		);
		expect(busy.length).toBeGreaterThan(0);
		expect(refused.filter((r) => r.status === 'fulfilled').length).toBeGreaterThanOrEqual(
			MOST_WAITING
		);
	});

	it('runs the built worker, beside the command', async () => {
		ensureBuild();
		const built = worker(pathToFileURL(join(ROOT, 'build', 'cli', 'highlight-worker.js')));
		const coloured = await built.colour(CPP, 'cpp');
		expect(coloured.line(lineNumberOf(2))).toEqual((await colourLines(CPP, 'cpp'))[1]);
	});
});
