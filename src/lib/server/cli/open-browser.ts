/**
 * Opens an address in the person's browser with the system's own opener, and
 * says whether it could. On Linux without a display, as over ssh, it does not
 * try: the command prints the address instead.
 *
 * A daemon running as a systemd user service (DESIGN 3.3) runs the opener in
 * a transient scope of its own (`scopeCommandLine`), since a browser it starts
 * would otherwise be in the service's control group and be ended with the
 * daemon when the service is stopped or replaced. When systemd will not make
 * the scope, the opener runs as it would anywhere else.
 */
import { spawn } from 'node:child_process';
import { scopeCommandLine } from '#lib/core/daemon/user-service.ts';

/** A program and its arguments. */
export interface Opener {
	readonly command: string;
	readonly args: readonly string[];
}

function opener(url: string): Opener | undefined {
	switch (process.platform) {
		case 'darwin':
			return { command: 'open', args: [url] };
		case 'win32':
			// `start` is part of cmd; the empty title keeps it from taking the address as one.
			return { command: 'cmd', args: ['/c', 'start', '""', url.replaceAll('&', '^&')] };
		case 'aix':
		case 'android':
		case 'cygwin':
		case 'freebsd':
		case 'haiku':
		case 'linux':
		case 'netbsd':
		case 'openbsd':
		case 'sunos': {
			const display = process.env['DISPLAY'] ?? process.env['WAYLAND_DISPLAY'];
			return display === undefined || display === ''
				? undefined
				: { command: 'xdg-open', args: [url] };
		}
	}
}

/** Starts `how` detached, and says whether it started. */
function launch(how: Opener): Promise<boolean> {
	return new Promise((resolve) => {
		const child = spawn(how.command, how.args, {
			stdio: 'ignore',
			detached: true,
			windowsHide: true
		});
		child.once('error', () => {
			resolve(false);
		});
		child.once('spawn', () => {
			child.unref();
			resolve(true);
		});
	});
}

/**
 * How long a scope's `systemd-run` has to fail, as it does at once when it
 * cannot make the scope, before the opener it runs is taken to have started.
 */
const SCOPE_FAILS_WITHIN_MS = 1_000;

/**
 * Runs `how` in a scope of its own, and says whether that worked: false when
 * `systemd-run` is not there or ends at once with a failure.
 */
function launchInScope(how: Opener, systemdRun: string): Promise<boolean> {
	const line = scopeCommandLine(systemdRun, how);
	return new Promise((resolve) => {
		const child = spawn(line.command, line.args, {
			stdio: 'ignore',
			detached: true,
			windowsHide: true
		});
		const timer = setTimeout(() => {
			child.unref();
			resolve(true);
		}, SCOPE_FAILS_WITHIN_MS);
		child.once('error', () => {
			clearTimeout(timer);
			resolve(false);
		});
		child.once('exit', (code) => {
			clearTimeout(timer);
			resolve(code === 0);
		});
	});
}

/**
 * Opens with `how`, in a scope of its own run by `scope` (`systemd-run`) when
 * that is given, and otherwise, or when that fails, as it is.
 */
export async function openWith(how: Opener, scope: string | undefined): Promise<boolean> {
	if (scope !== undefined && (await launchInScope(how, scope))) return true;
	return launch(how);
}

/** Opens `url` in the person's browser; with `scope`, in a scope of its own. */
export async function openBrowser(url: string, scope?: string): Promise<boolean> {
	const how = opener(url);
	if (how === undefined) return false;
	return openWith(how, scope);
}
