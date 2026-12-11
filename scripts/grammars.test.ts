/**
 * `pnpm grammars:build` and `pnpm grammars:update` without the network: a
 * stand-in tree-sitter CLI and a grammar's source already in the work folder,
 * as a build that fetched them leaves them, so what is written, and when, is
 * checked here. Building the real grammar is `pnpm grammars:build`'s own, run
 * by hand and each week.
 */
import { chmod, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCommitId } from '../src/lib/core/commit-id.tiny.ts';
import { parseGrammarRecord, type GrammarRecord } from '../src/lib/core/code/grammar-record.ts';
import { tempDirectory } from '../tests/support/fixture-repos.ts';
import { buildKotlin, isolated, KOTLIN_FOLDER, readRecord, type Options } from './grammars.ts';

const COMMITTED = ['grammar.json', 'LICENSE', 'tree-sitter-kotlin.wasm'];

/** A CLI that writes `built` where it is told to, or fails. */
const BUILDS = `#!/bin/sh
while [ $# -gt 0 ]; do
	if [ "$1" = --output ]; then printf built > "$2"; fi
	shift
done
`;
const FAILS = '#!/bin/sh\nexit 1\n';

/** A copy of Kotlin's committed grammar, and a work folder holding `cli` and the source of `record`. */
async function prepared(
	cli: string,
	record: (committed: GrammarRecord) => GrammarRecord
): Promise<{ options: Options; record: GrammarRecord }> {
	const folder = await tempDirectory();
	for (const file of COMMITTED) await copyFile(join(KOTLIN_FOLDER, file), join(folder, file));
	const next = record(await readRecord(folder));
	const work = await tempDirectory();
	const program = join(work, 'cli', next.cli.version, 'tree-sitter');
	await mkdir(join(work, 'cli', next.cli.version), { recursive: true });
	await writeFile(program, cli);
	await chmod(program, 0o755);
	const source = join(work, 'source', next.commit);
	await mkdir(source, { recursive: true });
	await writeFile(join(source, 'LICENSE'), 'The licence at the new commit\n');
	await writeFile(join(source, '.complete'), '');
	return {
		options: { write: true, folder, work, cache: join(work, 'cache'), summary: undefined },
		record: next
	};
}

async function contents(folder: string): Promise<readonly string[]> {
	return Promise.all(
		COMMITTED.map(async (file) =>
			createHash('sha256')
				.update(await readFile(join(folder, file)))
				.digest('hex')
		)
	);
}

const NEWER = parseCommitId('0123456789abcdef0123456789abcdef01234567');

describe("building Kotlin's grammar", () => {
	it('writes nothing when the build fails, the new pins only in memory', async () => {
		if (!NEWER.ok) throw new Error('not a commit');
		const commit = NEWER.value;
		const { options, record } = await prepared(FAILS, (committed) => ({ ...committed, commit }));
		const before = await contents(options.folder);
		await expect(buildKotlin(options, record)).rejects.toThrow('The tree-sitter CLI failed');
		expect(await contents(options.folder)).toEqual(before);
	});

	it('writes the file, its LICENSE and its record together once the build succeeds', async () => {
		if (!NEWER.ok) throw new Error('not a commit');
		const commit = NEWER.value;
		const { options, record } = await prepared(BUILDS, (committed) => ({ ...committed, commit }));
		expect(await buildKotlin(options, record)).toBe(true);
		expect(await readFile(join(options.folder, 'tree-sitter-kotlin.wasm'), 'utf8')).toBe('built');
		expect(await readFile(join(options.folder, 'LICENSE'), 'utf8')).toBe(
			'The licence at the new commit\n'
		);
		const written = parseGrammarRecord(
			await readFile(join(options.folder, 'grammar.json'), 'utf8')
		);
		expect(written.ok ? written.value : written.error).toEqual({
			...record,
			sha256: createHash('sha256').update('built').digest('hex')
		});
	});

	it('when only checking, says a build that differs from its record does not match, and writes nothing', async () => {
		const { options, record } = await prepared(BUILDS, (committed) => committed);
		const before = await contents(options.folder);
		expect(await buildKotlin({ ...options, write: false }, record)).toBe(false);
		expect(await contents(options.folder)).toEqual(before);
	});

	it('runs what it runs with no GitHub token and none of git’s variables', () => {
		const options: Options = {
			write: false,
			folder: KOTLIN_FOLDER,
			work: '/work',
			cache: '/cache',
			summary: undefined
		};
		const env = isolated(options, {
			PATH: '/bin',
			GITHUB_TOKEN: 'secret',
			GH_TOKEN: 'secret',
			GIT_DIR: '/elsewhere'
		});
		expect(env['PATH']).toBe('/bin');
		expect(env['GITHUB_TOKEN']).toBeUndefined();
		expect(env['GH_TOKEN']).toBeUndefined();
		expect(env['GIT_DIR']).toBeUndefined();
	});
});
