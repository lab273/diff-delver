/**
 * The files a command names for a daemon it starts as a systemd user service
 * to say how starting went (DESIGN 3.3), in the data folder:
 * `daemon-ready.<random>.json`, written whole through `<that>.pending`. The
 * command removes its own once read; one a command left behind, as when it
 * was killed while it waited, is removed by the next daemon to start, once it
 * is older than any command waits for one.
 */
import { randomBytes } from 'node:crypto';
import { readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';

/** How long a new daemon has to say it is listening, and so the longest a command waits on a ready file. */
export const START_WITHIN_MS = 30_000;

const PREFIX = 'daemon-ready.';

/** A new ready file's path in the data folder. */
export function newReadyFile(dataDirectory: string): string {
	return join(dataDirectory, `${PREFIX}${randomBytes(8).toString('hex')}.json`);
}

/** Removes the ready files, and their halves, older than `START_WITHIN_MS`, by the file system's clock. */
export async function removeStaleReadyFiles(dataDirectory: string): Promise<void> {
	const names = await readdir(dataDirectory).catch(() => []);
	const before = Date.now() - START_WITHIN_MS;
	await Promise.all(
		names
			.filter((name) => name.startsWith(PREFIX))
			.map(async (name) => {
				const path = join(dataDirectory, name);
				const found = await stat(path).catch(() => undefined);
				if (found?.isFile() === true && found.mtimeMs < before) await rm(path, { force: true });
			})
	);
}
