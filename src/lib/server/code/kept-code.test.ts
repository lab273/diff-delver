/**
 * What reading code found, kept on disk by blob (`kept-code.ts`): read once
 * and then taken from the data folder, by another service on the same folder
 * too; one kept file damaged is read again; a language with no pack keeps
 * nothing; its size is counted; a blob asked for twice at once is read once;
 * one the worker could not read is kept as such and not read again; the key
 * changes with the grammar's WebAssembly; and tidying drops the blobs no
 * store holds, the folders of packs that are no longer current and
 * half-written files.
 */
import { copyFile, mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseByteSize } from '#lib/core/byte-size.tiny.ts';
import { ColourCache } from '../highlight/file-colours.ts';
import { parseBlobId, type BlobId } from '#lib/core/blob-id.tiny.ts';
import { parseLineText, type LineText } from '#lib/core/line-text.tiny.ts';
import { err, ok } from '#lib/core/result.ts';
import { tempDirectory } from '../../../../tests/support/fixture-repos.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';
import { CodeReader, type ReadCode } from './code-reader.ts';
import { GRAMMARS } from '#lib/core/code/grammars.ts';
import { sourceGrammarFiles, type GrammarFiles } from './grammar-files.ts';
import { CODE_FOLDER, KeptCode, packKey } from './kept-code.ts';
import { KOTLIN_PACK } from './packs/kotlin.ts';

const readers: CodeReader[] = [];
afterEach(async () => {
	await Promise.all(readers.splice(0).map((each) => each.close()));
});

function blob(digit: string): BlobId {
	const parsed = parseBlobId(digit.repeat(40));
	if (!parsed.ok) throw new Error(digit);
	return parsed.value;
}

const LINES: readonly LineText[] = ['class Cart {', '    fun total() = 1', '}'].map((line) => {
	const parsed = parseLineText(line);
	if (!parsed.ok) throw new Error(line);
	return parsed.value;
});

/** A reader that counts what it is given. */
function counting(): { read: ReadCode; count: () => number } {
	const reader = new CodeReader(() => undefined);
	readers.push(reader);
	let count = 0;
	return {
		read: (lines, language, mode) => {
			count += 1;
			return reader.read(lines, language, mode);
		},
		count: () => count
	};
}

const lines = () => Promise.resolve(ok(LINES));

const FILES = sourceGrammarFiles();
async function key(files: GrammarFiles = FILES): Promise<string> {
	const found = await packKey(KOTLIN_PACK, files);
	if (found === undefined) throw new Error('The grammar cannot be read');
	return found;
}

describe('what reading code found, kept by blob', () => {
	it('keeps declaration colours in memory while a later service can colour without rebuilding the saved tags', async () => {
		const data = await tempDirectory();
		const file = [value(parseLineText('export const price = 1;'))];
		const size = value(parseByteSize(file[0]?.length ?? 0));
		const reader = counting();
		const kept = new KeptCode(data, reader.read, () => undefined, FILES);
		const makeCache = () =>
			new ColourCache(
				() => {
					throw new Error('unexpected fallback');
				},
				() => undefined,
				undefined,
				reader.read
			);
		const cache = makeCache();
		const id = blob('e');
		const load = () => Promise.resolve(ok(file));
		const tags = value(
			await kept.tagsOf(id, 'typescript', load, (...args) => {
				cache.share(...args);
			})
		);
		expect(tags?.definitions.map((d) => d.name)).toEqual(['price']);
		const first = cache.ready(id, 'typescript', size, file);
		expect(first?.kind).toBe('coloured');
		expect(reader.count()).toBe(1);
		const next = new KeptCode(data, reader.read, () => undefined, FILES);
		expect(value(await next.tagsOf(id, 'typescript', load))).toEqual(tags);
		expect(reader.count()).toBe(1);
		const later = await makeCache().colours(id, 'typescript', size, file);
		if (first?.kind !== 'coloured' || later.kind !== 'coloured')
			throw new Error('expected syntax colours');
		expect(later.lines.parts).toEqual(first.lines.parts);
		expect(reader.count()).toBe(2);
	});

	it('reads a blob once, and later, in another service on the same folder, takes what it kept', async () => {
		const data = await tempDirectory();
		const first = counting();
		const kept = new KeptCode(data, first.read, () => undefined, FILES);
		const tags = value(await kept.tagsOf(blob('a'), 'kotlin', lines));
		expect(tags?.definitions.map((d) => d.name)).toEqual(['Cart', 'total']);
		expect(value(await kept.tagsOf(blob('a'), 'kotlin', lines))).toEqual(tags);
		expect(first.count()).toBe(1);
		const second = counting();
		const again = new KeptCode(data, second.read, () => undefined, FILES);
		expect(value(await again.tagsOf(blob('a'), 'kotlin', lines))).toEqual(tags);
		expect(second.count()).toBe(0);
		expect(await again.size()).toBeGreaterThan(0);
	});

	it('reads again a kept file that cannot be read, and keeps nothing for a language with no pack', async () => {
		const data = await tempDirectory();
		const reader = counting();
		const kept = new KeptCode(data, reader.read, () => undefined, FILES);
		const folder = join(data, CODE_FOLDER, await key(), 'bb');
		await mkdir(folder, { recursive: true });
		await writeFile(join(folder, `${blob('b')}.json`), '{"definitions": [');
		expect(value(await kept.tagsOf(blob('b'), 'kotlin', lines))?.definitions).toHaveLength(2);
		expect(reader.count()).toBe(1);
		expect(value(await kept.tagsOf(blob('c'), 'markdown', lines))).toBeUndefined();
		expect(reader.count()).toBe(1);
		expect(await readdir(join(data, CODE_FOLDER))).toEqual([await key()]);
	});

	it('drops the blobs no store holds, the folders of other packs and half-written files', async () => {
		const data = await tempDirectory();
		const kept = new KeptCode(data, counting().read, () => undefined, FILES);
		value(await kept.tagsOf(blob('a'), 'kotlin', lines));
		value(await kept.tagsOf(blob('d'), 'kotlin', lines));
		const pack = join(data, CODE_FOLDER, await key());
		await writeFile(join(pack, 'aa', `${blob('a')}.json.1-1.partial`), '{');
		await mkdir(join(data, CODE_FOLDER, 'kotlin-000000000000'), { recursive: true });
		const asked: BlobId[][] = [];
		const dropped = await kept.dropUnheld((blobs) => {
			asked.push([...blobs]);
			return Promise.resolve(ok(new Set([blob('a')])));
		});
		expect(value(dropped)).toBe(1);
		expect(asked.map((blobs) => blobs.toSorted())).toEqual([[blob('a'), blob('d')]]);
		expect(await readdir(join(data, CODE_FOLDER))).toEqual([await key()]);
		expect(await readdir(join(pack, 'aa'))).toEqual([`${blob('a')}.json`]);
		expect(await readdir(join(pack, 'dd'))).toEqual([]);
	});

	it('reads a blob asked for twice at once only once', async () => {
		const data = await tempDirectory();
		const reader = counting();
		const kept = new KeptCode(data, reader.read, () => undefined, FILES);
		const [one, two] = await Promise.all([
			kept.tagsOf(blob('e'), 'kotlin', lines),
			kept.tagsOf(blob('e'), 'kotlin', lines)
		]);
		expect(value(one)).toEqual(value(two));
		expect(reader.count()).toBe(1);
	});

	it('retries tags alone after a combined timeout and keeps the recovered declarations', async () => {
		const data = await tempDirectory();
		const reader = counting();
		const modes: Array<Parameters<ReadCode>[2]> = [];
		const read: ReadCode = (lines, language, mode) => {
			modes.push(mode);
			if (mode === 'both') {
				return Promise.resolve(err({ kind: 'failed', why: 'timed out', tooLong: true }));
			}
			return reader.read(lines, language, mode);
		};
		const open = () => new KeptCode(data, read, () => undefined, FILES);
		const load = () => Promise.resolve(ok([value(parseLineText('export const price = 1;'))]));
		const tags = value(await open().tagsOf(blob('a'), 'typescript', load, () => undefined));
		expect(tags?.definitions.map((d) => d.name)).toEqual(['price']);
		expect(value(await open().tagsOf(blob('a'), 'typescript', load))).toEqual(tags);
		expect(modes).toEqual(['both', 'tags']);
	});

	it('keeps a blob that took too long, remembers one that failed while it runs, and neither of the others', async () => {
		const data = await tempDirectory();
		const answers: Awaited<ReturnType<ReadCode>>[] = [
			err({ kind: 'unavailable', why: 'ended' }),
			err({ kind: 'unavailable', why: 'grammar', detail: 'out of memory' }),
			err({ kind: 'failed', why: 'it took longer than 30 seconds', tooLong: true }),
			err({ kind: 'failed', why: 'RuntimeError: unreachable' })
		];
		let count = 0;
		const failing: ReadCode = () => {
			const answer = answers[count] ?? err({ kind: 'failed', why: 'asked too often' });
			count += 1;
			return Promise.resolve(answer);
		};
		const kept = new KeptCode(data, failing, () => undefined, FILES);
		// Not there, or no grammar: read again when next asked for.
		expect(await kept.tagsOf(blob('f'), 'kotlin', lines)).toEqual(answers[0]);
		expect(await kept.tagsOf(blob('f'), 'kotlin', lines)).toEqual(answers[1]);
		expect((await kept.tagsOf(blob('f'), 'kotlin', lines)).ok).toBe(false);
		expect((await kept.tagsOf(blob('1'), 'kotlin', lines)).ok).toBe(false);
		expect(count).toBe(4);
		// Asked again here, neither is read again.
		const tooLong = err({ kind: 'failed', why: 'it took longer than 30 seconds' });
		expect(await kept.tagsOf(blob('f'), 'kotlin', lines)).toEqual(tooLong);
		expect(await kept.tagsOf(blob('1'), 'kotlin', lines)).toEqual(
			err({ kind: 'failed', why: 'RuntimeError: unreachable' })
		);
		expect(count).toBe(4);
		// In another service on the same folder, only the one that took too long is remembered.
		const again = new KeptCode(data, failing, () => undefined, FILES);
		expect(await again.tagsOf(blob('f'), 'kotlin', lines)).toEqual(tooLong);
		expect(count).toBe(4);
		await again.tagsOf(blob('1'), 'kotlin', lines);
		expect(count).toBe(5);
	});

	it('keeps nothing read with other WebAssembly, or while its own cannot be read, and then drops no pack', async () => {
		const data = await tempDirectory();
		const reader = counting();
		const stale: ReadCode = async (read, language) => {
			const parsed = await reader.read(read, language);
			return parsed.ok && parsed.value !== undefined
				? ok({ ...parsed.value, wasm: 'another build' })
				: parsed;
		};
		const kept = new KeptCode(data, stale, () => undefined, FILES);
		expect(value(await kept.tagsOf(blob('2'), 'kotlin', lines))?.definitions).toHaveLength(2);
		expect(await readdir(data)).toEqual([]);
		const folder = await tempDirectory();
		const missing: GrammarFiles = {
			runtime: FILES.runtime,
			grammar: () => join(folder, 'none.wasm')
		};
		const unreadable = new KeptCode(data, reader.read, () => undefined, missing);
		expect(value(await unreadable.tagsOf(blob('2'), 'kotlin', lines))?.definitions).toHaveLength(2);
		expect(await readdir(data)).toEqual([]);
		await mkdir(join(data, CODE_FOLDER, await key()), { recursive: true });
		value(await unreadable.dropUnheld(() => Promise.resolve(ok(new Set<BlobId>()))));
		expect(await readdir(join(data, CODE_FOLDER))).toEqual([await key()]);
	});

	it('keys what it keeps anew when its WebAssembly changes under it', async () => {
		const data = await tempDirectory();
		const folder = await tempDirectory();
		const kotlin = GRAMMARS.find((g) => g.name === 'kotlin');
		if (kotlin === undefined) throw new Error('kotlin');
		await copyFile(FILES.grammar(kotlin), join(folder, 'kotlin.wasm'));
		const copied: GrammarFiles = {
			runtime: FILES.runtime,
			grammar: () => join(folder, 'kotlin.wasm')
		};
		const kept = new KeptCode(data, counting().read, () => undefined, copied);
		value(await kept.tagsOf(blob('3'), 'kotlin', lines));
		expect(await readdir(join(data, CODE_FOLDER))).toEqual([await key()]);
		await writeFile(join(folder, 'kotlin.wasm'), 'another build, a different size');
		value(await kept.dropUnheld(() => Promise.resolve(ok(new Set<BlobId>()))));
		expect(await readdir(join(data, CODE_FOLDER))).toEqual([]);
	});

	it('keys what it keeps by the grammar and the runtime it was read with', async () => {
		const folder = await tempDirectory();
		const kotlin = GRAMMARS.find((g) => g.name === 'kotlin');
		if (kotlin === undefined) throw new Error('kotlin');
		await copyFile(FILES.grammar(kotlin), join(folder, 'kotlin.wasm'));
		const copied: GrammarFiles = {
			runtime: FILES.runtime,
			grammar: () => join(folder, 'kotlin.wasm')
		};
		expect(await packKey(KOTLIN_PACK, copied)).toBe(await key());
		await writeFile(join(folder, 'kotlin.wasm'), 'another build');
		expect(await packKey(KOTLIN_PACK, copied)).not.toBe(await key());
		const otherRuntime: GrammarFiles = { ...FILES, runtime: join(folder, 'kotlin.wasm') };
		expect(await packKey(KOTLIN_PACK, otherRuntime)).not.toBe(await key());
	});
});
