/**
 * Which copy of diff delver last ran a named instance's daemon (DESIGN 3.3),
 * in `copy.json` in the instance's data folder: the folder of the checkout or
 * worktree whose build it was (`copyFolderOf`), so `diff-delver instances`
 * can say which copy made each instance and whether that copy is still there.
 * The daemon writes it when it starts, under its lock, whole, to a file beside
 * it first, as `tailscale.json` is written.
 */
import { randomBytes } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { parseAbsolutePath, type AbsolutePath } from '#lib/core/absolute-path.tiny.ts';

export const COPY_RECORD_FILE = 'copy.json';

const RecordSchema = z.object({
	folder: z.string().transform((value, context) => {
		const path = parseAbsolutePath(value);
		if (path.ok) return path.value;
		context.addIssue({ code: 'custom', message: 'not an absolute path' });
		return z.NEVER;
	})
});

/** The copy's folder the data folder records, or undefined when it records none it can be read. */
export async function readCopyRecord(
	dataDirectory: AbsolutePath
): Promise<AbsolutePath | undefined> {
	try {
		const parsed = RecordSchema.safeParse(
			JSON.parse(await readFile(join(dataDirectory, COPY_RECORD_FILE), 'utf8'))
		);
		return parsed.success ? parsed.data.folder : undefined;
	} catch {
		return undefined;
	}
}

/** Records the copy's folder, whole. */
export async function writeCopyRecord(
	dataDirectory: AbsolutePath,
	folder: AbsolutePath
): Promise<void> {
	const file = join(dataDirectory, COPY_RECORD_FILE);
	const pending = `${file}.${randomBytes(6).toString('hex')}`;
	try {
		await writeFile(pending, `${JSON.stringify({ folder })}\n`, { mode: 0o600, flag: 'wx' });
		await rename(pending, file);
	} finally {
		await rm(pending, { force: true });
	}
}
