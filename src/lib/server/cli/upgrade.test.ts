/**
 * `diff-delver upgrade`, run as a process from the build, as a person runs it:
 * from a copy of the build laid out as npx keeps a package in its cache, in a
 * cache of the test's own (`npm_config_cache`), with a stand-in `npx` first on
 * `PATH` that records how it was run and plays npx downloading the newest
 * release. Neither the machine's npm cache nor the network is touched, and
 * the command is given a data folder of the test's own, whose daemon, when a
 * test starts one, runs from that copy or in the test's process.
 */
import { execFile, spawn } from 'node:child_process';
import { chmod, cp, mkdir, readFile, readdir, stat, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { parseAbsolutePath, type AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import { RELEASE_ADDRESS } from '#lib/core/agent-setup/agent-server.ts';
import { RUN_COMMAND, STOPPED_DAEMON } from '#lib/core/cli/upgrade.ts';
import { readLockfile } from '#lib/server/daemon/lockfile.ts';
import { probeLock } from '#lib/server/daemon/probe.ts';
import { BUILT_COMMAND } from '../../../../tests/support/build.ts';
import { testDaemon } from '../../../../tests/support/daemons.ts';
import { tempDirectory } from '../../../../tests/support/fixture-repos.ts';

import { servesFrom } from './upgrade.ts';

it('recognises a serving daemon from another Node installation in a cache with spaces', () => {
	const folder = '/cache with spaces/hash';
	const command = `/old/bin/node ${folder}/node_modules/.bin/diff-delver`;
	expect(servesFrom(`${command} serve\n`, folder)).toBe(true);
	expect(servesFrom(`${command} serve --instance test`, folder)).toBe(true);
	expect(servesFrom(`${command} server`, folder)).toBe(false);
	expect(servesFrom(`${command} serve`, '/other')).toBe(false);
});

const ROOT = join(import.meta.dirname, '..', '..', '..', '..');
const HASH = '0123456789abcdef';

interface Ran {
	readonly code: number;
	readonly stdout: string;
	readonly stderr: string;
}

interface Place {
	readonly dir: string;
	readonly cache: string;
	/** npx's copy: `<cache>/_npx/<hash>`. */
	readonly copy: string;
	/** The command as npx runs it, through `node_modules/.bin`. */
	readonly command: string;
	/** Where the stand-in npx writes each run's arguments. */
	readonly calls: string;
	readonly bin: string;
	/** The data folder the command is given. */
	readonly data: AbsolutePath;
}

/**
 * A copy of the build's command in `folder`, as a package's folder holds it:
 * with the app as well when `whole`, so its daemon can serve.
 */
async function packageIn(folder: string, whole: boolean): Promise<void> {
	await mkdir(join(folder, 'bin'), { recursive: true });
	await cp(BUILT_COMMAND, join(folder, 'bin', 'diff-delver.js'));
	await cp(join(ROOT, 'build', whole ? '' : 'cli'), join(folder, 'build', whole ? '' : 'cli'), {
		recursive: true,
		filter: (source) => !source.endsWith('.map')
	});
	await writeFile(
		join(folder, 'package.json'),
		JSON.stringify({
			name: 'diff-delver',
			version: '0.0.1',
			type: 'module',
			private: true,
			imports: { '#build/handler.js': './build/handler.js' }
		})
	);
}

/** npx's copy of diff delver in a cache of the test's own, and a stand-in npx that refills it. */
async function npxCache(
	options: { readonly address?: string; readonly whole?: boolean } = {}
): Promise<Place> {
	const dir = await tempDirectory();
	const cache = join(dir, 'cache');
	const copy = join(cache, '_npx', HASH);
	const ours = join(copy, 'node_modules', 'diff-delver');
	await packageIn(ours, options.whole ?? false);
	const address = options.address ?? RELEASE_ADDRESS;
	await writeFile(
		join(copy, 'package.json'),
		JSON.stringify({
			dependencies: { 'diff-delver': address },
			_npx: { packages: [address] }
		})
	);
	await mkdir(join(copy, 'node_modules', '.bin'));
	const command = join(copy, 'node_modules', '.bin', 'diff-delver');
	await symlink('../diff-delver/bin/diff-delver.js', command);
	const calls = join(dir, 'npx-calls');
	const bin = join(dir, 'bin');
	await mkdir(bin);
	// Fails, as without the network, while the test has left a file saying so.
	await writeFile(
		join(bin, 'npx'),
		[
			'#!/bin/sh',
			`printf '%s\\n' "$*" >> '${calls}'`,
			`if [ -e '${join(dir, 'ended')}' ]; then kill -TERM $$; fi`,
			`if [ -e '${join(dir, 'offline')}' ]; then echo 'npm error code ENOTFOUND' >&2; echo 'npm error network request failed' >&2; exit 1; fi`,
			`mkdir -p "$npm_config_cache/_npx/${HASH}"`,
			'echo "diff-delver 0.3.0+aaaaaaaaaaaa (abc1234)"',
			''
		].join('\n')
	);
	await chmod(join(bin, 'npx'), 0o755);
	const data = parseAbsolutePath(join(dir, 'data'));
	if (!data.ok) throw new Error('not a path');
	return { dir, cache, copy, command, calls, bin, data: data.value };
}

/** The environment a command runs with: the test's own npm cache, home folder and stand-in npx. */
function environment(place: Place): NodeJS.ProcessEnv {
	return {
		...process.env,
		PATH: `${place.bin}:${process.env['PATH'] ?? ''}`,
		npm_config_cache: place.cache,
		HOME: join(place.dir, 'home'),
		XDG_DATA_HOME: join(place.dir, 'home', '.local', 'share')
	};
}

function run(command: string, place: Place): Promise<Ran> {
	const env = environment(place);
	return new Promise((resolve) => {
		execFile(
			process.execPath,
			[command, 'upgrade', '--data-directory', place.data],
			{ cwd: place.dir, env },
			(error, stdout, stderr) => {
				const code = error === null ? 0 : typeof error.code === 'number' ? error.code : 1;
				resolve({ code, stdout, stderr });
			}
		);
	});
}

async function exists(where: string): Promise<boolean> {
	return (await stat(where).catch(() => undefined)) !== undefined;
}

async function calls(place: Place): Promise<string[]> {
	const text = await readFile(place.calls, 'utf8').catch(() => '');
	return text.split('\n').filter((line) => line !== '');
}

/** Whether a daemon answers for the place's data folder. */
async function answering(place: Place): Promise<boolean> {
	const content = await readLockfile(place.data);
	return content.kind === 'lock' && (await probeLock(content.lock)).kind === 'answering';
}

/** Starts the copy's own daemon for the place's data folder, as its command starts one, and waits until it answers. */
async function serveFromCopy(place: Place): Promise<void> {
	const daemon = spawn(process.execPath, [place.command, 'serve', '--data-directory', place.data], {
		env: environment(place),
		stdio: 'ignore',
		detached: true
	});
	onTestFinished(() => {
		if (daemon.exitCode === null && daemon.signalCode === null) daemon.kill('SIGKILL');
	});
	const state = { gone: false };
	daemon.once('exit', () => {
		state.gone = true;
	});
	while (!(await answering(place))) {
		if (state.gone) throw new Error('The copy’s daemon ended before it answered.');
		await new Promise((resolve) => setTimeout(resolve, 25));
	}
}

describe('diff-delver upgrade', () => {
	it('removes the copy npx keeps, has npx download the newest release, and says which it is', async () => {
		const place = await npxCache();
		const ran = await run(place.command, place);
		expect(ran.stderr).toBe('');
		expect(ran.code).toBe(0);
		expect(ran.stdout.trim().split('\n')).toEqual([
			`Removed the copy npx kept, ${place.copy}. Downloading the newest release…`,
			'diff delver 0.3.0 is installed now. The next diff-delver command runs it and replaces an older diff delver that is still running, whose open pages offer to reload; an agent’s diff delver server runs it the next time the agent starts it.'
		]);
		expect(await calls(place)).toEqual([`--yes ${RELEASE_ADDRESS} --version`]);
		// The old copy is gone; what is there is what npx made again.
		expect(await readdir(place.copy)).toEqual([]);
	});

	it('says plainly, once the old copy is gone, that the usual command downloads the newest release', async () => {
		const place = await npxCache();
		await writeFile(join(place.dir, 'offline'), '');
		const ran = await run(place.command, place);
		expect(ran.code).toBe(1);
		expect(ran.stderr.trim()).toBe(
			`diff delver removed the copy npx kept, ${place.copy}, but npx could not download the newest release: npx ended with status 1, saying: npm error network request failed The next time you run ${RUN_COMMAND}, with the network, npx downloads it.`
		);
		expect(await exists(place.copy)).toBe(false);
	});

	it('says npx was ended by a signal, not that its time ran out, when something else ended it', async () => {
		const place = await npxCache();
		await writeFile(join(place.dir, 'ended'), '');
		const ran = await run(place.command, place);
		expect(ran.code).toBe(1);
		expect(ran.stderr.trim()).toBe(
			`diff delver removed the copy npx kept, ${place.copy}, but npx could not download the newest release: npx was ended by SIGTERM. The next time you run ${RUN_COMMAND}, with the network, npx downloads it.`
		);
	});

	it("removes nothing from a folder that is not plainly npx's copy of diff delver", async () => {
		const place = await npxCache();
		await writeFile(join(place.copy, 'package.json'), '{"dependencies":{}}');
		const ran = await run(place.command, place);
		expect(ran.code).toBe(1);
		expect(ran.stderr.trim()).toBe(
			`diff delver did not remove ${place.copy}: it looks like the copy npx keeps, but it has no package.json as npx writes it. Nothing was changed. To move to the newest release, delete that folder yourself if it is npx's, then run ${RUN_COMMAND} again.`
		);
		expect(await exists(join(place.copy, 'node_modules', 'diff-delver', 'bin'))).toBe(true);
		expect(await calls(place)).toEqual([]);
	});

	it('stops the daemon running from the copy before removing it, and says the next command starts the new one', async () => {
		const place = await npxCache({ whole: true });
		await serveFromCopy(place);
		const ran = await run(place.command, place);
		expect(ran.stderr).toBe('');
		expect(ran.code).toBe(0);
		expect(ran.stdout.trim().split('\n').slice(0, 2)).toEqual([
			STOPPED_DAEMON,
			`Removed the copy npx kept, ${place.copy}. Downloading the newest release…`
		]);
		expect((await readLockfile(place.data)).kind).toBe('none');
	});

	it('leaves alone a daemon of the data folder that runs from elsewhere', async () => {
		const place = await npxCache();
		await testDaemon({ dataDirectory: place.data });
		const ran = await run(place.command, place);
		expect(ran.code).toBe(0);
		expect(ran.stdout).not.toContain(STOPPED_DAEMON);
		expect(await answering(place)).toBe(true);
	});

	it('leaves alone a copy npx installed from another address', async () => {
		const other = 'https://github.com/lab273/diff-delver/releases/download/v0.2.0/diff-delver.tgz';
		const place = await npxCache({ address: other });
		const ran = await run(place.command, place);
		expect(ran.code).toBe(1);
		expect(ran.stderr.trim()).toBe(
			`diff delver did not remove ${place.copy}: npx installed this copy from ${other}, not ${RELEASE_ADDRESS}, so diff-delver upgrade changed nothing. To move to the newest release, run ${RUN_COMMAND}.`
		);
		expect(await exists(join(place.copy, 'node_modules', 'diff-delver', 'bin'))).toBe(true);
		expect(await calls(place)).toEqual([]);
	});

	it("never follows a link out of npx's cache", async () => {
		const place = await npxCache();
		// npx's folder is a link to a copy elsewhere: what it points at is not npx's.
		const elsewhere = join(place.dir, 'elsewhere');
		await cp(place.copy, elsewhere, { recursive: true, verbatimSymlinks: true });
		const linked = join(place.cache, '_npx', 'fedcba9876543210');
		await symlink(elsewhere, linked);
		const ran = await run(join(linked, 'node_modules', '.bin', 'diff-delver'), place);
		expect(ran.code).toBe(1);
		expect(ran.stdout).toContain(
			`This copy of diff delver, in ${join(elsewhere, 'node_modules', 'diff-delver')}, is not one npx keeps, so diff-delver upgrade changed nothing.`
		);
		expect(await exists(join(elsewhere, 'node_modules', 'diff-delver', 'bin'))).toBe(true);
		expect(await calls(place)).toEqual([]);
	});

	it("changes nothing in a clone's build, and says what to do instead", async () => {
		const place = await npxCache();
		const ran = await run(BUILT_COMMAND, place);
		expect(ran.code).toBe(1);
		expect(ran.stdout.trim()).toBe(
			`This copy of diff delver, in ${dirname(dirname(BUILT_COMMAND))}, is not one npx keeps, so diff-delver upgrade changed nothing. If it is a clone of diff delver, run git pull there, then pnpm install and pnpm build. To use the newest release instead, run ${RUN_COMMAND}.`
		);
		expect(await calls(place)).toEqual([]);
	});
});
