/**
 * Colouring off the daemon's thread (`colour-worker.ts`): the first C++ file,
 * whose grammar takes half a second to prepare, holds up no other request; a
 * worker that ends, or keeps a file past the time limit, is started again,
 * and what it had is answered, never left waiting; a file kept past the time
 * limit is shown plain from then on, never sent to a worker again, while one
 * whose worker ended for another reason, or that was slow taking turns with
 * another, is tried again; the worker names each file it turns to; one that
 * cannot start is given up on; a message the worker cannot read does not end it; and the
 * built worker colours as the sources do, a grammar the build leaves out among them.
 */
import { createServer } from 'node:http';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { afterEach, describe, expect, it } from 'vitest';
import { parseBlobId, type BlobId } from '#lib/core/blob-id.tiny.ts';
import { parseByteSize } from '#lib/core/byte-size.tiny.ts';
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
	type Colour,
	type ColourWorkerOptions
} from './colour-worker.ts';
import { ColourCache } from './file-colours.ts';
import { colourLines } from './highlighter.ts';
import { ColourReplySchema } from './worker-messages.ts';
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

/** A blob id of its own for each file a test colours through the cache. */
function blob(n: number): BlobId {
	const parsed = parseBlobId(n.toString(16).padStart(40, '0'));
	if (!parsed.ok) throw new Error('not a blob id');
	return parsed.value;
}

/** The cache over a worker, as the daemon has it, counting the files it sends to the worker. */
function cacheOver(
	colours: ColourWorker,
	log: (line: string) => void
): {
	cache: ColourCache;
	sent: () => number;
} {
	let sent = 0;
	const counted: Colour = (lines, language) => {
		sent += 1;
		return colours.colour(lines, language);
	};
	return { cache: new ColourCache(counted, log), sent: () => sent };
}

const SMALL = (() => {
	const parsed = parseByteSize(16);
	if (!parsed.ok) throw new Error('not a size');
	return parsed.value;
})();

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
		const colours = worker({ file: MISBEHAVING, timeLimitMs: 1000, silentToBlameMs: 300 }, (line) =>
			logged.push(line)
		);
		const before = coloured(await colours.colour(linesOf('const a = 1;'), 'typescript'));
		// The worker takes four at once; the hanging file is answered by nothing after it, and the fifth waits.
		const hang = colours.colour(linesOf('hang'), 'typescript');
		const others = Array.from({ length: 3 }, () =>
			colours.colour(linesOf('const b = 2;'), 'typescript')
		);
		const waiting = colours.colour(linesOf('const a = 1;'), 'typescript');
		// The same file again, waiting: answered with it, never sent to the next worker.
		const again = colours.colour(linesOf('hang'), 'typescript');
		// The file it was on is its own failure; the others it had are not theirs.
		expect(await hang).toEqual({ ok: false, error: { kind: 'too-long', seconds: 1 } });
		expect(await again).toEqual({ ok: false, error: { kind: 'too-long', seconds: 1 } });
		for (const result of await Promise.all(others)) expect(unavailable(result)).toBe('ended');
		// A new worker was started for the file still waiting.
		expect(coloured(await waiting).line(lineNumberOf(1))).toEqual(before.line(lineNumberOf(1)));
		expect(logged.filter((line) => line.endsWith('1 second over a file; ending it.'))).toHaveLength(
			1
		);
	});

	it('blames neither of two slow files that take turns past the time limit', async () => {
		const logged: string[] = [];
		const colours = worker({ file: MISBEHAVING, timeLimitMs: 500, silentToBlameMs: 200 }, (line) =>
			logged.push(line)
		);
		const { cache, sent } = cacheOver(colours, (line) => logged.push(line));
		const files = [linesOf('slow', 'a'), linesOf('slow', 'b')];
		const both = () =>
			Promise.all(files.map((lines, i) => cache.colours(blob(10 + i), 'typescript', SMALL, lines)));
		const plain = { kind: 'plain', reason: 'failed' };
		expect(await both()).toEqual([plain, plain]);
		expect(logged.filter((line) => line.endsWith('ending it.'))).toEqual([
			'The highlighting worker took longer than 0.5 seconds over a file; ending it.'
		]);
		// Neither is remembered as too long: both are sent again.
		expect(await both()).toEqual([plain, plain]);
		expect(sent()).toBe(4);
	});

	it('shows a file kept past the time limit plain from then on, sending it to no worker', async () => {
		const logged: string[] = [];
		const colours = worker({ file: MISBEHAVING, timeLimitMs: 1000, silentToBlameMs: 300 }, (line) =>
			logged.push(line)
		);
		const { cache, sent } = cacheOver(colours, (line) => logged.push(line));
		const hang = linesOf('hang');
		expect(await cache.colours(blob(1), 'typescript', SMALL, hang)).toEqual({
			kind: 'plain',
			reason: 'failed'
		});
		expect(sent()).toBe(1);
		expect(logged.filter((line) => line.startsWith(`Could not colour ${blob(1)}`))).toHaveLength(1);
		const said = logged.length;
		// Answered at once: no worker started, none ended, nothing more said.
		expect(await cache.colours(blob(1), 'typescript', SMALL, hang)).toEqual({
			kind: 'plain',
			reason: 'failed'
		});
		expect(sent()).toBe(1);
		expect(logged).toHaveLength(said);
		// Other files are still coloured.
		const other = await cache.colours(blob(2), 'typescript', SMALL, linesOf('const a = 1;'));
		expect(other.kind).toBe('coloured');
	});

	it('tries a file again when its worker ended for another reason', async () => {
		const logged: string[] = [];
		const colours = worker({ file: MISBEHAVING }, (line) => logged.push(line));
		const { cache, sent } = cacheOver(colours, (line) => logged.push(line));
		const die = linesOf('die');
		for (let tries = 1; tries <= 2; tries += 1) {
			expect(await cache.colours(blob(3), 'typescript', SMALL, die)).toEqual({
				kind: 'plain',
				reason: 'failed'
			});
			expect(sent()).toBe(tries);
		}
		expect(logged.filter((line) => line.startsWith('The highlighting worker ended'))).toHaveLength(
			2
		);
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
					// Its word that it is ready, and which file it is on, aside.
					const reply = ColourReplySchema.safeParse(message);
					if (reply.success && reply.data.kind !== 'ready' && reply.data.kind !== 'colouring') {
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

	it('names each file it turns to before colouring a slice of it', async () => {
		const thread = new Worker(HIGHLIGHT_WORKER);
		try {
			const said: { id: number; kind: string }[] = [];
			const bothColoured = new Promise<void>((resolve) => {
				thread.on('message', (message: unknown) => {
					const reply = ColourReplySchema.safeParse(message);
					if (!reply.success || reply.data.kind === 'ready') return;
					said.push({ id: reply.data.id, kind: reply.data.kind });
					if (said.filter((m) => m.kind === 'coloured').length === 2) resolve();
				});
			});
			// More lines than the first slice takes, so each file takes more than one turn.
			const lines = Array.from({ length: 100 }, (_, i) => `const a${String(i)} = ${String(i)};`);
			thread.postMessage({ id: 1, lines, language: 'typescript' });
			thread.postMessage({ id: 2, lines, language: 'typescript' });
			await bothColoured;
			const turns = said.filter((m) => m.kind === 'colouring').map((m) => m.id);
			// They took turns, each named before it was coloured, never twice in a row.
			expect(turns.length).toBeGreaterThanOrEqual(3);
			for (const id of [1, 2]) {
				const named = said.findIndex((m) => m.id === id && m.kind === 'colouring');
				const done = said.findIndex((m) => m.id === id && m.kind === 'coloured');
				expect(named).toBeGreaterThanOrEqual(0);
				expect(named).toBeLessThan(done);
			}
			for (const [i, id] of turns.entries()) {
				if (i > 0) expect(id).not.toBe(turns[i - 1]);
			}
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
		// Without the GLSL grammar the build leaves out (left-out-grammars.ts), as the sources colour it.
		const raw = linesOf('auto s = R"glsl(void main() {})glsl";');
		const plain = coloured(await built.colour(raw, 'cpp'));
		expect(plain.line(lineNumberOf(1))).toEqual((await colourLines(raw, 'cpp'))[0]);
	});
});
