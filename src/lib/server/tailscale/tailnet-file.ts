/**
 * What the data folder remembers of the tailnet (DESIGN 9.2), in
 * `tailscale.json`: whether the person turned serving there on, until they turn
 * it off, and, while a daemon serves it, the process id of its `tailscale
 * serve` and the port of the listener that `serve` passes requests to, so the
 * next daemon can take over a `serve` that a killed one left behind.
 *
 * It is a file of its own rather than a row of the database's settings, which
 * hold how the person likes diffs shown: those are read and written by the
 * pages, a page on the tailnet among them, through `api/settings`, and this is
 * the machine's to decide, from the command alone. It is written whole, to a
 * file beside it first, so a daemon killed while writing it leaves the one
 * before. Only the daemon of the data folder writes it, under its lock.
 */
import { randomBytes } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import { parsePortNumber, type PortNumber } from '#lib/core/port-number.tiny.ts';
import { parseProcessId, type ProcessId } from '#lib/core/process-id.tiny.ts';
import type { Result } from '#lib/core/result.ts';

export const TAILNET_FILE = 'tailscale.json';

/** The `serve` a daemon runs, as the data folder records it. */
export interface RecordedServe {
	readonly pid: ProcessId;
	readonly listener: PortNumber;
}

export interface TailnetRecord {
	/** Whether serving on the tailnet is on. */
	readonly on: boolean;
	readonly serve?: RecordedServe | undefined;
}

function parsed<T>(parse: (value: number) => Result<T, unknown>): z.ZodType<T> {
	return z.number().transform((value, context) => {
		const result = parse(value);
		if (result.ok) return result.value;
		context.addIssue({ code: 'custom', message: 'not valid here' });
		return z.NEVER;
	});
}

const RecordSchema = z.object({
	on: z.boolean(),
	serve: z.object({ pid: parsed(parseProcessId), listener: parsed(parsePortNumber) }).optional()
});

/**
 * What the data folder remembers; off when there is no file. One that cannot be
 * read is taken as off, with why, so the person is never served on the tailnet
 * by a file they did not mean.
 */
export async function readTailnetRecord(
	dataDirectory: AbsolutePath
): Promise<{ readonly record: TailnetRecord; readonly unreadable?: string }> {
	let text: string;
	try {
		text = await readFile(join(dataDirectory, TAILNET_FILE), 'utf8');
	} catch (error) {
		const code = error instanceof Error && 'code' in error ? error.code : undefined;
		return code === 'ENOENT'
			? { record: { on: false } }
			: {
					record: { on: false },
					unreadable: error instanceof Error ? error.message : String(error)
				};
	}
	try {
		const record = RecordSchema.safeParse(JSON.parse(text));
		if (record.success) return { record: record.data };
	} catch {
		// Not JSON: said below.
	}
	return { record: { on: false }, unreadable: `${TAILNET_FILE} is not as diff delver writes it` };
}

/** Writes what the data folder remembers, whole. */
export async function writeTailnetRecord(
	dataDirectory: AbsolutePath,
	record: TailnetRecord
): Promise<void> {
	const file = join(dataDirectory, TAILNET_FILE);
	const pending = `${file}.${randomBytes(6).toString('hex')}`;
	const body = {
		on: record.on,
		...(record.serve === undefined
			? {}
			: { serve: { pid: record.serve.pid, listener: record.serve.listener } })
	};
	try {
		await writeFile(pending, `${JSON.stringify(body)}\n`, { mode: 0o600, flag: 'wx' });
		await rename(pending, file);
	} finally {
		await rm(pending, { force: true });
	}
}
