/**
 * What reading code found, kept on disk by blob (`kept-code.ts`): read once
 * and then taken from the data folder, by another service on the same folder
 * too; one kept file damaged is read again; a language with no pack keeps
 * nothing; its size is counted; and tidying drops the blobs no store holds,
 * the folders of packs that are no longer current and half-written files.
 */
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseBlobId, type BlobId } from '#lib/core/blob-id.tiny.ts';
import { parseLineText, type LineText } from '#lib/core/line-text.tiny.ts';
import { ok } from '#lib/core/result.ts';
import { tempDirectory } from '../../../../tests/support/fixture-repos.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';
import { CodeReader, type ReadCode } from './code-reader.ts';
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
		read: (lines, language) => {
			count += 1;
			return reader.read(lines, language);
		},
		count: () => count
	};
}

const lines = () => Promise.resolve(ok(LINES));

describe('what reading code found, kept by blob', () => {
	it('reads a blob once, and later, in another service on the same folder, takes what it kept', async () => {
		const data = await tempDirectory();
		const first = counting();
		const kept = new KeptCode(data, first.read, () => undefined);
		const tags = value(await kept.tagsOf(blob('a'), 'kotlin', lines));
		expect(tags?.definitions.map((d) => d.name)).toEqual(['Cart', 'total']);
		expect(value(await kept.tagsOf(blob('a'), 'kotlin', lines))).toEqual(tags);
		expect(first.count()).toBe(1);
		const second = counting();
		const again = new KeptCode(data, second.read, () => undefined);
		expect(value(await again.tagsOf(blob('a'), 'kotlin', lines))).toEqual(tags);
		expect(second.count()).toBe(0);
		expect(await again.size()).toBeGreaterThan(0);
	});

	it('reads again a kept file that cannot be read, and keeps nothing for a language with no pack', async () => {
		const data = await tempDirectory();
		const reader = counting();
		const kept = new KeptCode(data, reader.read, () => undefined);
		const folder = join(data, CODE_FOLDER, packKey(KOTLIN_PACK), 'bb');
		await mkdir(folder, { recursive: true });
		await writeFile(join(folder, `${blob('b')}.json`), '{"definitions": [');
		expect(value(await kept.tagsOf(blob('b'), 'kotlin', lines))?.definitions).toHaveLength(2);
		expect(reader.count()).toBe(1);
		expect(value(await kept.tagsOf(blob('c'), 'rust', lines))).toBeUndefined();
		expect(reader.count()).toBe(1);
		expect(await readdir(join(data, CODE_FOLDER))).toEqual([packKey(KOTLIN_PACK)]);
	});

	it('drops the blobs no store holds, the folders of other packs and half-written files', async () => {
		const data = await tempDirectory();
		const kept = new KeptCode(data, counting().read, () => undefined);
		value(await kept.tagsOf(blob('a'), 'kotlin', lines));
		value(await kept.tagsOf(blob('d'), 'kotlin', lines));
		const pack = join(data, CODE_FOLDER, packKey(KOTLIN_PACK));
		await writeFile(join(pack, 'aa', `${blob('a')}.json.1-1.partial`), '{');
		await mkdir(join(data, CODE_FOLDER, 'kotlin-000000000000'), { recursive: true });
		const asked: BlobId[][] = [];
		const dropped = await kept.dropUnheld((blobs) => {
			asked.push([...blobs]);
			return Promise.resolve(ok(new Set([blob('a')])));
		});
		expect(value(dropped)).toBe(1);
		expect(asked.map((blobs) => blobs.toSorted())).toEqual([[blob('a'), blob('d')]]);
		expect(await readdir(join(data, CODE_FOLDER))).toEqual([packKey(KOTLIN_PACK)]);
		expect(await readdir(join(pack, 'aa'))).toEqual([`${blob('a')}.json`]);
		expect(await readdir(join(pack, 'dd'))).toEqual([]);
	});
});
