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
import { delimiter, join } from 'node:path';
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import type { ServiceUnit } from '#lib/core/daemon/service-unit.tiny.ts';
import { instanceWord, serviceUnitOf, type Instance } from '#lib/core/instance.ts';
import {
	passedVariables,
	serviceCommandLine,
	startWayFor,
	type ServiceStart
} from '#lib/core/daemon/user-service.ts';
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

/** Whether a unit of that name is loaded in the user manager, in any state: its name is then taken. */
async function unitLoaded(unit: ServiceUnit, systemd: SystemdCommands): Promise<boolean> {
	const shown = await run(systemd.ctl, [
		'--user',
		'show',
		'--property=LoadState',
		'--value',
		`${unit}.service`
	]);
	return shown.ok && shown.output !== 'not-found' && shown.output !== '';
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

/**
 * Starts the service. While a unit of the same name is there, which is a
 * daemon this one replaces, still exiting, or one another command started at
 * the same moment, still starting, it waits up to `withinMs`, asking each time
 * whether a daemon of the data folder answers (`daemonAnswering`): one that
 * does is used, never stopped. `systemd-run` refusing because the name is
 * taken, as when another command started its unit between the look and the
 * run, is the same wait, never a reason to start in the background.
 */
export async function startService(
	start: Omit<ServiceStart, 'passed'>,
	systemd: SystemdCommands,
	withinMs: number,
	daemonAnswering: () => Promise<boolean>
): Promise<Result<ServiceStarted, ServiceNotStarted>> {
	const until = Date.now() + withinMs;
	const line = serviceCommandLine({ ...start, passed: passedVariables(process.env) });
	for (;;) {
		if (await daemonAnswering()) return ok('answering');
		if (!(await unitLoaded(start.unit, systemd))) {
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
	const way = startWayFor({
		platform: process.platform,
		variables: process.env,
		unit,
		userManager: await userManagerRunning()
	});
	return way === 'service'
		? { way, unit, serveArguments, systemd: SYSTEMD }
		: { way, serveArguments };
}
