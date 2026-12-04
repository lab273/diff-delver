/**
 * The tests' guards: every test runs with `NO_SERVICE_VARIABLE` set, and with
 * it the launcher starts even the machine's default instance in the
 * background, never as a systemd user service, on any machine (DESIGN 3.3);
 * without git's variables that point it at a repository, so tests run from a
 * rebase's `--exec` or a hook never write into the real one; and without the
 * variables that choose a diff delver instance or data folder, so a shell that
 * sets them never points a test at the developer's own.
 */
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { NO_SERVICE_VARIABLE } from '../src/lib/core/daemon/user-service.ts';
import { DEFAULT_INSTANCE, parseInstance } from '../src/lib/core/instance.ts';
import { daemonStartFor } from '../src/lib/server/daemon/user-service.ts';
import { machineDataDirectory } from '../src/lib/server/store/index.ts';
import { emptyRepo, tempDirectory } from '../tests/support/fixture-repos.ts';
import { listingsAround } from '../tests/support/directory-listing.ts';
import { isGitRepositoryVariable, SELECTION_VARIABLES } from './test-environment.ts';

const run = promisify(execFile);

/**
 * Loads a test config in a process of its own, with the environment git gives
 * the commands a rebase in a linked worktree runs, pointed at `outer`, then
 * makes and configures a repository in `inner` with plain git, as a test
 * helper does, and says which of git's variables were left.
 */
async function gitUnderConfig(
	config: string,
	outer: string,
	inner: string
): Promise<readonly string[]> {
	const execPath = (await run('git', ['--exec-path'])).stdout.trim();
	const script = `
		import { execFileSync } from 'node:child_process';
		await import(${JSON.stringify(pathToFileURL(config).href)});
		execFileSync('git', ['init', '--quiet', ${JSON.stringify(inner)}]);
		execFileSync('git', ['-C', ${JSON.stringify(inner)}, 'config', 'core.bare', 'true']);
		console.log(JSON.stringify(Object.keys(process.env).filter((name) => name.startsWith('GIT_'))));
	`;
	const { stdout } = await run(process.execPath, ['--input-type=module', '-e', script], {
		cwd: process.cwd(),
		env: {
			...process.env,
			VITEST: 'true',
			GIT_DIR: join(outer, '.git'),
			GIT_WORK_TREE: outer,
			GIT_INDEX_FILE: join(outer, '.git', 'index'),
			GIT_PREFIX: '',
			GIT_EXEC_PATH: execPath,
			GIT_CONFIG_PARAMETERS: "'core.bare'='true'",
			GIT_CONFIG_COUNT: '1',
			GIT_CONFIG_KEY_0: 'user.name',
			GIT_CONFIG_VALUE_0: 'Somebody'
		}
	});
	const left: unknown = JSON.parse(stdout);
	return Array.isArray(left) ? left.map(String) : [];
}

describe('the tests’ environment', () => {
	it('turns starting a daemon as a systemd service off', () => {
		expect(process.env[NO_SERVICE_VARIABLE]).toBe('1');
	});

	it('starts every instance, the default one among them, and any other data folder in the background', async () => {
		const machine = machineDataDirectory();
		if (!machine.ok) throw new Error('no default data folder');
		expect((await daemonStartFor(machine.value, DEFAULT_INSTANCE)).way).toBe('background');
		const named = parseInstance('some-copy');
		if (!named.ok) throw new Error('no instance');
		expect((await daemonStartFor(machine.value, named.value)).way).toBe('background');
		expect((await daemonStartFor(await tempDirectory(), undefined)).way).toBe('background');
	});

	it('leaves none of diff delver’s variables that choose a daemon or data folder to a test', () => {
		expect(SELECTION_VARIABLES).toEqual([
			'DIFF_DELVER_INSTANCE',
			'DIFF_DELVER_DATA_DIRECTORY',
			'DIFF_DELVER_READY_FILE',
			'DIFF_DELVER_SERVICE_UNIT'
		]);
		expect(SELECTION_VARIABLES.filter((name) => name in process.env)).toEqual([]);
	});

	it.each(['vite.config.ts', 'playwright.config.ts'])(
		'removes them under %s when the developer’s shell has them set',
		async (config) => {
			const script = `
				await import(${JSON.stringify(pathToFileURL(join(process.cwd(), config)).href)});
				const names = ${JSON.stringify(SELECTION_VARIABLES)};
				console.log(JSON.stringify(names.filter((name) => name in process.env)));
			`;
			const set = Object.fromEntries(SELECTION_VARIABLES.map((name) => [name, 'from-the-shell']));
			const { stdout } = await run(process.execPath, ['--input-type=module', '-e', script], {
				cwd: process.cwd(),
				env: { ...process.env, VITEST: 'true', ...set }
			});
			expect(JSON.parse(stdout)).toEqual([]);
		}
	);

	it('leaves none of git’s variables that point it at a repository to a test', () => {
		expect(Object.keys(process.env).filter(isGitRepositoryVariable)).toEqual([]);
	});

	it.each(['vite.config.ts', 'playwright.config.ts'])(
		'keeps git run under %s, from a rebase or a hook, out of the repository it was run in',
		async (config) => {
			const outer = await emptyRepo();
			await outer.write('a.txt', 'a\n');
			await outer.commit('A commit');
			const inner = join(await tempDirectory(), 'inner');
			const { before, after, result } = await listingsAround([outer.dir], () =>
				gitUnderConfig(join(process.cwd(), config), outer.dir, inner)
			);
			expect(after).toEqual(before);
			expect(result.filter(isGitRepositoryVariable)).toEqual([]);
			expect(await run('git', ['-C', inner, 'config', 'core.bare'])).toMatchObject({
				stdout: 'true\n'
			});
		}
	);
});
