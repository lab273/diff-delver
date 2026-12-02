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
import { parseServiceUnit, type ServiceUnit } from '#lib/core/daemon/service-unit.tiny.ts';
import {
	passedVariables,
	serviceCommandLine,
	startWayFor,
	type ServiceStart
} from '#lib/core/daemon/user-service.ts';
import { err, ok, type Result } from '#lib/core/result.ts';
import { machineDataDirectory } from '../store/index.ts';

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

/** Whether the unit is running or starting, as opposed to ended or gone. */
export async function unitActive(unit: ServiceUnit, systemd: SystemdCommands): Promise<boolean> {
	const shown = await run(systemd.ctl, [
		'--user',
		'show',
		'--property=ActiveState',
		'--value',
		`${unit}.service`
	]);
	return shown.ok && (shown.output === 'active' || shown.output === 'activating');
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
 * Starts the service, after waiting up to `withinMs` for a unit of the same
 * name, a daemon this one replaces, to be gone.
 */
export async function startService(
	start: Omit<ServiceStart, 'passed'>,
	systemd: SystemdCommands,
	withinMs: number
): Promise<Result<void, ServiceNotStarted>> {
	const until = Date.now() + withinMs;
	while (await unitLoaded(start.unit, systemd)) {
		if (Date.now() > until) return err({ kind: 'name-taken', unit: start.unit });
		await new Promise((resolve) => setTimeout(resolve, 100));
	}
	const line = serviceCommandLine({ ...start, passed: passedVariables(process.env) });
	const ran = await run(systemd.run, line.args);
	return ran.ok ? ok(undefined) : err({ kind: 'refused', unit: start.unit, said: ran.output });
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

/** The service the daemon of the machine's default data folder runs as. */
function defaultUnit(): ServiceUnit {
	const unit = parseServiceUnit('diff-delver');
	if (!unit.ok) throw new Error('The default service has no name.');
	return unit.value;
}

/**
 * How the daemon of `dataDirectory` is started: the one place that decides,
 * by `startWayFor`, which `NO_SERVICE_VARIABLE` turns off for the tests.
 */
export async function daemonStartFor(dataDirectory: AbsolutePath): Promise<DaemonStart> {
	const machine = machineDataDirectory();
	const unit = machine.ok && machine.value === dataDirectory ? defaultUnit() : undefined;
	const serveArguments = ['--data-directory', dataDirectory];
	if (unit === undefined) return { way: 'background', serveArguments };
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
