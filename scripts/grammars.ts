/**
 * Building Kotlin's grammar, and moving every grammar pin to the newest
 * (docs/DEVELOPING.md, "Commands"; DESIGN 8.7):
 *
 *   node scripts/grammars.ts build [--write] [--work <folder>] [--cache <folder>]
 *   node scripts/grammars.ts update [--summary <file>] [--work <folder>] [--cache <folder>]
 *
 * `build` builds Kotlin's `.wasm` from the commit its record pins
 * (`src/lib/server/code/grammars/kotlin/grammar.json`), with the tree-sitter
 * CLI the record pins, and checks the file's sha256 against the record's and
 * the grammar's LICENSE at that commit against the one committed. With
 * `--write`, it writes the file, the LICENSE and the record's sha256 instead.
 *
 * `update` moves every pin to the newest: Kotlin's grammar to its branch's
 * head, each npm package of `GRAMMAR_PACKAGES` to its newest version (with
 * `pnpm add`), and the CLI to the release of the newest `web-tree-sitter`,
 * since the two move together (`grammar-pins.ts`); then it builds Kotlin
 * again, writing it when its commit or the CLI moved and checking it
 * otherwise. It builds from the new pins before it writes any of them, and
 * runs `pnpm add` only once that build has succeeded; when anything fails, it
 * puts back every file it changed, so the working tree is as it was. It
 * leaves the change in the working tree, prints what moved, and
 * with `--summary` writes that as Markdown to the file given, for the weekly
 * workflow's pull request (`.github/workflows/grammars.yml`).
 *
 * The CLI is a release binary checked by its sha256, as
 * `scripts/ci-install-jj.sh` gets jj, never npm's package, which fetches it in
 * an install script. It and the toolchain it downloads on its first build
 * (wasi-sdk and binaryen, about 1 GB) go in the work folder, `.grammars/` by
 * default, which git ignores; `--cache` puts the toolchain elsewhere, such as
 * one already downloaded. Nothing goes in the home folder: the CLI runs with a
 * home of its own in the work folder. Only x86_64 Linux is supported, the
 * platform of the CLI file the record names. No GitHub token reaches what it
 * runs, nor its own requests, which are of public data.
 */
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { parseCommitId } from '../src/lib/core/commit-id.tiny.ts';
import {
	describeMoves,
	GRAMMAR_PACKAGES,
	pinsMoved,
	type GrammarPins
} from '../src/lib/core/code/grammar-pins.ts';
import {
	grammarRecordText,
	parseGrammarRecord,
	type GrammarRecord
} from '../src/lib/core/code/grammar-record.ts';
import { RUNTIME_PACKAGE } from '../src/lib/core/code/grammars.ts';

const run = promisify(execFile);

const ROOT = join(import.meta.dirname, '..');

/** Kotlin's grammar as committed: the record, the built file and its LICENSE. */
export const KOTLIN_FOLDER = join(ROOT, 'src', 'lib', 'server', 'code', 'grammars', 'kotlin');
const RECORD_FILE = 'grammar.json';
const LICENCE_FILE = 'LICENSE';

/** What the package manager pins, which `pnpm add` changes. */
const MANIFESTS = [join(ROOT, 'package.json'), join(ROOT, 'pnpm-lock.yaml')];

/** A version as npm's registry gives the newest: three whole numbers, and nothing that could be read otherwise. */
const VERSION = /^\d+\.\d+\.\d+$/;

/** The variables that may hold a GitHub token, which nothing this script runs is given. */
const TOKEN_VARIABLES: readonly string[] = ['GITHUB_TOKEN', 'GH_TOKEN'];

/** The tree-sitter project on GitHub, whose releases hold the CLI. */
const CLI_REPOSITORY = 'tree-sitter/tree-sitter';

export interface Options {
	readonly write: boolean;
	/** Where Kotlin's grammar is committed: `KOTLIN_FOLDER`, or another in a test. */
	readonly folder: string;
	readonly work: string;
	readonly cache: string;
	readonly summary: string | undefined;
}

function sha256Of(bytes: Uint8Array): string {
	return createHash('sha256').update(bytes).digest('hex');
}

async function exists(path: string): Promise<boolean> {
	return (await stat(path).catch(() => undefined)) !== undefined;
}

export async function readRecord(folder: string): Promise<GrammarRecord> {
	const path = join(folder, RECORD_FILE);
	const read = parseGrammarRecord(await readFile(path, 'utf8'));
	if (!read.ok) throw new Error(`${path} cannot be read: ${read.error}.`);
	return read.value;
}

/** The environment with no GitHub token in it. */
function withoutTokens(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = {};
	for (const [name, value] of Object.entries(environment)) {
		if (!TOKEN_VARIABLES.includes(name)) env[name] = value;
	}
	return env;
}

/**
 * The environment git and the CLI run in: no GitHub token, none of git's
 * variables, such as a `GIT_DIR` a rebase's `--exec` sets, and no git or
 * tree-sitter settings of the machine's; the home folder and caches are the
 * work folder's.
 */
export function isolated(options: Options, environment = process.env): NodeJS.ProcessEnv {
	const env: NodeJS.ProcessEnv = {};
	for (const [name, value] of Object.entries(withoutTokens(environment))) {
		if (!name.startsWith('GIT_') && !name.startsWith('TREE_SITTER_')) env[name] = value;
	}
	return {
		...env,
		HOME: join(options.work, 'home'),
		XDG_CACHE_HOME: options.cache,
		XDG_CONFIG_HOME: join(options.work, 'home', '.config'),
		TREE_SITTER_DIR: join(options.cache, 'tree-sitter'),
		GIT_CONFIG_NOSYSTEM: '1',
		GIT_CONFIG_GLOBAL: '/dev/null',
		GIT_TERMINAL_PROMPT: '0'
	};
}

async function git(options: Options, cwd: string, ...args: string[]): Promise<string> {
	const { stdout } = await run('git', args, { cwd, env: isolated(options), maxBuffer: 1 << 24 });
	return stdout;
}

/** Bytes from an address, failing with what was asked for when it cannot. */
async function download(url: string, headers: Record<string, string> = {}): Promise<Uint8Array> {
	const response = await fetch(url, { headers, redirect: 'follow' });
	if (!response.ok) throw new Error(`${url} answered ${String(response.status)}.`);
	return new Uint8Array(await response.arrayBuffer());
}

/** Public data, asked for with no token: the few requests a week are well within what GitHub allows. */
async function json(url: string): Promise<unknown> {
	const headers = { accept: 'application/json' };
	return JSON.parse(new TextDecoder().decode(await download(url, headers)));
}

function fieldOf(value: unknown, name: string): unknown {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
	return new Map(Object.entries(value)).get(name);
}

/** The CLI the record pins, downloaded and checked once into the work folder. */
async function cli(options: Options, record: GrammarRecord): Promise<string> {
	const folder = join(options.work, 'cli', record.cli.version);
	const program = join(folder, 'tree-sitter');
	if (await exists(program)) return program;
	if (`${process.platform}-${process.arch}` !== 'linux-x64') {
		throw new Error(
			`The grammars are built only on x86_64 Linux, the platform of the CLI the record names (${record.cli.asset}), not on ${process.platform} ${process.arch}.`
		);
	}
	const url = `https://github.com/${CLI_REPOSITORY}/releases/download/v${record.cli.version}/${record.cli.asset}`;
	console.log(`Downloading the tree-sitter CLI ${record.cli.version}…`);
	const packed = await download(url);
	const found = sha256Of(packed);
	if (found !== record.cli.sha256) {
		throw new Error(
			`${url} has sha256 ${found}, not ${record.cli.sha256} as the record says. Nothing was built.`
		);
	}
	await mkdir(folder, { recursive: true });
	const partial = `${program}.partial`;
	await writeFile(partial, record.cli.asset.endsWith('.gz') ? gunzipSync(packed) : packed);
	await chmod(partial, 0o755);
	await rename(partial, program);
	return program;
}

/** The grammar's source at the record's commit, fetched once into the work folder. */
async function source(options: Options, record: GrammarRecord): Promise<string> {
	const folder = join(options.work, 'source', record.commit);
	if (await exists(join(folder, '.complete'))) return folder;
	await rm(folder, { recursive: true, force: true });
	await mkdir(folder, { recursive: true });
	console.log(`Fetching ${record.repository} at ${record.commit}…`);
	await git(options, folder, 'init', '--quiet');
	await git(options, folder, 'fetch', '--quiet', '--depth', '1', record.repository, record.commit);
	await git(
		options,
		folder,
		'-c',
		'advice.detachedHead=false',
		'checkout',
		'--quiet',
		'FETCH_HEAD'
	);
	const head = (await git(options, folder, 'rev-parse', 'HEAD')).trim();
	if (head !== record.commit) throw new Error(`Fetched ${head}, not ${record.commit}.`);
	await writeFile(join(folder, '.complete'), '');
	return folder;
}

/** Runs the CLI, its output shown, failing when it fails. */
function runCli(options: Options, program: string, args: readonly string[]): Promise<void> {
	return new Promise((done, failed) => {
		const child = spawn(program, args, { env: isolated(options), stdio: 'inherit' });
		child.on('error', failed);
		child.on('exit', (code, signal) => {
			if (code === 0) done();
			else
				failed(new Error(`The tree-sitter CLI failed (${signal ?? `exit code ${String(code)}`}).`));
		});
	});
}

/**
 * Builds Kotlin's grammar from `record`, which need not be written yet, then
 * checks it and its LICENSE against what is committed in `options.folder`, or,
 * with `write`, writes the file, the LICENSE and the record with the file's
 * sha256 there, together, only once the build has succeeded. Returns whether
 * they matched (always true when writing).
 */
export async function buildKotlin(options: Options, record: GrammarRecord): Promise<boolean> {
	const program = await cli(options, record);
	const grammar = await source(options, record);
	await mkdir(join(options.work, 'home'), { recursive: true });
	const out = join(options.work, 'out', record.file);
	await mkdir(join(options.work, 'out'), { recursive: true });
	await rm(out, { force: true });
	console.log(`Building ${record.file} with the tree-sitter CLI ${record.cli.version}…`);
	await runCli(options, program, ['build', '--wasm', '--output', out, grammar]);
	const built = await readFile(out);
	const sha256 = sha256Of(built);
	const licence = await readFile(join(grammar, LICENCE_FILE), 'utf8');
	const committed = join(options.folder, record.file);
	const committedLicence = join(options.folder, LICENCE_FILE);
	if (options.write) {
		await writeTogether([
			[committed, built],
			[committedLicence, licence],
			[join(options.folder, RECORD_FILE), grammarRecordText({ ...record, sha256 })]
		]);
		console.log(`Wrote ${record.file} (sha256 ${sha256}), its LICENSE and its record.`);
		return true;
	}
	let matched = true;
	if (sha256 !== record.sha256) {
		console.error(
			`The build of ${record.file} has sha256 ${sha256}, not ${record.sha256} as its record says.`
		);
		matched = false;
	}
	const committedFile = await readFile(committed).catch(() => undefined);
	if (committedFile === undefined || sha256Of(committedFile) !== record.sha256) {
		console.error(`The committed ${record.file} does not have the sha256 its record says.`);
		matched = false;
	}
	if ((await readFile(committedLicence, 'utf8').catch(() => '')) !== licence) {
		console.error(`The committed LICENSE is not the grammar's at ${record.commit}.`);
		matched = false;
	}
	if (matched) console.log(`${record.file} built again matches its record: sha256 ${sha256}.`);
	return matched;
}

/**
 * Writes each file beside itself first, then renames them all into place, so
 * a failure while writing leaves none of them changed.
 */
async function writeTogether(
	files: readonly (readonly [string, Uint8Array | string])[]
): Promise<void> {
	try {
		for (const [path, content] of files) await writeFile(`${path}.partial`, content);
	} catch (error) {
		await Promise.all(files.map(([path]) => rm(`${path}.partial`, { force: true })));
		throw error;
	}
	for (const [path] of files) await rename(`${path}.partial`, path);
}

/** The pins as the working tree has them. */
async function currentPins(folder: string): Promise<GrammarPins> {
	const record = await readRecord(folder);
	const manifest: unknown = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
	const pinned = fieldOf(manifest, 'devDependencies');
	const packages = new Map<string, string>();
	for (const name of GRAMMAR_PACKAGES) {
		const version = fieldOf(pinned, name);
		if (typeof version !== 'string' || !VERSION.test(version)) {
			throw new Error(`package.json pins no exact version of ${name} in devDependencies.`);
		}
		packages.set(name, version);
	}
	return { kotlin: record.commit, cli: record.cli.version, packages };
}

/** The head of the branch the record follows. */
async function branchHead(options: Options, record: GrammarRecord): Promise<string> {
	const listed = await git(
		options,
		ROOT,
		'ls-remote',
		record.repository,
		`refs/heads/${record.branch}`
	);
	const commit = parseCommitId(listed.split('\t')[0]?.trim() ?? '');
	if (!commit.ok) throw new Error(`${record.repository} has no branch ${record.branch}.`);
	return commit.value;
}

async function newestVersion(name: string): Promise<string> {
	const version = fieldOf(await json(`https://registry.npmjs.org/${name}/latest`), 'version');
	if (typeof version !== 'string' || !VERSION.test(version)) {
		throw new Error(`npm gives no newest version of ${name} that is three whole numbers.`);
	}
	return version;
}

/** The sha256 of the CLI's file in a release, from GitHub's digest of it or else by downloading it. */
async function cliSha256(version: string, asset: string): Promise<string> {
	const release = await json(
		`https://api.github.com/repos/${CLI_REPOSITORY}/releases/tags/v${version}`
	);
	const assets = fieldOf(release, 'assets');
	const listed: readonly unknown[] = Array.isArray(assets) ? assets : [];
	const found = listed.find((entry) => fieldOf(entry, 'name') === asset);
	if (found === undefined) {
		throw new Error(`The tree-sitter release v${version} has no ${asset}.`);
	}
	const digest = fieldOf(found, 'digest');
	if (typeof digest === 'string' && /^sha256:[0-9a-f]{64}$/.test(digest)) return digest.slice(7);
	return sha256Of(
		await download(`https://github.com/${CLI_REPOSITORY}/releases/download/v${version}/${asset}`)
	);
}

/** Each file's bytes now, or none where it is not there, to put back with `restore`. */
async function saved(
	paths: readonly string[]
): Promise<ReadonlyMap<string, Uint8Array | undefined>> {
	const kept = new Map<string, Uint8Array | undefined>();
	for (const path of paths) kept.set(path, await readFile(path).catch(() => undefined));
	return kept;
}

async function restore(kept: ReadonlyMap<string, Uint8Array | undefined>): Promise<void> {
	for (const [path, bytes] of kept) {
		if (bytes === undefined) await rm(path, { force: true });
		else await writeFile(path, bytes);
	}
}

async function update(options: Options): Promise<void> {
	const before = await currentPins(options.folder);
	const record = await readRecord(options.folder);
	const kotlin = await branchHead(options, record);
	const versions = new Map<string, string>();
	for (const name of GRAMMAR_PACKAGES) versions.set(name, await newestVersion(name));
	const runtime = versions.get(RUNTIME_PACKAGE) ?? before.cli;

	const kotlinMoved = kotlin !== record.commit || runtime !== record.cli.version;
	const commit = parseCommitId(kotlin);
	if (!commit.ok) throw new Error(`${kotlin} is not a commit.`);
	const next: GrammarRecord = kotlinMoved
		? {
				...record,
				commit: commit.value,
				cli:
					runtime === record.cli.version
						? record.cli
						: {
								...record.cli,
								version: runtime,
								sha256: await cliSha256(runtime, record.cli.asset)
							}
			}
		: record;
	const moving = [...versions].filter(([name, version]) => before.packages.get(name) !== version);

	const kept = await saved([
		...[record.file, LICENCE_FILE, RECORD_FILE].map((file) => join(options.folder, file)),
		...MANIFESTS
	]);
	try {
		const matched = await buildKotlin({ ...options, write: kotlinMoved }, next);
		if (!matched) {
			throw new Error(
				"Kotlin's grammar, built again with no pin moved, does not match its record."
			);
		}
		if (moving.length > 0) {
			await run(
				'pnpm',
				['add', '--save-dev', '--save-exact', ...moving.map(([n, v]) => `${n}@${v}`)],
				{ cwd: ROOT, env: withoutTokens(process.env) }
			);
		}
	} catch (error) {
		await restore(kept);
		const why = error instanceof Error ? error.message : String(error);
		throw new Error(`${why}\nEvery file the update changed is as it was.`, { cause: error });
	}

	const moved = describeMoves(pinsMoved(before, await currentPins(options.folder)));
	console.log(moved);
	if (options.summary !== undefined) await writeFile(options.summary, `${moved}\n`);
}

function optionsOf(args: readonly string[]): { command: string | undefined; options: Options } {
	const valueOf = (flag: string): string | undefined => {
		const at = args.indexOf(flag);
		return at === -1 ? undefined : args[at + 1];
	};
	const work = resolve(valueOf('--work') ?? join(ROOT, '.grammars'));
	return {
		command: args[0],
		options: {
			write: args.includes('--write'),
			folder: KOTLIN_FOLDER,
			work,
			cache: resolve(valueOf('--cache') ?? join(work, 'cache')),
			summary: valueOf('--summary')
		}
	};
}

async function main(): Promise<number> {
	const { command, options } = optionsOf(process.argv.slice(2));
	if (command === 'build') {
		return (await buildKotlin(options, await readRecord(options.folder))) ? 0 : 1;
	}
	if (command === 'update') {
		await update(options);
		return 0;
	}
	console.error(
		'Usage: node scripts/grammars.ts build [--write] [--work <folder>] [--cache <folder>]\n' +
			'       node scripts/grammars.ts update [--summary <file>] [--work <folder>] [--cache <folder>]'
	);
	return 2;
}

if (import.meta.main) {
	main().then(
		(code) => {
			process.exitCode = code;
		},
		(error: unknown) => {
			console.error(error instanceof Error ? error.message : String(error));
			process.exitCode = 1;
		}
	);
}
