/**
 * A hash of what diff delver's code is made of, the same for the same code in
 * any folder and at any time. The command's version ends with it
 * (`vite.cli.config.ts`), and the app's SvelteKit version is it
 * (`vite.config.ts`), so two builds of the same commit are the same, byte for byte.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

/** The folders the hash is made of, without their tests. */
export const CODE_FOLDERS = ['src', 'static'];

/**
 * The files the hash is made of, besides those folders; with them, what the
 * command's "+ changes" looks at. The skill is among them because the command
 * bundles it, for `diff-delver setup`.
 */
export const CODE_FILES = [
	'package.json',
	'pnpm-lock.yaml',
	'tsconfig.json',
	'vite.config.ts',
	'vite.cli.config.ts',
	'scripts/code-hash.ts',
	'scripts/worktree-folder.ts',
	'scripts/bundled-packages.ts',
	'scripts/code-grammars.ts',
	'plugins/claude-code/skills/diff-delver/SKILL.md'
];

export function isCodeInput(path: string): boolean {
	return !path.endsWith('.test.ts');
}

/**
 * The paths `git status --porcelain -z` names, read exactly: each record is
 * two status letters (`!!` for an ignored file), a space and the path as it
 * is, unquoted, and a rename or copy is followed by a record of the path it
 * came from.
 */
export function pathsInStatus(status: string): string[] {
	const records = status.split('\0');
	const paths: string[] = [];
	for (let i = 0; i < records.length; i += 1) {
		const record = records[i] ?? '';
		if (record.length < 4) continue;
		paths.push(record.slice(3));
		const letters = record.slice(0, 2);
		if (letters.includes('R') || letters.includes('C')) {
			i += 1;
			const from = records[i];
			if (from !== undefined && from !== '') paths.push(from);
		}
	}
	return paths;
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
		...CODE_FOLDERS.flatMap((folder) => filesUnder(join(root, folder))).filter(isCodeInput),
		...CODE_FILES.map((name) => join(root, name))
	].toSorted();
	for (const path of inputs) {
		hash.update(relative(root, path)).update('\0').update(readFileSync(path)).update('\0');
	}
	return hash.digest('hex').slice(0, 12);
}
