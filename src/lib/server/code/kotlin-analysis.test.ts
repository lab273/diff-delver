import { mkdir, utimes, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { it, expect } from 'vitest';
import { tempDirectory } from '../../../../tests/support/fixture-repos.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';
import { parseTreeId } from '#lib/core/tree-id.tiny.ts';
import { analysisFile, readAnalysis } from './kotlin-analysis.ts';

it('only reports Kotlin activity for the matching trees and stops showing abandoned work', async () => {
	const data = await tempDirectory();
	const a = value(parseTreeId('a'.repeat(40))),
		b = value(parseTreeId('b'.repeat(40)));
	const file = analysisFile(data, a, b);
	await mkdir(dirname(file));
	const get = () => readAnalysis(data, a, b);
	const job = { phase: 'indexing', percent: 24, links: [] };
	await writeFile(file, JSON.stringify(job));
	expect(await get()).toEqual(job);
	expect((await readAnalysis(data, b, a)).phase).toBe('off');
	await utimes(file, 0, 0);
	expect((await get()).phase).toBe('failed');
	await writeFile(
		file,
		JSON.stringify({
			...job,
			phase: 'partial',
			percent: null,
			links: [{ from: 'a.kt', to: 'b.kt', name: 'total', line: 4, target: 7 }]
		})
	);
	await utimes(file, 0, 0);
	expect((await get()).links).toHaveLength(1);
	await writeFile(file, '{');
	expect((await get()).phase).toBe('failed');
});
