/**
 * Opens an address in the person's browser with the system's own opener, and
 * says whether it could. On Linux without a display, as over ssh, it does not
 * try: the command prints the address instead.
 *
 * A daemon running as a systemd user service (DESIGN 3.3) runs the opener in
 * a transient scope of its own (`scopeCommandLine`), since a browser it starts
 * would otherwise be in the service's control group and be ended with the
 * daemon when the service is stopped or replaced. When systemd will not make
 * the scope, which is asked once per daemon, the opener runs as it would
 * anywhere else; it is never run twice.
 */
import { execFile, spawn } from 'node:child_process';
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

/** How long the check that a scope can be made may take. */
const SCOPE_CHECK_WITHIN_MS = 10_000;

/**
 * Whether `systemd-run` (`systemdRun`) makes a scope here: it runs `true` in
 * one, so nothing of the person's is run twice to find out.
 */
function scopeCanBeMade(systemdRun: string): Promise<boolean> {
	const line = scopeCommandLine(systemdRun, { command: 'true', args: [] });
	return new Promise((resolve) => {
		execFile(
			line.command,
			line.args,
			{ timeout: SCOPE_CHECK_WITHIN_MS, windowsHide: true },
			(error) => {
				resolve(error === null);
			}
		);
	});
}

/**
 * What opens addresses for one daemon: with `scope` (`systemd-run`), the
 * opener runs in a scope of its own when one can be made, which is asked once,
 * and otherwise as it is. The opener is run once either way: never again
 * outside its scope when it fails inside it, which `systemd-run --scope`
 * reports as its own failure, so a browser is never opened twice.
 */
export function browserOpener(scope: string | undefined): (how: Opener) => Promise<boolean> {
	let inScope: Promise<boolean> | undefined;
	return async (how) => {
		if (scope !== undefined && (await (inScope ??= scopeCanBeMade(scope)))) {
			return launch(scopeCommandLine(scope, how));
		}
		return launch(how);
	};
}

/** What opens `url` in the person's browser for one daemon; with `scope`, in a scope of its own. */
export function browserOpenerFor(scope?: string): (url: string) => Promise<boolean> {
	const open = browserOpener(scope);
	return async (url) => {
		const how = opener(url);
		return how === undefined ? false : open(how);
	};
}

/** Opens `url` in the person's browser. */
export async function openBrowser(url: string): Promise<boolean> {
	return browserOpenerFor()(url);
}
