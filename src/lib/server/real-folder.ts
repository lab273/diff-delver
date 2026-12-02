/**
 * A folder with its symbolic links resolved, so two names for one folder
 * compare as the same (`isInFolder` in `#lib/core/daemon/agent-activity.ts`).
 * A folder that cannot be resolved, such as one no longer there, is kept as it
 * was given.
 */
import { realpath } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { parseAbsolutePath, type AbsolutePath } from '#lib/core/absolute-path.tiny.ts';

export async function realFolder(folder: AbsolutePath): Promise<AbsolutePath> {
	try {
		const real = parseAbsolutePath(await realpath(folder));
		return real.ok ? real.value : folder;
	} catch {
		return folder;
	}
}

/**
 * A path with the symbolic links of as much of it as exists resolved: its
 * deepest folder that exists, resolved, then the rest as given. So a folder not
 * made yet, under a link, compares as the same as the one it will be.
 */
export async function realPathSoFar(path: AbsolutePath): Promise<AbsolutePath> {
	const rest: string[] = [];
	let folder: string = path;
	for (;;) {
		try {
			const real = parseAbsolutePath(join(await realpath(folder), ...rest));
			return real.ok ? real.value : path;
		} catch {
			const parent = dirname(folder);
			if (parent === folder) return path;
			rest.unshift(basename(folder));
			folder = parent;
		}
	}
}
