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
 * otherwise. An npm release younger than pnpm's minimum release age waits
 * until a later run. It builds from the new pins before it writes any of them, and
 * runs `pnpm add` only once that build has succeeded; when anything fails, or
 * it is interrupted (SIGINT or SIGTERM, after which it exits 130 or 143), it
 * stops what it started and puts back every file it may change, so the working
 * tree is as it was but for `node_modules`, which `pnpm install` puts back.
 * Only a kill it cannot catch can leave the files half changed; DEVELOPING
 * gives the command that undoes that. It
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
import { chmod, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual, promisify } from 'node:util';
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

/** What the package manager pins, which `pnpm add` may change, in the folder of the package. */
const MANIFESTS: readonly string[] = ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml'];

/** pnpm 12's default, in minutes, when `pnpm config get` reports no configured value. */
const DEFAULT_RELEASE_AGE = 1440;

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
	/** Stops what the script runs and fetches, when the update is interrupted. */
	readonly signal?: AbortSignal;
}

/** The update was interrupted by a signal; the process exits with `exitCode`. */
export class Interrupted extends Error {
	readonly exitCode: number;
	constructor(signal: NodeJS.Signals) {
		super(`Interrupted by ${signal}.`);
		this.exitCode = signal === 'SIGINT' ? 130 : 143;
	}
}

/** `signal` as an option of what takes one, or nothing. */
function stoppedBy(signal: AbortSignal | undefined): { signal?: AbortSignal } {
	return signal === undefined ? {} : { signal };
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
	const { stdout } = await run('git', args, {
		cwd,
		env: isolated(options),
		maxBuffer: 1 << 24,
		...stoppedBy(options.signal)
	});
	return stdout;
}

/** Bytes from an address, failing with what was asked for when it cannot. */
async function download(
	url: string,
	signal: AbortSignal | undefined,
	headers: Record<string, string> = {}
): Promise<Uint8Array> {
	const response = await fetch(url, { headers, redirect: 'follow', signal: signal ?? null });
	if (!response.ok) throw new Error(`${url} answered ${String(response.status)}.`);
	return new Uint8Array(await response.arrayBuffer());
}

/** Public data, asked for with no token: the few requests a week are well within what GitHub allows. */
async function json(url: string, signal: AbortSignal | undefined): Promise<unknown> {
	const headers = { accept: 'application/json' };
	return JSON.parse(new TextDecoder().decode(await download(url, signal, headers)));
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
	const packed = await download(url, options.signal);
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

/**
 * Runs a program, its output shown, failing when it fails. It runs in a
 * process group of its own, so that when the signal aborts, everything it
 * started is ended with it, and the promise settles only once it has exited:
 * nothing it started is left writing when what it changed is put back.
 */
function runInGroup(
	what: string,
	program: string,
	args: readonly string[],
	settings: { cwd?: string; env: NodeJS.ProcessEnv; signal: AbortSignal | undefined }
): Promise<void> {
	return new Promise((done, failed) => {
		settings.signal?.throwIfAborted();
		const child = spawn(program, args, {
			...(settings.cwd === undefined ? {} : { cwd: settings.cwd }),
			env: settings.env,
			stdio: 'inherit',
			detached: true
		});
		const stop = (): void => {
			if (child.pid === undefined) return;
			try {
				process.kill(-child.pid, 'SIGTERM');
			} catch {
				// The group has already gone.
			}
		};
		settings.signal?.addEventListener('abort', stop, { once: true });
		child.on('error', (error) => {
			settings.signal?.removeEventListener('abort', stop);
			failed(error);
		});
		child.on('exit', (code, signal) => {
			settings.signal?.removeEventListener('abort', stop);
			if (code === 0) done();
			else failed(new Error(`${what} failed (${signal ?? `exit code ${String(code)}`}).`));
		});
	});
}

/** Runs the tree-sitter CLI in a process group of its own (`runInGroup`). */
function runCli(options: Options, program: string, args: readonly string[]): Promise<void> {
	return runInGroup('The tree-sitter CLI', program, args, {
		env: isolated(options),
		signal: options.signal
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
	await removePartials(options.folder);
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
		await writeTogether(options.signal, [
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
	signal: AbortSignal | undefined,
	files: readonly (readonly [string, Uint8Array | string])[]
): Promise<void> {
	signal?.throwIfAborted();
	try {
		for (const [path, content] of files) await writeFile(`${path}.partial`, content);
	} catch (error) {
		await Promise.all(files.map(([path]) => rm(`${path}.partial`, { force: true })));
		throw error;
	}
	// Once every file is written, all are renamed, even when interrupted: the
	// renames take a moment, and finishing them is the consistent outcome.
	for (const [path] of files) await rename(`${path}.partial`, path);
}

/** Removes what a write that never finished left in the folder. */
async function removePartials(folder: string): Promise<void> {
	const left = (await readdir(folder).catch(() => [])).filter((file) => file.endsWith('.partial'));
	await Promise.all(left.map((file) => rm(join(folder, file), { force: true })));
}

/** The pins as the working tree has them. */
async function currentPins(folder: string, root: string): Promise<GrammarPins> {
	const record = await readRecord(folder);
	const manifest: unknown = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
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

/** npm's latest release, if it was published at or before the cutoff. */
export function eligibleLatest(name: string, metadata: unknown, cutoff: Date): string | undefined {
	const version = fieldOf(fieldOf(metadata, 'dist-tags'), 'latest');
	if (typeof version !== 'string' || !VERSION.test(version)) {
		throw new Error(`npm gives no newest version of ${name} that is three whole numbers.`);
	}
	const published = fieldOf(fieldOf(metadata, 'time'), version);
	const time = typeof published === 'string' ? Date.parse(published) : NaN;
	if (!Number.isFinite(time)) {
		throw new Error(`npm gives no publication time for ${name}@${version}.`);
	}
	return time <= cutoff.getTime() ? version : undefined;
}

/** The sha256 of the CLI's file in a release, from GitHub's digest of it or else by downloading it. */
async function cliSha256(version: string, asset: string, signal: AbortSignal): Promise<string> {
	const release = await json(
		`https://api.github.com/repos/${CLI_REPOSITORY}/releases/tags/v${version}`,
		signal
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
		await download(
			`https://github.com/${CLI_REPOSITORY}/releases/download/v${version}/${asset}`,
			signal
		)
	);
}

/**
 * Where the update learns the newest pins, and how it adds packages: the
 * network and pnpm, or stand-ins in a test.
 */
export interface UpdateSources {
	branchHead(record: GrammarRecord, signal: AbortSignal): Promise<string>;
	/** The latest version, or undefined when it is too new to install. */
	newestVersion(name: string, signal: AbortSignal): Promise<string | undefined>;
	cliSha256(version: string, asset: string, signal: AbortSignal): Promise<string>;
	/** Pins each `name@version` exactly in devDependencies, in the package at `root`. */
	add(root: string, specs: readonly string[], signal: AbortSignal): Promise<void>;
}

async function networkSources(
	options: Options,
	root: string,
	signal: AbortSignal
): Promise<UpdateSources> {
	const env = {
		...withoutTokens(process.env),
		PNPM_CONFIG_MINIMUM_RELEASE_AGE_STRICT: 'true'
	};
	const { stdout } = await run('pnpm', ['config', 'get', 'minimumReleaseAge'], {
		cwd: root,
		env,
		signal
	});
	const configured = stdout.trim();
	const minutes = configured === 'undefined' ? DEFAULT_RELEASE_AGE : Number(configured);
	if (configured === '' || !Number.isFinite(minutes) || minutes < 0) {
		throw new Error(`pnpm gives an invalid minimum release age: ${configured}.`);
	}
	const cutoff = new Date(Date.now() - minutes * 60_000);
	return {
		branchHead: (record, signal) => branchHead({ ...options, signal }, record),
		newestVersion: async (name, signal) => {
			const version = eligibleLatest(
				name,
				await json(`https://registry.npmjs.org/${encodeURIComponent(name)}`, signal),
				cutoff
			);
			if (version === undefined) console.log(`Waiting for ${name}'s latest release to age.`);
			return version;
		},
		cliSha256,
		add: (root, specs, signal) =>
			runInGroup('pnpm add', 'pnpm', ['add', '--save-dev', '--save-exact', ...specs], {
				cwd: root,
				env,
				signal
			})
	};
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

/**
 * Moves every pin to the newest (see the top of this file). SIGINT and SIGTERM
 * while it runs stop it, put back what it changed, and reject with
 * `Interrupted`; a second one ends the process at once.
 */
export async function update(
	options: Options,
	sources?: UpdateSources,
	root: string = ROOT
): Promise<void> {
	await interruptible(async (signal) =>
		updating(
			{ ...options, signal },
			sources ?? (await networkSources(options, root, signal)),
			root,
			signal
		)
	);
}

/**
 * Runs `work` so that SIGINT or SIGTERM aborts the signal it is given, and it
 * then rejects with `Interrupted`, once `work` has stopped; a second signal
 * ends the process at once.
 */
async function interruptible<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
	const controller = new AbortController();
	const stop = (signal: NodeJS.Signals): void => {
		// Both go, so that a second signal of either kind ends the process at once.
		process.off('SIGINT', stop);
		process.off('SIGTERM', stop);
		controller.abort(new Interrupted(signal));
	};
	process.once('SIGINT', stop);
	process.once('SIGTERM', stop);
	try {
		return await work(controller.signal);
	} catch (error) {
		if (controller.signal.reason instanceof Interrupted) throw controller.signal.reason;
		throw error;
	} finally {
		process.off('SIGINT', stop);
		process.off('SIGTERM', stop);
	}
}

async function updating(
	options: Options,
	sources: UpdateSources,
	root: string,
	signal: AbortSignal
): Promise<void> {
	await removePartials(options.folder);
	const before = await currentPins(options.folder, root);
	const record = await readRecord(options.folder);
	const kotlin = await sources.branchHead(record, signal);
	const versions = new Map<string, string>();
	for (const name of GRAMMAR_PACKAGES) {
		const version = await sources.newestVersion(name, signal);
		if (version === undefined) continue;
		if (!VERSION.test(version)) throw new Error(`${name} ${version} is not three whole numbers.`);
		versions.set(name, version);
	}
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
								sha256: await sources.cliSha256(runtime, record.cli.asset, signal)
							}
			}
		: record;
	const moving = [...versions].filter(([name, version]) => before.packages.get(name) !== version);
	const workspace = join(root, 'pnpm-workspace.yaml');

	signal.throwIfAborted();
	const kept = await saved([
		...[record.file, LICENCE_FILE, RECORD_FILE].map((file) => join(options.folder, file)),
		...MANIFESTS.map((file) => join(root, file))
	]);
	let added = false;
	try {
		const matched = await buildKotlin({ ...options, write: kotlinMoved }, next);
		if (!matched) {
			throw new Error(
				"Kotlin's grammar, built again with no pin moved, does not match its record."
			);
		}
		if (moving.length > 0) {
			signal.throwIfAborted();
			added = true;
			await sources.add(
				root,
				moving.map(([name, version]) => `${name}@${version}`),
				signal
			);
			const after = await saved([workspace]);
			if (!isDeepStrictEqual(after.get(workspace), kept.get(workspace))) {
				throw new Error('pnpm add changed pnpm-workspace.yaml outside the grammar pins.');
			}
		}
		signal.throwIfAborted();
	} catch (error) {
		await restore(kept);
		await removePartials(options.folder);
		const put = `Every file the update changes is as it was${added ? '; run pnpm install to put node_modules back as well' : ''}.`;
		if (signal.aborted && signal.reason instanceof Interrupted) {
			console.error(put);
			throw signal.reason;
		}
		const why = error instanceof Error ? error.message : String(error);
		throw new Error(`${why}\n${put}`, { cause: error });
	}

	const moved = describeMoves(pinsMoved(before, await currentPins(options.folder, root)));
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
		const record = await readRecord(options.folder);
		const matched = await interruptible((signal) => buildKotlin({ ...options, signal }, record));
		return matched ? 0 : 1;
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
			process.exit(error instanceof Interrupted ? error.exitCode : 1);
		}
	);
}
