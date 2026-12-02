/**
 * How the command starts a daemon (DESIGN 3.3, "A daemon outlives whatever
 * started it"), pure: where the person's session has a systemd user manager,
 * as a transient user service of its own, named after its instance, so that
 * whatever ran the command (a terminal, a coding agent's session, a systemd
 * scope an agent harness stops at the end of a turn) can end without taking
 * the daemon with it; elsewhere in the background, detached, as before.
 *
 * A start in the background makes a new session, not a new cgroup, so a scope
 * that is stopped still ends a daemon started that way. A service is made by
 * the user manager itself, outside the caller's scope.
 *
 * Only an instance is started as a service: a data folder given by itself
 * (`--data-directory`), as every test, journey and agent trial gives one, is
 * always started in the background, and so is any start while
 * `NO_SERVICE_VARIABLE` is set, which the test runners set, so no test ever
 * starts a systemd unit on the developer's machine.
 */
import type { AbsolutePath } from '../absolute-path.tiny.ts';
import type { Platform } from '../data-directory.ts';
import type { ServiceUnit } from './service-unit.tiny.ts';

/** Set to anything but empty, the command never starts a daemon as a service: the test runners' guard. */
export const NO_SERVICE_VARIABLE = 'DIFF_DELVER_NO_SERVICE';

/**
 * Where a daemon started as a service writes how starting went, since it has no
 * channel back to the command that started it: a file the command names.
 */
export const READY_FILE_VARIABLE = 'DIFF_DELVER_READY_FILE';

/**
 * Set by the command on a daemon it starts as a service, to the service's
 * name, so the daemon knows to open the browser in a scope of its own
 * (`scopeCommandLine`).
 */
export const SERVICE_UNIT_VARIABLE = 'DIFF_DELVER_SERVICE_UNIT';

/** How a daemon is started: as a systemd user service of its own, or a detached process of the command's. */
export type StartWay = 'service' | 'background';

export interface StartFacts {
	readonly platform: Platform;
	readonly variables: Readonly<Record<string, string | undefined>>;
	/** The service the daemon would run as, or undefined for a data folder that is not an instance. */
	readonly unit: ServiceUnit | undefined;
	/** Whether the session has a systemd user manager that `systemd-run --user` can reach. */
	readonly userManager: boolean;
}

export function startWayFor(facts: StartFacts): StartWay {
	const guarded = (facts.variables[NO_SERVICE_VARIABLE] ?? '') !== '';
	return facts.platform === 'linux' && facts.unit !== undefined && facts.userManager && !guarded
		? 'service'
		: 'background';
}

/**
 * The variables a daemon is given when started as a service, by name: a
 * service gets the user manager's environment, not the command's, so these
 * are passed on from the command's. What it runs needs them: git, gh and
 * tailscale on `PATH`; the home folder and the XDG folders, from which the
 * machine's default data folder is worked out; the language; the display and
 * session bus and desktop session the browser opener needs; ssh's agent and
 * what git uses to ask for passwords and to run ssh, for asking a remote what
 * it has; git's own settings given in the environment (`GIT_CONFIG_*`, which
 * git reads for its global and system files, and for settings given as
 * `GIT_CONFIG_COUNT`, `GIT_CONFIG_KEY_<n>` and `GIT_CONFIG_VALUE_<n>`, or
 * by `git -c`); a GitHub token, gh's settings and a proxy; Node's extra
 * certificates; and diff delver's own settings, but not the ready file, which
 * each start names afresh. `XDG_DATA_HOME` is not passed but given, always
 * (`ServiceStart.dataHome`), so a user manager whose own differs never has
 * the daemon serve another data folder.
 */
const PASSED_NAMES: ReadonlySet<string> = new Set([
	'PATH',
	'HOME',
	'USER',
	'LOGNAME',
	'SHELL',
	'LANG',
	'LANGUAGE',
	'TZ',
	'TMPDIR',
	'DISPLAY',
	'WAYLAND_DISPLAY',
	'XAUTHORITY',
	'DBUS_SESSION_BUS_ADDRESS',
	'BROWSER',
	'DESKTOP_SESSION',
	'KDE_FULL_SESSION',
	'GNOME_DESKTOP_SESSION_ID',
	'SSH_AUTH_SOCK',
	'GIT_SSH',
	'GIT_SSH_COMMAND',
	'GIT_SSH_VARIANT',
	'GIT_ASKPASS',
	'SSH_ASKPASS',
	'SSH_ASKPASS_REQUIRE',
	'GITHUB_TOKEN',
	'NODE_EXTRA_CA_CERTS',
	'SSL_CERT_FILE',
	'SSL_CERT_DIR',
	'HTTP_PROXY',
	'HTTPS_PROXY',
	'NO_PROXY',
	'ALL_PROXY',
	'http_proxy',
	'https_proxy',
	'no_proxy',
	'all_proxy'
]);
const PASSED_PREFIXES: readonly string[] = ['LC_', 'XDG_', 'GH_', 'GIT_CONFIG_', 'DIFF_DELVER_'];
const NEVER_PASSED: ReadonlySet<string> = new Set([
	READY_FILE_VARIABLE,
	NO_SERVICE_VARIABLE,
	SERVICE_UNIT_VARIABLE,
	'XDG_DATA_HOME'
]);

/** The names of the command's variables a daemon started as a service is given, in order. */
export function passedVariables(
	variables: Readonly<Record<string, string | undefined>>
): readonly string[] {
	return Object.keys(variables)
		.filter(
			(name) =>
				variables[name] !== undefined &&
				!NEVER_PASSED.has(name) &&
				// systemd takes a variable's name as letters, digits and underscores.
				/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) &&
				(PASSED_NAMES.has(name) || PASSED_PREFIXES.some((prefix) => name.startsWith(prefix)))
		)
		.sort();
}

/**
 * The description every service the command starts has, which is how a unit
 * of that name is known to be one of diff delver's, and which data folder it
 * serves: `diff delver, instance <name>, data folder <folder>`, the name being
 * `default` for the default instance. Two shells whose default data folders
 * differ, as when one sets `XDG_DATA_HOME`, want a unit of the same name; the
 * folder tells one's from the other's.
 */
export function serviceDescription(unit: ServiceUnit, dataDirectory: AbsolutePath): string {
	return `${descriptionStart(unit)}${dataDirectory}`;
}

function descriptionStart(unit: ServiceUnit): string {
	const name = unit === 'diff-delver' ? 'default' : unit.slice('diff-delver-'.length);
	return `diff delver, instance ${name}, data folder `;
}

/**
 * Whose a unit named `unit` with that description is: one the command started
 * for this data folder (`ours`), one it started for another (`another-folder`,
 * with that folder as its description says it), or one it did not start, such
 * as one a person made by hand (`theirs`). Only `ours` is ever waited on, or
 * stopped, or advised to be stopped.
 */
export type ServiceOwner =
	| { readonly kind: 'ours' }
	| { readonly kind: 'another-folder'; readonly folder: string }
	| { readonly kind: 'theirs' };

export function serviceOwner(
	unit: ServiceUnit,
	dataDirectory: AbsolutePath,
	description: string
): ServiceOwner {
	if (description === serviceDescription(unit, dataDirectory)) return { kind: 'ours' };
	const start = descriptionStart(unit);
	return description.startsWith(start) && description.length > start.length
		? { kind: 'another-folder', folder: description.slice(start.length) }
		: { kind: 'theirs' };
}

export interface ServiceStart {
	readonly unit: ServiceUnit;
	/** The data folder the daemon serves, which its description names (`serviceDescription`). */
	readonly dataDirectory: AbsolutePath;
	/** The Node the command runs on, and the file it was run by, so the service is this same copy. */
	readonly node: AbsolutePath;
	readonly entry: AbsolutePath;
	/** What follows `serve`: which instance or data folder. */
	readonly serveArguments: readonly string[];
	/** `daemon.log`, which the service's output is appended to, as a background daemon's is. */
	readonly log: AbsolutePath;
	readonly readyFile: AbsolutePath;
	/** The variables passed on, by name (`passedVariables`). */
	readonly passed: readonly string[];
	/**
	 * `XDG_DATA_HOME` for the daemon, the folder that holds the machine's
	 * default data folder, so it works out the same data folder as the command.
	 */
	readonly dataHome: AbsolutePath;
	/**
	 * Whether `systemd-run` takes `--expand-environment=no` (systemd 254 and
	 * later, `takesExpandEnvironment`); without it, `$` in the command is
	 * written `$$`, which systemd reads back as `$`.
	 */
	readonly expandOption: boolean;
}

/** The first systemd that takes `systemd-run --expand-environment=`. */
const EXPAND_ENVIRONMENT_SINCE = 254;

/** Whether the systemd whose `systemd-run --version` printed `text` takes `--expand-environment=no`. */
export function takesExpandEnvironment(text: string): boolean {
	const found = /^systemd (\d+)/.exec(text.trim());
	return found !== null && Number(found[1]) >= EXPAND_ENVIRONMENT_SINCE;
}

/**
 * The `systemd-run` command line that starts the daemon as a transient user
 * service, collected once it ends, however it ends. Variables are passed by
 * name, so their values, a GitHub token among them, go to systemd from
 * `systemd-run`'s own environment and never appear in any command line. The
 * command is run as given, never with `$NAME` replaced by a variable's value,
 * as systemd would otherwise do: a folder may have a `$` in its name.
 */
export function serviceCommandLine(start: ServiceStart): {
	readonly command: 'systemd-run';
	readonly args: readonly string[];
} {
	return {
		command: 'systemd-run',
		args: [
			'--user',
			`--unit=${start.unit}`,
			'--collect',
			'--quiet',
			`--description=${serviceDescription(start.unit, start.dataDirectory)}`,
			`--property=StandardOutput=append:${start.log}`,
			`--property=StandardError=append:${start.log}`,
			...start.passed.map((name) => `--setenv=${name}`),
			`--setenv=${READY_FILE_VARIABLE}=${start.readyFile}`,
			`--setenv=${SERVICE_UNIT_VARIABLE}=${start.unit}`,
			`--setenv=XDG_DATA_HOME=${start.dataHome}`,
			...(start.expandOption ? ['--expand-environment=no'] : []),
			'--',
			...[start.node, start.entry, 'serve', ...start.serveArguments].map((word) =>
				start.expandOption ? word : word.replaceAll('$', () => '$$')
			)
		]
	};
}

/**
 * The command line that runs the browser opener of a daemon running as a
 * service in a transient scope of its own. A browser the opener starts stays
 * in the opener's control group; in the service's, it would be ended with the
 * daemon, when the service is stopped or replaced.
 */
export function scopeCommandLine(
	systemdRun: string,
	opener: { readonly command: string; readonly args: readonly string[] }
): { readonly command: string; readonly args: readonly string[] } {
	return {
		command: systemdRun,
		args: ['--user', '--scope', '--collect', '--quiet', '--', opener.command, ...opener.args]
	};
}
