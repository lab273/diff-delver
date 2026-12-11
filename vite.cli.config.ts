/**
 * The build of the `diff-delver` command (`build/cli/diff-delver.js`), and of
 * its daemon's highlighting worker (`build/cli/highlight-worker.js`) and code
 * worker (`build/cli/code-worker.js`) beside it, with the code worker's
 * WebAssembly, the tree-sitter runtime's and every grammar's, beside them
 * (`scripts/code-grammars.ts`), made
 * after the app's (`vite build`, which empties `build/` first). Everything the
 * command runs is bundled, so it needs no TypeScript at run time: Node does not
 * strip types from files under node_modules, which is where `npx` or `pnpm
 * dlx` put it. The app it serves stays in `build/handler.js`, loaded when a
 * daemon starts, and is left out of this bundle (`#build/handler.js`).
 *
 * The version it reports is a release and a hash of everything the build is
 * made from, so two builds of the same code have the same version and a command
 * can tell whether a running daemon is its own. The release workflow gives the
 * release in `DIFF_DELVER_RELEASE_VERSION` (docs/DEVELOPING.md, "Releasing"), which is how
 * it is stamped in without anything being committed; any other build, such as a
 * clone's, reports the package version marked `-dev`, which is no release.
 *
 * It also records the commit it was built from, when it was made and whether
 * the working tree had changes not committed to what the hash is made of, for the header of every page
 * (`core/build-identity.ts`); nothing, when git or the repository is not there,
 * as for a build of a downloaded copy.
 *
 * A build that is no release, made in a linked git worktree or jj workspace of diff delver,
 * records the worktree folder's name, which it makes into the instance it
 * defaults to (DESIGN 3.3), so trying a change never touches the person's own
 * diff delver; the main checkout's build and every release record none.
 *
 * Shiki's GLSL grammar is left out of it (`scripts/left-out-grammars.ts`).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig } from 'vite';
import { parseReleaseVersion } from './src/lib/core/release-version.tiny.ts';
import {
	CODE_FILES,
	CODE_FOLDERS,
	codeHash,
	isCodeInput,
	pathsInStatus
} from './scripts/code-hash.ts';
import { worktreeOf } from './scripts/worktree-folder.ts';
import { bundledPackages } from './scripts/bundled-packages.ts';
import { leftOutGrammars } from './scripts/left-out-grammars.ts';
import { codeGrammars, copiedPackageFiles } from './scripts/code-grammars.ts';

const root = import.meta.dirname;

const packageJson: unknown = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const packageVersion =
	typeof packageJson === 'object' &&
	packageJson !== null &&
	'version' in packageJson &&
	typeof packageJson.version === 'string'
		? packageJson.version
		: '0.0.0';

function releaseVersion(): string {
	const given = process.env['DIFF_DELVER_RELEASE_VERSION'];
	if (given === undefined || given === '') return `${packageVersion}-dev`;
	const parsed = parseReleaseVersion(given);
	if (!parsed.ok) {
		throw new Error(
			`DIFF_DELVER_RELEASE_VERSION is "${given}", which is not a release version. Give three whole numbers, such as 0.2.0, or leave it unset for a build that is no release.`
		);
	}
	return parsed.value;
}

/** What git says in this folder, or undefined when it says nothing or is not there. */
function git(...args: string[]): string | undefined {
	try {
		// Never taking git's index lock, so a build beside a person's own git changes nothing.
		return execFileSync('git', ['--no-optional-locks', '-C', root, ...args], {
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'ignore']
		});
	} catch {
		return undefined;
	}
}

/** The commit this is built from, when this folder is the top of a git repository. */
function buildCommit(): { commit: string; committedAt: number | null; changes: boolean } | null {
	const top = git('rev-parse', '--show-toplevel')?.trim();
	if (top === undefined || realpathSync(top) !== realpathSync(root)) return null;
	const commit = git('rev-parse', '--verify', 'HEAD')?.trim();
	if (commit === undefined || commit === '') return null;
	const committedAt = Date.parse(git('log', '-1', '--format=%cI', 'HEAD')?.trim() ?? '');
	// Changes only to what the version's hash is made of: an edited README or a stray file outside
	// it is not one. The hash reads ignored files under its folders too, so they count here as well.
	const status = git(
		'status',
		'--porcelain',
		'-z',
		'--untracked-files=all',
		'--ignored',
		'--',
		...CODE_FOLDERS,
		...CODE_FILES
	);
	const changed = pathsInStatus(status ?? '').filter(isCodeInput);
	return {
		commit,
		committedAt: Number.isNaN(committedAt) ? null : committedAt,
		changes: changed.length > 0
	};
}

/**
 * The worktree folder's name, for a build that is no release made in a linked
 * git worktree or jj workspace; else null. When neither git nor jj can say,
 * the build says so, and uses the default instance.
 */
function worktreeFolder(): string | null {
	const release = process.env['DIFF_DELVER_RELEASE_VERSION'];
	if (release !== undefined && release !== '') return null;
	const found = worktreeOf(root);
	switch (found.kind) {
		case 'linked':
			return found.folder;
		case 'main':
			return null;
		case 'unknown':
			console.warn(
				`Could not tell whether this is a worktree of diff delver (${found.why}), so this build uses the default instance.`
			);
			return null;
	}
}

export default defineConfig({
	plugins: [
		leftOutGrammars(root),
		codeGrammars(root),
		bundledPackages(root, () => copiedPackageFiles(root))
	],
	define: {
		__DIFF_DELVER_VERSION__: JSON.stringify(`${releaseVersion()}+${codeHash(root)}`),
		__DIFF_DELVER_COMMIT__: JSON.stringify(buildCommit()),
		__DIFF_DELVER_WORKTREE__: JSON.stringify(worktreeFolder())
	},
	build: {
		ssr: true,
		outDir: 'build/cli',
		emptyOutDir: true,
		target: 'node26',
		minify: false,
		sourcemap: true,
		rolldownOptions: {
			// The command, and the daemon's two workers, each a thread of its own: the
			// highlighting worker, which alone holds Shiki and its grammars
			// (`highlight-worker.ts`), and the code worker, which alone holds tree-sitter
			// (`code-worker.ts`). The daemon finds them beside itself (`HIGHLIGHT_WORKER`,
			// `CODE_WORKER`), so what they share goes in chunks beside them too, never in
			// a folder of their own.
			input: {
				'diff-delver': 'src/lib/server/cli/run.ts',
				'highlight-worker': 'src/lib/server/highlight/highlight-worker.ts',
				'code-worker': 'src/lib/server/code/code-worker.ts'
			},
			external: ['#build/handler.js'],
			// The tree-sitter runtime's Emscripten code calls `eval` directly, to run the
			// JavaScript a grammar's WebAssembly may carry; Rolldown warns of it, since
			// it stops renaming in that module. The build is not minified, so it changes
			// nothing here; that one warning, from that one package, is left unsaid.
			onLog(level, log, handler) {
				if (log.code === 'EVAL' && /[/\\]web-tree-sitter[/\\]/.test(log.id ?? '')) return;
				handler(level, log);
			},
			output: { entryFileNames: '[name].js', chunkFileNames: 'shared-[hash].js', format: 'es' }
		}
	},
	ssr: { noExternal: true, target: 'node' }
});
