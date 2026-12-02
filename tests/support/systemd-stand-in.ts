/**
 * A stand-in for systemd's `systemd-run` and `systemctl`, so the launcher's
 * start of a daemon as a user service (DESIGN 3.3) is tested without ever
 * starting a unit on the machine: commands of a folder of the test's own,
 * given to the launcher as `SystemdCommands`, that start the service as a
 * detached process and answer for it (`systemd-stand-in-program.ts`).
 */
import { chmod, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { SystemdCommands } from '../../src/lib/server/daemon/user-service.ts';
import { tempDirectory } from './fixture-repos.ts';

const PROGRAM = join(import.meta.dirname, 'systemd-stand-in-program.ts');

export interface SystemdStandIn {
	readonly commands: SystemdCommands;
	/** How the stand-in answers from now on (`systemd-stand-in-program.ts`). */
	readonly set: (settings: StandInSettings) => Promise<void>;
	/** The process a unit of that name runs, as recorded when it was started. */
	readonly pidOf: (unit: string) => Promise<number | undefined>;
	/** The arguments of every call, in order, with which of the two was called. */
	readonly calls: () => Promise<readonly { readonly which: string; readonly args: string[] }[]>;
}

export interface StandInSettings {
	/** Answer `not-found` for a unit's `LoadState` even while it runs. */
	readonly hideLoaded?: boolean;
	/** Fail every `show` of a unit's `ActiveState`. */
	readonly failActiveState?: boolean;
	/** Refuse every `--scope`. */
	readonly refuseScope?: boolean;
	/** The systemd version played; 255 by default. */
	readonly version?: number;
}

export async function systemdStandIn(): Promise<SystemdStandIn> {
	const folder = await tempDirectory();
	const quote = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`;
	const script = async (name: string, which: string): Promise<string> => {
		const path = join(folder, name);
		await writeFile(
			path,
			`#!/bin/sh\nexec ${quote(process.execPath)} ${quote(PROGRAM)} ${quote(folder)} ${which} "$@"\n`
		);
		await chmod(path, 0o755);
		return path;
	};
	const commands = {
		run: await script('systemd-run', 'run'),
		ctl: await script('systemctl', 'ctl')
	};
	return {
		commands,
		set: (settings) => writeFile(join(folder, 'settings.json'), JSON.stringify(settings)),
		pidOf: async (unit) => {
			const text = await readFile(join(folder, `${unit}.pid`), 'utf8').catch(() => undefined);
			return text === undefined ? undefined : Number(text);
		},
		calls: async () =>
			(await readFile(join(folder, 'calls.jsonl'), 'utf8').catch(() => ''))
				.split('\n')
				.filter((line) => line !== '')
				.map((line) => {
					const parsed: unknown = JSON.parse(line);
					if (
						typeof parsed !== 'object' ||
						parsed === null ||
						!('which' in parsed) ||
						!('args' in parsed) ||
						typeof parsed.which !== 'string' ||
						!Array.isArray(parsed.args)
					) {
						throw new Error(`Not a call: ${line}`);
					}
					return { which: parsed.which, args: parsed.args.map(String) };
				})
	};
}
