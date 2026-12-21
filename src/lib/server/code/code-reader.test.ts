/**
 * Reading code in the code worker (`code-reader.ts`, `code-worker.ts`): every
 * grammar loads, from the sources and in the built command, where the
 * runtime's and the grammars' WebAssembly are found beside the worker in
 * whatever folder it is; a file of each language with no syntax error has
 * none, and the lines of one that has are found; a language with no grammar
 * gives no result and starts no worker; closing answers what is waiting, the
 * report service's close among them; and a worker that cannot load is given
 * up on.
 */
import { cp } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { afterEach, describe, expect, it } from 'vitest';
import { settableClock } from '#lib/core/clock.ts';
import { hasPack } from '#lib/core/code/packs.ts';
import type { Language } from '#lib/core/highlight/language.ts';
import { lineNumberOf } from '#lib/core/line-number.tiny.ts';
import { sequentialIds } from '#lib/core/ids.ts';
import { parseLineText, type LineText } from '#lib/core/line-text.tiny.ts';
import { tempDirectory } from '../../../../tests/support/fixture-repos.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';
import { at } from '../../../../tests/support/report-rows.ts';
import { ReportService } from '../reports/index.ts';
import {
	CODE_WORKER,
	CodeReader,
	MOST_AT_ONCE,
	MOST_FAILED_STARTS,
	MOST_WAITING,
	type CodeReaderOptions
} from './code-reader.ts';

const ROOT = join(import.meta.dirname, '..', '..', '..', '..');

function linesOf(...texts: string[]): readonly LineText[] {
	return texts.map((text) => {
		const parsed = parseLineText(text);
		if (!parsed.ok) throw new Error(text);
		return parsed.value;
	});
}

/** A small file of each language a grammar reads, with no syntax error. */
const SAMPLES: ReadonlyMap<Language, readonly LineText[]> = new Map([
	['go', linesOf('package shop', '', 'func total() int {', '\treturn 1', '}')],
	[
		'kotlin',
		linesOf(
			'package shop.pricing',
			'',
			'import kotlin.math.max',
			'',
			'context(log: Logger)',
			'fun total(items: List<Item>): Money = items.fold(Money.ZERO) { sum, item -> sum + item.price }',
			'',
			'data class Item(val name: String, val price: Money,)',
			'',
			'fun interface Rule { fun apply(money: Money): Money }',
			'',
			'object Rules {',
			'    val greeting = "costs ${max(1, 2)}"',
			'}'
		)
	],
	[
		'java',
		linesOf(
			'package shop;',
			'',
			'public final class Cart {',
			'    private final java.util.List<Item> items = new java.util.ArrayList<>();',
			'',
			'    public int total() {',
			'        return items.stream().mapToInt(Item::price).sum();',
			'    }',
			'}'
		)
	],
	[
		'typescript',
		linesOf(
			'export interface Item {',
			'\treadonly price: number;',
			'}',
			'',
			'export function total<T extends Item>(items: readonly T[]): number {',
			'\treturn items.reduce((sum, item) => sum + item.price, 0);',
			'}'
		)
	],
	[
		'tsx',
		linesOf(
			'export function Price({ amount }: { amount: number }) {',
			'\treturn <span className="price">{amount.toFixed(2)}</span>;',
			'}'
		)
	],
	[
		'javascript',
		linesOf(
			'export class Cart {',
			'\t#items = [];',
			'\ttotal() {',
			'\t\treturn this.#items.reduce((sum, item) => sum + item.price, 0);',
			'\t}',
			'}'
		)
	],
	['jsx', linesOf('export const Price = ({ amount }) => <span>{amount}</span>;')],
	[
		'python',
		linesOf(
			'from dataclasses import dataclass',
			'',
			'',
			'@dataclass',
			'class Item:',
			'    price: int',
			'',
			'',
			'def total(items: list[Item]) -> int:',
			'    return sum(item.price for item in items)'
		)
	],
	[
		'rust',
		linesOf(
			'pub struct Item {',
			'    pub price: u32,',
			'}',
			'',
			'impl Item {',
			'    pub fn total(items: &[Item]) -> u32 {',
			'        items.iter().map(|item| item.price).sum()',
			'    }',
			'}'
		)
	]
]);

/** Each sample with a line broken, and that line's number. */
const BROKEN: ReadonlyMap<Language, number> = new Map([
	['go', 4],
	['kotlin', 8],
	['java', 7],
	['typescript', 6],
	['tsx', 2],
	['javascript', 4],
	['jsx', 1],
	['python', 10],
	['rust', 7]
]);

function broken(language: Language): readonly LineText[] {
	const at = (BROKEN.get(language) ?? 0) - 1;
	// An assignment to a bracket that never closes, at the end of the line.
	return (SAMPLES.get(language) ?? []).map((line, i) =>
		i === at ? (linesOf(`${line} = (`)[0] ?? line) : line
	);
}

const readers: CodeReader[] = [];
function reader(
	options?: CodeReaderOptions,
	log: (line: string) => void = () => undefined
): CodeReader {
	const made = new CodeReader(log, options);
	readers.push(made);
	return made;
}

function standIn(name: string): URL {
	return pathToFileURL(join(ROOT, 'tests', 'support', name));
}

afterEach(async () => {
	await Promise.all(readers.splice(0).map((each) => each.close()));
});

/** Reads every sample, and every sample broken, and checks what it finds. */
async function readsEveryGrammar(code: CodeReader): Promise<void> {
	for (const [language, lines] of SAMPLES) {
		const read = value(await code.read(lines, language, 'both'));
		const coloured = ['typescript', 'javascript', 'jsx', 'tsx', 'go'].includes(language);
		expect(read?.colours !== undefined, language).toBe(coloured);
		if (coloured) {
			expect(read?.colours?.lineCount).toBe(lines.length);
			expect(read?.colours?.parts.runs.length).toBeGreaterThan(0);
		}
		expect(read, language).toMatchObject({ hasErrors: false, errorLines: [] });
		// Only a language with a pack has tags.
		expect(read?.tags !== undefined, language).toBe(hasPack(language));
		const line = BROKEN.get(language) ?? 0;
		const wrong = value(await code.read(broken(language), language));
		expect(wrong?.hasErrors, language).toBe(true);
		const errorLines = wrong?.errorLines ?? [];
		expect(errorLines, language).toContain(line);
		// What comes before the broken line is read without error.
		expect(Math.min(...errorLines), language).toBeGreaterThanOrEqual(line);
	}
}

describe('reading code in the code worker', () => {
	it('shares TypeScript colours with declarations and handles nested strings, Unicode and long lines', async () => {
		const code = reader();
		const lines = linesOf(
			'/* start',
			'x'.repeat(1001),
			'end */',
			'export const add = (n: number) => `🧭 ${n + 1}`; // done'
		);
		const both = value(await code.read(lines, 'typescript', 'both'));
		const just = value(await code.read(lines, 'typescript', 'colours'));
		expect(just?.tags).toBeUndefined();
		expect(both?.tags?.definitions.map((d) => d.name)).toContain('add');
		expect(both?.colours?.parts).toEqual(just?.colours?.parts);
		expect(both?.colours?.line(lineNumberOf(2))).toEqual([]);
		expect(both?.colours?.line(lineNumberOf(3))).toEqual([
			{ start: 0, length: 6, kind: 'comment' }
		]);
		const last = lines.at(-1) ?? '';
		const tokens = both?.colours
			?.line(lineNumberOf(4))
			?.map(({ start, length, kind }) => [last.slice(start, start + length), kind]);
		expect(tokens).toEqual(
			expect.arrayContaining([
				['add', 'function'],
				['n', 'parameter'],
				['`🧭 ', 'string'],
				['+', 'keyword'],
				['1', 'constant'],
				['// done', 'comment']
			])
		);
		const broken = value(
			await code.read(linesOf('const label = "unfinished'), 'typescript', 'both')
		);
		expect(broken?.colours).toBeUndefined();
		expect(broken?.hasErrors).toBe(true);
		expect(broken?.tags).toBeDefined();
	});

	it('reads a file of every grammar from the sources, and finds the lines of a syntax error', async () => {
		await readsEveryGrammar(reader());
	});

	it('runs the built worker, with the runtime and every grammar beside it, in any folder', async () => {
		// The build's folder copied elsewhere, as an install puts it: the worker finds its files beside itself.
		const elsewhere = await tempDirectory();
		await cp(join(ROOT, 'build', 'cli'), elsewhere, { recursive: true });
		await readsEveryGrammar(reader({ file: pathToFileURL(join(elsewhere, 'code-worker.js')) }));
	});

	it('gives no result for a language with no grammar, and starts no worker for it', async () => {
		const code = reader();
		expect(value(await code.read(linesOf('# A title'), 'markdown'))).toBeUndefined();
		expect(code.running).toBe(false);
	});

	it('answers what it has as unavailable when closed, and reads nothing afterwards', async () => {
		const code = reader();
		const reading = code.read(SAMPLES.get('kotlin') ?? [], 'kotlin');
		expect(code.running).toBe(true);
		await code.close();
		expect(await reading).toEqual({ ok: false, error: { kind: 'unavailable', why: 'closed' } });
		expect(await code.read(SAMPLES.get('java') ?? [], 'java')).toEqual({
			ok: false,
			error: { kind: 'unavailable', why: 'closed' }
		});
		expect(code.running).toBe(false);
	});

	it('stops starting a worker that cannot load, and says so', async () => {
		const said: string[] = [];
		const code = reader(
			{ file: pathToFileURL(join(ROOT, 'tests', 'support', 'unloadable-worker.ts')) },
			(line) => said.push(line)
		);
		const sample = SAMPLES.get('python') ?? [];
		for (let start = 1; start <= MOST_FAILED_STARTS; start += 1) {
			expect(await code.read(sample, 'python')).toMatchObject({
				ok: false,
				error: { kind: 'unavailable', why: 'ended' }
			});
		}
		expect(await code.read(sample, 'python')).toMatchObject({
			ok: false,
			error: { kind: 'unavailable', why: 'off' }
		});
		expect(await code.read(sample, 'python')).toMatchObject({ error: { why: 'off' } });
		expect(said.filter((line) => line.startsWith('Reading code is off'))).toHaveLength(1);
		expect(code.running).toBe(false);
	});

	it('ends a worker that takes longer than the time limit over a file, says only that file is why, and reads the rest again', async () => {
		const said: string[] = [];
		const code = reader({ file: standIn('hanging-code-worker.ts'), timeLimitMs: 100 }, (line) =>
			said.push(line)
		);
		const [stuck, behind] = await Promise.all([
			code.read(linesOf('hang'), 'java'),
			code.read(linesOf('class A {}'), 'java')
		]);
		expect(stuck).toEqual({
			ok: false,
			error: { kind: 'failed', why: 'it took longer than 0.1 seconds', tooLong: true }
		});
		// Held up behind it, never started on: read by the next worker.
		expect(value(behind)).toMatchObject({ hasErrors: false, wasm: 'stand-in' });
		expect(said).toContain('The code worker took longer than 0.1 seconds over a file; ending it.');
	});

	it('says a file is why when the worker ends while it reads it, and reads the rest again', async () => {
		const code = reader({ file: standIn('hanging-code-worker.ts') });
		const [ending, behind] = await Promise.all([
			code.read(linesOf('exit'), 'java'),
			code.read(linesOf('class A {}'), 'java')
		]);
		expect(ending).toEqual({
			ok: false,
			error: { kind: 'failed', why: 'the code worker ended while it read it (exit code 4)' }
		});
		expect(value(behind)).toMatchObject({ hasErrors: false });
	});

	it('starts, parses and answers one file at a time, each started when the one before is answered', async () => {
		// The real worker, sent four files before it is ready.
		const worker = new Worker(CODE_WORKER);
		try {
			const heard: string[] = [];
			const done = new Promise<void>((resolve) => {
				worker.on('message', (message: { kind: string; id?: number }) => {
					if (message.kind === 'ready') return;
					heard.push(`${message.kind} ${String(message.id)}`);
					if (heard.filter((m) => m.startsWith('parsed')).length === 4) resolve();
				});
			});
			for (let id = 0; id < 4; id += 1) {
				worker.postMessage({ id, grammar: 'kotlin', lines: [...(SAMPLES.get('kotlin') ?? [])] });
			}
			await done;
			expect(heard).toEqual(
				[0, 1, 2, 3].flatMap((id) => [`started ${String(id)}`, `parsed ${String(id)}`])
			);
		} finally {
			await worker.terminate();
		}
	});

	it('says a grammar it could not load has nothing to do with the file, and ends a worker a file went wrong in', async () => {
		const said: string[] = [];
		const code = reader({ file: standIn('failing-code-worker.ts') }, (line) => said.push(line));
		const sample = SAMPLES.get('kotlin') ?? [];
		expect(await code.read(sample, 'kotlin')).toEqual({
			ok: false,
			error: { kind: 'unavailable', why: 'grammar', detail: 'ENOMEM' }
		});
		expect(code.running).toBe(true);
		expect(await code.read(sample, 'kotlin')).toEqual({
			ok: false,
			error: { kind: 'failed', why: 'RuntimeError: unreachable' }
		});
		expect(code.running).toBe(false);
		expect(said).toContain(
			'The code worker failed over a file (RuntimeError: unreachable); ending it.'
		);
	});

	it('starts another worker whenever one that was ready ends, however often', async () => {
		const code = reader({ file: standIn('exiting-code-worker.ts') });
		for (let ending = 1; ending <= MOST_FAILED_STARTS + 2; ending += 1) {
			expect(await code.read(SAMPLES.get('rust') ?? [], 'rust')).toEqual({
				ok: false,
				error: { kind: 'unavailable', why: 'ended', detail: 'exit code 3' }
			});
		}
	});

	it('refuses a file as busy once as many as it holds are waiting', async () => {
		const code = reader({ file: standIn('silent-code-worker.ts') });
		const sample = SAMPLES.get('python') ?? [];
		const held = Array.from({ length: MOST_AT_ONCE + MOST_WAITING }, () =>
			code.read(sample, 'python')
		);
		expect(await code.read(sample, 'python')).toEqual({
			ok: false,
			error: { kind: 'unavailable', why: 'busy' }
		});
		await code.close();
		const answers = await Promise.all(held);
		expect(answers.every((answer) => !answer.ok && answer.error.kind === 'unavailable')).toBe(true);
	});

	it('ends a worker not ready within the start-up limit, as a start that failed', async () => {
		const said: string[] = [];
		const code = reader({ file: standIn('unready-worker.ts'), startLimitMs: 50 }, (line) =>
			said.push(line)
		);
		const sample = SAMPLES.get('typescript') ?? [];
		for (let start = 1; start <= MOST_FAILED_STARTS; start += 1) {
			expect(await code.read(sample, 'typescript')).toEqual({
				ok: false,
				error: { kind: 'unavailable', why: 'ended', detail: 'it was not ready after 0.05 seconds' }
			});
		}
		expect(await code.read(sample, 'typescript')).toMatchObject({ error: { why: 'off' } });
		expect(said.filter((line) => line.startsWith('Reading code is off'))).toHaveLength(1);
		expect(code.running).toBe(false);
	});

	it("is the report service's, which starts it when first needed and stops it when it closes", async () => {
		const service = value(
			await ReportService.open({
				dataDirectory: await tempDirectory(),
				clock: settableClock(at(1_700_000_000_000)),
				ids: sequentialIds(),
				log: () => undefined
			})
		);
		const rust = SAMPLES.get('rust') ?? [];
		expect(value(await service.readCode(rust, 'rust'))).toMatchObject({
			hasErrors: false,
			errorLines: []
		});
		const reading = service.readCode(rust, 'rust');
		service.close();
		expect(await reading).toEqual({ ok: false, error: { kind: 'unavailable', why: 'closed' } });
	});
});
