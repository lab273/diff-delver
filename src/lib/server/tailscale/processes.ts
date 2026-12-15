/**
 * What diff delver reads of the machine's processes, for serving on the tailnet
 * (DESIGN 9.2). macOS uses ps (macos.ts). Linux reads `/proc`:
 *
 * - the account `tailscaled` runs as: the owner of `/proc/<pid>` for each
 *   process whose `comm` is `tailscaled`, which is how the system itself says
 *   who runs it, with no question to Tailscale that might be refused; and the
 *   socket Tailscale's command talks to is owned by root even when tailscaled
 *   is not, so it would say nothing;
 * - a process's arguments, `/proc/<pid>/cmdline`, to tell whether a `serve` an
 *   earlier daemon recorded is still that `serve`, and whether it has ended;
 * - when a process started, so a lockfile's process id given since to another
 *   program is not taken for a daemon that is slow to answer.
 */
import { macProcess, macTailscaleAccount } from './macos.ts';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { parseAccountId, type AccountId } from '#lib/core/account-id.tiny.ts';
import type { ProcessId } from '#lib/core/process-id.tiny.ts';
import { processStartOf } from '#lib/core/daemon/process-start.ts';
import { parseTimestamp, type Timestamp } from '#lib/core/timestamp.tiny.ts';
import { tailscaledAccountOf, type NamedProcess } from '#lib/core/tailscale/tailscale.ts';

const PROC = '/proc';

/** The account `tailscaled` runs as, or undefined when no one process says, or two say otherwise. */
export async function findTailscaledAccount(): Promise<AccountId | undefined> {
	if (process.platform === 'darwin') return macTailscaleAccount();
	const entries: readonly string[] = await readdir(PROC).catch(() => []);
	const processes = await Promise.all(
		entries
			.filter((entry) => /^[0-9]+$/.test(entry))
			.map(async (entry): Promise<NamedProcess | undefined> => {
				try {
					const name = (await readFile(join(PROC, entry, 'comm'), 'utf8')).trim();
					if (name !== 'tailscaled') return undefined;
					const owner = parseAccountId((await stat(join(PROC, entry))).uid);
					return owner.ok ? { name, owner: owner.value } : undefined;
				} catch {
					// Gone since it was listed, or not ours to read.
					return undefined;
				}
			})
	);
	return tailscaledAccountOf(processes.filter((p) => p !== undefined));
}

/** A process's arguments, or undefined when it is gone or cannot be read. */
export async function processArguments(pid: ProcessId): Promise<readonly string[] | undefined> {
	try {
		const text = await readFile(join(PROC, String(pid), 'cmdline'), 'utf8');
		return text.split('\0').filter((arg, i, all) => arg !== '' || i < all.length - 1);
	} catch {
		return undefined;
	}
}

/** When a process started, or undefined when it is gone or the system does not say. */
export async function processStartedAt(pid: ProcessId): Promise<Timestamp | undefined> {
	try {
		if (process.platform === 'darwin') {
			const start = await macProcess(pid, 'lstart');
			if (start === undefined) return undefined;
			// ps prints no offset. Read it in the same zone we gave ps, even across DST.
			const parsed = parseTimestamp(Date.parse(start.trim() + ' UTC'));
			return parsed.ok ? parsed.value : undefined;
		}
		const [stat, system] = await Promise.all([
			readFile(join(PROC, String(pid), 'stat'), 'utf8'),
			readFile(join(PROC, 'stat'), 'utf8')
		]);
		return processStartOf(stat, system);
	} catch {
		return undefined;
	}
}

/** Whether a process is gone: one the system no longer has, or one that has ended and waits to be collected. */
export async function processGone(pid: ProcessId): Promise<boolean> {
	try {
		if (process.platform === 'darwin') {
			const state = await macProcess(pid, 'state');
			if (state !== undefined) return state.trim().startsWith('Z');
			try {
				process.kill(pid, 0);
				return false;
			} catch (error) {
				return error instanceof Error && 'code' in error && error.code === 'ESRCH';
			}
		}
		const status = await readFile(join(PROC, String(pid), 'stat'), 'utf8');
		// The state follows the name in brackets; Z is a process that has ended.
		return /\)\s+Z\s/.test(status);
	} catch {
		return true;
	}
}

/**
 * Sends `signal` to a process: `sent`; `gone`, when the system has no such
 * process (ESRCH) and only then; or `refused`, as for another account's
 * process (EPERM), which is not gone.
 */
export function signalProcess(pid: ProcessId, signal: NodeJS.Signals): 'sent' | 'gone' | 'refused' {
	try {
		process.kill(pid, signal);
		return 'sent';
	} catch (error) {
		return error instanceof Error && 'code' in error && error.code === 'ESRCH' ? 'gone' : 'refused';
	}
}

/**
 * Whether `signal` has fired: read through a call, since it can fire during
 * any wait, which a property read the compiler has narrowed would not show.
 */
export function cutShort(signal: AbortSignal): boolean {
	return signal.aborted;
}
