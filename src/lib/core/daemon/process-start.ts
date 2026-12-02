/**
 * When a process started, from what Linux says of it in `/proc`, so that a
 * lockfile whose process id has since been given to another program is known
 * for one left behind: the daemon writes its lockfile once it listens, after
 * its process started, so a process that started well after the lockfile was
 * written is not the daemon that wrote it.
 */
import { parseTimestamp, type Timestamp } from '../timestamp.tiny.ts';

/**
 * The clock ticks a second in which `/proc` counts a process's start: Linux
 * gives every program the same, 100, whatever the kernel counts in itself.
 */
const TICKS_PER_SECOND = 100;

/**
 * How much later than the lockfile a process may seem to have started and
 * still be the one that wrote it: the machine's boot time is known only to
 * the second.
 */
const START_SLACK_MS = 2_000;

/**
 * When the process whose `/proc/<pid>/stat` is `stat` started, given the
 * system's `/proc/stat`; undefined when either cannot be read as Linux writes
 * them.
 */
export function processStartOf(stat: string, systemStat: string): Timestamp | undefined {
	const boot = /^btime (\d+)$/m.exec(systemStat)?.[1];
	// The name, in brackets, may hold spaces and brackets of its own; the fields
	// after the last one are numbered from 3, the state, so the start, field 22,
	// is the twentieth.
	const fields = stat
		.slice(stat.lastIndexOf(')') + 1)
		.trim()
		.split(/\s+/);
	const ticks = fields[19];
	if (boot === undefined || ticks === undefined || !/^\d+$/.test(ticks)) return undefined;
	const started = parseTimestamp(
		Number(boot) * 1000 + Math.round((Number(ticks) * 1000) / TICKS_PER_SECOND)
	);
	return started.ok ? started.value : undefined;
}

/** Whether a process that started at `processStart` started too late to have written a lockfile at `lockWritten`. */
export function startedAfterLock(processStart: Timestamp, lockWritten: Timestamp): boolean {
	return processStart > lockWritten + START_SLACK_MS;
}
