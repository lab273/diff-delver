/**
 * `pnpm push:check [<revision>...]`: before a push, lists the commits not yet on
 * `origin/main` whose author or committer is not on the allow-list
 * (`scripts/commit-identity.ts`), by short id and subject, never by address.
 * Given revisions, such as `origin/main..HEAD`, checks those instead.
 *
 * Exits 0 when there are none, 1 when there are some, and 2 when it could not
 * check, as when there is no `origin/main` and no revisions were given.
 */
import { checkCommitIdentities, describeFlagged, HOW_TO_FIX } from './commit-identity.ts';

function main(): number {
	const check = checkCommitIdentities(process.cwd(), process.argv.slice(2));
	switch (check.kind) {
		case 'no-upstream':
			console.error(
				'There is no origin/main here to compare with. Fetch it, or name the commits to ' +
					'check, such as pnpm push:check <first>^..<last>.'
			);
			return 2;
		case 'failed':
			console.error(`Could not check the commits: ${check.why}`);
			return 2;
		case 'checked': {
			if (check.flagged.length === 0) {
				console.log('Every commit to push is by an identity on the allow-list.');
				return 0;
			}
			const count = check.flagged.length;
			console.error(
				`${String(count)} ${count === 1 ? 'commit has' : 'commits have'} an author or committer ` +
					'not on the allow-list (scripts/issue-tracker-identity.ts):'
			);
			for (const commit of check.flagged) console.error(`  ${describeFlagged(commit)}`);
			console.error(HOW_TO_FIX);
			return 1;
		}
		default: {
			const unknown: never = check;
			return unknown;
		}
	}
}

process.exitCode = main();
