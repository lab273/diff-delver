/**
 * Starting the daemon as a systemd user service of its own (DESIGN 3.3), the
 * launcher's half that runs `systemd-run` and `systemctl`. What is decided,
 * and the command line, are pure, in `core/daemon/user-service.ts`.
 *
 * A service has its own fixed name, so a daemon replacing another started
 * this way waits for the old one's service to be gone before it starts its
 * own: the old one has let its lockfile go by then, and is only exiting.
 */
import { execFile } from 'node:child_process';
import { access, constants } from 'node:fs/promises';
import { basename, delimiter, dirname, join } from 'node:path';
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import type { ServiceUnit } from '#lib/core/daemon/service-unit.tiny.ts';
import {
	instanceDataDirectory,
	instanceWord,
	serviceUnitOf,
	type Instance
} from '#lib/core/instance.ts';
import {
	passedVariables,
	serviceCommandLine,
	serviceOwner,
	startWayFor,
	takesExpandEnvironment,
	type ServiceStart
} from '#lib/core/daemon/user-service.ts';
import { APP_FOLDER } from '#lib/core/data-directory.ts';
import { parseAbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import { machineDataDirectory } from '../store/index.ts';
import { err, ok, type Result } from '#lib/core/result.ts';

async function exists(path: string, mode: number): Promise<boolean> {
	return access(path, mode).then(
		() => true,
		() => false
	);
}

/**
 * Whether the session has a systemd user manager that `systemd-run --user` can
 * reach: its private socket in the runtime folder, which is there only while it
 * runs, and `systemd-run` on `PATH`.
 */
export async function userManagerRunning(
	variables: Readonly<Record<string, string | undefined>> = process.env
): Promise<boolean> {
	if (process.platform !== 'linux') return false;
	const runtime = variables['XDG_RUNTIME_DIR'] ?? '';
	if (!runtime.startsWith('/')) return false;
	if (!(await exists(join(runtime, 'systemd', 'private'), constants.F_OK))) return false;
	for (const folder of (variables['PATH'] ?? '').split(delimiter)) {
		if (folder.startsWith('/') && (await exists(join(folder, 'systemd-run'), constants.X_OK))) {
			return true;
		}
	}
	return false;
}

/** How long a run of `systemctl` or `systemd-run` may take. */
const SYSTEMD_WITHIN_MS = 10_000;

/** The programs that start and ask about a service: systemd's own, or a test's stand-ins. */
export interface SystemdCommands {
	readonly run: string;
	readonly ctl: string;
}

export const SYSTEMD: SystemdCommands = { run: 'systemd-run', ctl: 'systemctl' };

function run(
	command: string,
	args: readonly string[]
): Promise<{ readonly ok: boolean; readonly output: string }> {
	return new Promise((resolve) => {
		execFile(
			command,
			args,
			{ timeout: SYSTEMD_WITHIN_MS, env: process.env, windowsHide: true },
			(error, stdout, stderr) => {
				resolve({ ok: error === null, output: `${stdout}${stderr}`.trim() });
			}
		);
	});
}

/**
 * Whether a unit of that name is loaded in the user manager, in any state, and
 * so its name is taken; and if so, whose it is, by its description
 * (`serviceOwner`): the command's for this data folder, the command's for
 * another, or someone else's.
 */
async function unitThere(
	unit: ServiceUnit,
	dataDirectory: AbsolutePath,
	systemd: SystemdCommands
): Promise<
	| { readonly kind: 'none' }
	| { readonly kind: 'ours' }
	| { readonly kind: 'another-folder'; readonly folder: string }
	| { readonly kind: 'theirs'; readonly description: string }
> {
	const shown = await run(systemd.ctl, [
		'--user',
		'show',
		'--property=LoadState',
		'--property=Description',
		`${unit}.service`
	]);
	if (!shown.ok) return { kind: 'none' };
	const values = new Map(
		shown.output.split('\n').map((line) => {
			const equals = line.indexOf('=');
			return [line.slice(0, equals), line.slice(equals + 1)] as const;
		})
	);
	const load = values.get('LoadState') ?? '';
	if (load === '' || load === 'not-found') return { kind: 'none' };
	const description = values.get('Description') ?? '';
	const owner = serviceOwner(unit, dataDirectory, description);
	return owner.kind === 'theirs' ? { kind: 'theirs', description } : owner;
}

/**
 * Whether the unit is running or starting, ended or gone, or `unknown` when
 * `systemctl` did not say, which is no reason to think it ended.
 */
export async function unitActive(
	unit: ServiceUnit,
	systemd: SystemdCommands
): Promise<'active' | 'ended' | 'unknown'> {
	const shown = await run(systemd.ctl, [
		'--user',
		'show',
		'--property=ActiveState',
		'--value',
		`${unit}.service`
	]);
	if (!shown.ok || shown.output === '') return 'unknown';
	return shown.output === 'active' || shown.output === 'activating' ? 'active' : 'ended';
}

/** Stops the unit, for a daemon that took too long to start. */
export async function stopUnit(unit: ServiceUnit, systemd: SystemdCommands): Promise<void> {
	await run(systemd.ctl, ['--user', 'stop', `${unit}.service`]);
}

/** Why the service could not be started, in systemd's own words where it gave any. */
export type ServiceNotStarted =
	| { readonly kind: 'name-taken'; readonly unit: ServiceUnit }
	/** A unit of the name is there that the command did not start, such as one made by hand: never waited on or stopped. */
	| { readonly kind: 'not-ours'; readonly unit: ServiceUnit; readonly description: string }
	/**
	 * A unit of the name is one the command started for another data folder, as
	 * from a shell whose default data folder differs: never waited on or stopped.
	 */
	| {
			readonly kind: 'another-folder';
			readonly unit: ServiceUnit;
			readonly folder: string;
			/** This command's data folder. */
			readonly dataDirectory: AbsolutePath;
	  }
	| { readonly kind: 'refused'; readonly unit: ServiceUnit; readonly said: string };

/**
 * What became of starting the service: started, or not started because a
 * daemon of the data folder answers now, started meanwhile by another command
 * (or one this replaces had not yet gone), which the command uses instead.
 */
export type ServiceStarted = 'started' | 'answering';

/** What `systemd-run` says when a unit of that name is there already. */
const ALREADY_THERE = /already (?:loaded|exists|active)|has a fragment file/i;

/** How often a start waiting on a unit of the same name looks again. */
const WAIT_EVERY_MS = 100;

/** Whether this systemd's `systemd-run` takes `--expand-environment=no`, by its version. */
async function expandOptionOf(systemd: SystemdCommands): Promise<boolean> {
	const shown = await run(systemd.run, ['--version']);
	return shown.ok && takesExpandEnvironment(shown.output);
}

/**
 * Starts the service. A unit of the same name that the command did not start,
 * or started for another data folder, is never waited on: it is said, and left
 * as it is. While one of its own is there, which is a
 * daemon this one replaces, still exiting, or one another command started at
 * the same moment, still starting, it waits up to `withinMs`, asking each time
 * whether a daemon of the data folder answers (`daemonAnswering`): one that
 * does is used, never stopped. `systemd-run` refusing because the name is
 * taken, as when another command started its unit between the look and the
 * run, is the same wait, never a reason to start in the background.
 */
export async function startService(
	start: Omit<ServiceStart, 'passed' | 'expandOption'>,
	systemd: SystemdCommands,
	withinMs: number,
	daemonAnswering: () => Promise<boolean>
): Promise<Result<ServiceStarted, ServiceNotStarted>> {
	const until = Date.now() + withinMs;
	const line = serviceCommandLine({
		...start,
		passed: passedVariables(process.env),
		expandOption: await expandOptionOf(systemd)
	});
	for (;;) {
		if (await daemonAnswering()) return ok('answering');
		const there = await unitThere(start.unit, start.dataDirectory, systemd);
		if (there.kind === 'theirs') {
			return err({ kind: 'not-ours', unit: start.unit, description: there.description });
		}
		if (there.kind === 'another-folder') {
			return err({
				kind: 'another-folder',
				unit: start.unit,
				folder: there.folder,
				dataDirectory: start.dataDirectory
			});
		}
		if (there.kind === 'none') {
			const ran = await run(systemd.run, line.args);
			if (ran.ok) return ok('started');
			if (!ALREADY_THERE.test(ran.output)) {
				return err({ kind: 'refused', unit: start.unit, said: ran.output });
			}
		}
		if (Date.now() > until) return err({ kind: 'name-taken', unit: start.unit });
		await new Promise((resolve) => setTimeout(resolve, WAIT_EVERY_MS));
	}
}

/**
 * How the command starts a daemon, as `daemonStartFor` decides: as a systemd
 * user service named `unit`, or in the background. Either runs
 * `diff-delver serve` with `serveArguments`, which say which data folder.
 */
export type DaemonStart =
	| { readonly way: 'background'; readonly serveArguments: readonly string[] }
	| {
			readonly way: 'service';
			readonly unit: ServiceUnit;
			readonly serveArguments: readonly string[];
			/** `XDG_DATA_HOME` for the daemon (`ServiceStart.dataHome`). */
			readonly dataHome: AbsolutePath;
			readonly systemd: SystemdCommands;
	  };

/**
 * How the daemon of `dataDirectory` is started: the one place that decides,
 * by `startWayFor`, which `NO_SERVICE_VARIABLE` turns off for the tests. An
 * instance's daemon may be a service, named after it, and is told its
 * instance, as the command was; a data folder given by itself is never a
 * service, and is named as it was given.
 */
export async function daemonStartFor(
	dataDirectory: AbsolutePath,
	instance: Instance | undefined
): Promise<DaemonStart> {
	if (instance === undefined) {
		return { way: 'background', serveArguments: ['--data-directory', dataDirectory] };
	}
	const serveArguments = ['--instance', instanceWord(instance)];
	const unit = serviceUnitOf(instance);
	// The folder that holds the machine's default data folder, which the daemon is
	// given as XDG_DATA_HOME; none, and no service, should that not hold this one.
	const machine = machineDataDirectory();
	const dataHome =
		machine.ok &&
		basename(machine.value) === APP_FOLDER &&
		instanceDataDirectory(instance, machine.value) === dataDirectory
			? parseAbsolutePath(dirname(machine.value))
			: undefined;
	if (dataHome === undefined || !dataHome.ok) return { way: 'background', serveArguments };
	const way = startWayFor({
		platform: process.platform,
		variables: process.env,
		unit,
		userManager: await userManagerRunning()
	});
	return way === 'service'
		? { way, unit, serveArguments, dataHome: dataHome.value, systemd: SYSTEMD }
		: { way, serveArguments };
}
