/**
 * Whether a folder is a linked worktree of a repository, for the build of the
 * command (`vite.cli.config.ts`), whose instance it then defaults to (DESIGN
 * 3.3): a linked git worktree, whose git folder is not the repository's own,
 * or a jj workspace other than the repository's first, whose `.jj/repo` is a
 * file naming the first's rather than the repository itself. Either is told
 * only of a folder at the top of its worktree, so a folder inside another
 * repository is none.
 */
import { execFileSync } from 'node:child_process';
import { realpathSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';

export type WorktreeFinding =
	/** A linked worktree, named by its folder. */
	| { readonly kind: 'linked'; readonly folder: string }
	/** The repository's own checkout. */
	| { readonly kind: 'main' }
	/** Neither git nor jj could say, with why, for the build's log. */
	| { readonly kind: 'unknown'; readonly why: string };

/** What git says in `root`, or undefined when it says nothing or is not there. */
function git(root: string, ...args: string[]): string | undefined {
	try {
		// Never taking git's index lock, so a build beside a person's own git changes nothing.
		return execFileSync('git', ['--no-optional-locks', '-C', root, ...args], {
			encoding: 'utf8',
			stdio: ['ignore', 'pipe', 'ignore']
		}).trim();
	} catch {
		return undefined;
	}
}

function kindOf(path: string): 'file' | 'folder' | undefined {
	const found = statSync(path, { throwIfNoEntry: false });
	return found === undefined ? undefined : found.isDirectory() ? 'folder' : 'file';
}

export function worktreeOf(root: string): WorktreeFinding {
	const jj = kindOf(join(root, '.jj', 'repo'));
	if (jj === 'file') return { kind: 'linked', folder: basename(root) };
	const top = git(root, 'rev-parse', '--show-toplevel');
	if (top === undefined || top === '' || realpathSync(top) !== realpathSync(root)) {
		return jj === 'folder'
			? { kind: 'main' }
			: {
					kind: 'unknown',
					why: `${root} is not the top of a git repository or a jj workspace`
				};
	}
	const own = git(root, 'rev-parse', '--path-format=absolute', '--git-dir');
	const common = git(root, 'rev-parse', '--path-format=absolute', '--git-common-dir');
	if (own === undefined || common === undefined || own === '' || common === '') {
		return { kind: 'unknown', why: `git could not say where ${root}'s repository is` };
	}
	return realpathSync(own) === realpathSync(common)
		? { kind: 'main' }
		: { kind: 'linked', folder: basename(root) };
}
