/**
 * A hash of what diff delver's code is made of, the same for the same code in
 * any folder and at any time. The command's version ends with it
 * (`vite.cli.config.ts`), and the app's SvelteKit version is it
 * (`vite.config.ts`), so two builds of the same code are the same, byte for byte.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * What the hash is made of, besides `src` without its tests; and what the
 * command's "+ changes" looks at. The skill is among them because the command
 * bundles it, for `diff-delver setup`.
 */
export const CODE_FILES = [
	'package.json',
	'pnpm-lock.yaml',
	'vite.config.ts',
	'vite.cli.config.ts',
	'scripts/code-hash.ts',
	'scripts/worktree-folder.ts',
	'plugins/claude-code/skills/diff-delver/SKILL.md'
];

export function isCodeInput(path: string): boolean {
	return !path.endsWith('.test.ts');
}

function filesUnder(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		return statSync(path).isDirectory() ? filesUnder(path) : [path];
	});
}

/** The first twelve hex digits of the hash of the code under `root`. */
export function codeHash(root: string): string {
	const hash = createHash('sha256');
	const inputs = [
		...filesUnder(join(root, 'src')).filter(isCodeInput),
		...CODE_FILES.map((name) => join(root, name))
	].toSorted();
	for (const path of inputs) {
		hash.update(relative(root, path)).update('\0').update(readFileSync(path)).update('\0');
	}
	return hash.digest('hex').slice(0, 12);
}
