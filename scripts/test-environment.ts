/**
 * The environment every test runs in, set by the Vitest and Playwright configs
 * (`prepareTestEnvironment`) in the process that starts the workers, so the
 * workers and everything a test runs inherit it:
 *
 * - No command a test runs ever starts a daemon as a systemd user service on
 *   the developer's machine (DESIGN 3.3, `NO_SERVICE_VARIABLE`).
 * - No git a test runs is pointed at another repository by the environment.
 *   git exports `GIT_DIR` (in a linked worktree), `GIT_PREFIX`,
 *   `GIT_CONFIG_PARAMETERS`, `GIT_EXEC_PATH` and more to the commands a rebase's
 *   `--exec` or a hook runs, and with them a `git init` or `git config` meant
 *   for a test's temporary repository wrote into the real one. So they are
 *   removed: git's own list of the variables that choose a repository, its
 *   object store, index and config (`git rev-parse --local-env-vars`, asked so
 *   a newer git's additions are removed too), every `GIT_CONFIG…` variable,
 *   which besides that list's carry a `-c` or a config file, and the few
 *   others that change where git looks or what it records. The identity, ssh
 *   and editor variables stay, and so do `GIT_CONFIG_GLOBAL`,
 *   `GIT_CONFIG_SYSTEM` and `GIT_CONFIG_NOSYSTEM`: a rebase or a hook never
 *   sets them, and a developer who sets them keeps git away from their own
 *   settings. git is asked for its list only when a `GIT_` variable is there.
 *
 * `scripts/test-environment.test.ts` checks it holds.
 */
import { execFileSync } from 'node:child_process';
import { NO_SERVICE_VARIABLE } from '../src/lib/core/daemon/user-service.ts';

export const TEST_ENVIRONMENT: Readonly<Record<string, string>> = { [NO_SERVICE_VARIABLE]: '1' };

/** Variables that keep git away from the machine's settings, kept although they start `GIT_CONFIG`. */
const KEPT: readonly string[] = ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_SYSTEM', 'GIT_CONFIG_NOSYSTEM'];

/** Variables git does not list as local that still change where it looks or what it records. */
const ALSO_REMOVED: readonly string[] = [
	'GIT_NAMESPACE',
	'GIT_CEILING_DIRECTORIES',
	'GIT_DISCOVERY_ACROSS_FILESYSTEM',
	'GIT_REFLOG_ACTION',
	'GIT_EXEC_PATH',
	'GIT_QUARANTINE_PATH'
];

let gitLocalVariables: readonly string[] | undefined;

/** What `git rev-parse --local-env-vars` lists, asked once, with nothing of git's in its own environment. */
function localVariables(): readonly string[] {
	gitLocalVariables ??= execFileSync('git', ['rev-parse', '--local-env-vars'], {
		encoding: 'utf8',
		env: { PATH: process.env['PATH'] ?? '' }
	})
		.split('\n')
		.filter((name) => name !== '');
	return gitLocalVariables;
}

/** Whether a variable is one a test's git must not inherit. */
export function isGitRepositoryVariable(name: string): boolean {
	if (!name.startsWith('GIT_') || KEPT.includes(name)) return false;
	return (
		name.startsWith('GIT_CONFIG') || ALSO_REMOVED.includes(name) || localVariables().includes(name)
	);
}

/** Removes from `env` every variable that could point a test's git at another repository. */
function removeGitRepositoryVariables(env: NodeJS.ProcessEnv): void {
	for (const name of Object.keys(env)) {
		if (isGitRepositoryVariable(name)) Reflect.deleteProperty(env, name);
	}
}

/** Makes `env`, the process's own by default, the environment every test runs in. */
export function prepareTestEnvironment(env: NodeJS.ProcessEnv = process.env): void {
	removeGitRepositoryVariables(env);
	Object.assign(env, TEST_ENVIRONMENT);
}
