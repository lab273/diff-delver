/**
 * `pnpm grammars:build` and `pnpm grammars:update` without the network: a
 * stand-in tree-sitter CLI and a grammar's source already in the work folder,
 * as a build that fetched them leaves them, and stand-ins for the network and
 * `pnpm add`, so what is written, when, and what is put back, is checked here. Building the real grammar is `pnpm grammars:build`'s own, run
 * by hand and each week.
 */
import { chmod, copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCommitId } from '../src/lib/core/commit-id.tiny.ts';
import { parseGrammarRecord, type GrammarRecord } from '../src/lib/core/code/grammar-record.ts';
import { tempDirectory } from '../tests/support/fixture-repos.ts';
import {
	buildKotlin,
	eligibleLatest,
	Interrupted,
	isolated,
	KOTLIN_FOLDER,
	readRecord,
	update,
	type Options,
	type UpdateSources
} from './grammars.ts';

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

const MANIFESTS = ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml'];
const REPOSITORY = join(import.meta.dirname, '..');

describe('npm release age', () => {
	const name = 'web-tree-sitter';
	const version = '0.27.3';
	const published = '2026-12-14T12:00:00.000Z';
	const metadata = { 'dist-tags': { latest: version }, time: { [version]: published } };

	it('defers the latest release until it meets the age cutoff', () => {
		expect(eligibleLatest(name, metadata, new Date('2026-12-14T11:59:59.999Z'))).toBeUndefined();
		expect(eligibleLatest(name, metadata, new Date(published))).toBe(version);
	});

	it('rejects metadata that cannot date the latest release', () => {
		expect(() => eligibleLatest(name, { ...metadata, time: {} }, new Date(published))).toThrow(
			'no publication time for web-tree-sitter@0.27.3'
		);
	});
});

/** Kotlin's grammar and the package's manifests as they are now, byte for byte, with every file in the grammar's folder. */
async function everything(options: Options, root: string): Promise<readonly unknown[]> {
	return [
		(await readdir(options.folder)).toSorted(),
		await contents(options.folder),
		...(await Promise.all(MANIFESTS.map((file) => readFile(join(root, file), 'utf8'))))
	];
}

/** A package of its own with the repository's manifests, and an update whose Kotlin moved and tree-sitter-java has a newer version. */
async function updating(
	add: UpdateSources['add']
): Promise<{ options: Options; root: string; sources: UpdateSources }> {
	if (!NEWER.ok) throw new Error('not a commit');
	const commit = NEWER.value;
	const { options } = await prepared(BUILDS, (committed) => ({ ...committed, commit }));
	const root = await tempDirectory();
	for (const file of MANIFESTS) await copyFile(join(REPOSITORY, file), join(root, file));
	const manifest: unknown = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
	const pinned = new Map(
		Object.entries(
			(typeof manifest === 'object' && manifest !== null && 'devDependencies' in manifest
				? manifest.devDependencies
				: {}) ?? {}
		)
	);
	const sources: UpdateSources = {
		branchHead: () => Promise.resolve(commit),
		newestVersion: (name) =>
			Promise.resolve(name === 'tree-sitter-java' ? '9.9.9' : String(pinned.get(name))),
		cliSha256: () => Promise.reject(new Error('the CLI did not move')),
		add
	};
	return { options, root, sources };
}

/** What `pnpm add` may leave when it fails part way: every manifest changed or gone. */
async function spoil(root: string): Promise<void> {
	await writeFile(join(root, 'package.json'), '{}');
	await writeFile(join(root, 'pnpm-lock.yaml'), 'spoilt');
	await rm(join(root, 'pnpm-workspace.yaml'));
}

describe("moving the grammars' pins", () => {
	it('rolls back when a successful pnpm add changes the workspace policy', async () => {
		const world = await updating(async (where) => {
			await writeFile(
				join(where, 'pnpm-workspace.yaml'),
				'minimumReleaseAgeExclude:\n  - web-tree-sitter@0.27.3\n'
			);
		});
		const before = await everything(world.options, world.root);
		await expect(update(world.options, world.sources, world.root)).rejects.toThrow(
			'pnpm add changed pnpm-workspace.yaml outside the grammar pins.'
		);
		expect(await everything(world.options, world.root)).toEqual(before);
	});

	it('puts back every file, byte for byte, when pnpm add fails after the grammar was written', async () => {
		const world = await updating(async (where) => {
			await spoil(where);
			throw new Error('pnpm add failed');
		});
		const before = await everything(world.options, world.root);
		await expect(update(world.options, world.sources, world.root)).rejects.toThrow(
			/pnpm add failed\nEvery file the update changes is as it was; run pnpm install/
		);
		expect(await everything(world.options, world.root)).toEqual(before);
	});

	it('puts back every file when interrupted, and says how the process ends', async () => {
		const world = await updating(async (where, _specs, signal) => {
			await spoil(where);
			process.emit('SIGTERM', 'SIGTERM');
			signal.throwIfAborted();
			throw new Error('not stopped');
		});
		const before = await everything(world.options, world.root);
		const ending = update(world.options, world.sources, world.root);
		await expect(ending).rejects.toBeInstanceOf(Interrupted);
		await expect(ending).rejects.toMatchObject({ exitCode: 143 });
		expect(await everything(world.options, world.root)).toEqual(before);
		expect(process.listenerCount('SIGTERM')).toBe(0);
	});

	it('updates eligible pins and leaves a deferred runtime and CLI pinned together', async () => {
		const world = await updating(async (where, specs) => {
			expect(specs).toEqual(['tree-sitter-java@9.9.9']);
			const text = await readFile(join(where, 'package.json'), 'utf8');
			await writeFile(
				join(where, 'package.json'),
				text.replace(/"tree-sitter-java": "[^"]+"/, '"tree-sitter-java": "9.9.9"')
			);
		});
		const summary = join(world.options.work, 'moved.md');
		await writeFile(join(world.options.folder, 'grammar.json.partial'), 'left by a killed run');
		const sources = {
			...world.sources,
			newestVersion: (name: string, signal: AbortSignal) =>
				name === 'web-tree-sitter'
					? Promise.resolve(undefined)
					: world.sources.newestVersion(name, signal)
		};
		const before = await readRecord(world.options.folder);
		await update({ ...world.options, summary }, sources, world.root);
		expect((await readRecord(world.options.folder)).cli).toEqual(before.cli);
		const moved = await readFile(summary, 'utf8');
		expect(moved).toContain("- Kotlin's grammar:");
		expect(moved).toContain('- tree-sitter-java:');
		expect(moved).toContain('→ 9.9.9');
		expect(moved).not.toContain('web-tree-sitter');
		expect(await readFile(join(world.options.folder, 'tree-sitter-kotlin.wasm'), 'utf8')).toBe(
			'built'
		);
		expect(
			(await readdir(world.options.folder)).filter((file) => file.endsWith('.partial'))
		).toEqual([]);
	});
});
