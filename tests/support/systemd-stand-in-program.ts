/**
 * The stand-in `systemd-run` and `systemctl` themselves (`systemd-stand-in.ts`),
 * run by Node from the small scripts the stand-in writes, with the stand-in's
 * folder, which of the two it is, and then the arguments diff delver gave.
 *
 * - `systemd-run --user --unit=<name> ... -- <command>`: refused, as systemd
 *   refuses it, while a unit of that name runs; otherwise starts the command
 *   detached, with only the variables given by `--setenv` (a name alone taking
 *   its value from this program's environment, as systemd-run does), its output
 *   appended to the files `StandardOutput=append:` and `StandardError=append:`
 *   name, and records its process in `<name>.pid`;
 * - `systemd-run --version`: the systemd it plays, 255 unless `version` is set;
 *   one before 254 refuses `--expand-environment=no`, and without that option
 *   the command's `$$`, `$NAME` and `${NAME}` are expanded, as systemd does;
 * - `systemd-run --user --scope ... -- <command>`: runs the command in the
 *   foreground and ends as it does, or, with `refuseScope` set, refuses, as
 *   systemd does when it cannot make the scope;
 * - `systemctl --user show --property=<name>... [--value] <name>.service`:
 *   `LoadState`, `ActiveState` and `Description`, as `name=value` lines or,
 *   with `--value`, the values alone: `loaded`, `active` and the description
 *   it was started with while that process runs, else `not-found` and
 *   `inactive`, as for a unit collected once it ended;
 * - `systemctl --user stop <name>.service`: ends the process and waits for it.
 *
 * What the test set in `settings.json` changes that: `hideLoaded` answers
 * `not-found` for `LoadState` even while the unit runs, as a look made just
 * before another command started it would; `failActiveState` fails every
 * `show` of `ActiveState`, as a `systemctl` that could not reach the manager.
 *
 * Every call is recorded in `calls.jsonl`. It never runs systemd.
 */
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, closeSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [folder = '', which = '', ...args] = process.argv.slice(2);
appendFileSync(join(folder, 'calls.jsonl'), `${JSON.stringify({ which, args })}\n`);

function settings(): Record<string, unknown> {
	try {
		const parsed: unknown = JSON.parse(readFileSync(join(folder, 'settings.json'), 'utf8'));
		return typeof parsed === 'object' && parsed !== null ? { ...parsed } : {};
	} catch {
		return {};
	}
}
const set = settings();

/** The unit's process while it runs; `starting` while a `run` has claimed its name and not yet started it. */
function pidOf(unit: string): number | 'starting' | undefined {
	let text: string;
	try {
		text = readFileSync(join(folder, `${unit}.pid`), 'utf8');
	} catch {
		return undefined;
	}
	if (text === '') return 'starting';
	try {
		const pid = Number(text);
		process.kill(pid, 0);
		return pid;
	} catch {
		return undefined;
	}
}

/** Claims the unit's name, as systemd does, so two `run`s at once never both start it. */
function claim(unit: string): boolean {
	const file = join(folder, `${unit}.pid`);
	for (let tries = 0; tries < 2; tries += 1) {
		try {
			closeSync(openSync(file, 'wx'));
			return true;
		} catch {
			if (pidOf(unit) !== undefined) return false;
			// The unit ended: its name is free again.
			rmSync(file, { force: true });
		}
	}
	return false;
}

/** The description a unit was started with, written just after its name is claimed. */
async function descriptionOf(unit: string): Promise<string> {
	for (let tries = 0; ; tries += 1) {
		try {
			return readFileSync(join(folder, `${unit}.description`), 'utf8');
		} catch (error) {
			if (tries > 100) throw error;
			await new Promise((resolve) => setTimeout(resolve, 10));
		}
	}
}

/** The systemd this plays, by its version: 255 unless the test sets another. */
const version = typeof set['version'] === 'number' ? set['version'] : 255;

if (which === 'run' && args.includes('--version')) {
	process.stdout.write(`systemd ${String(version)} (stand-in)\n+PAM +AUDIT\n`);
	process.exit(0);
}

if (which === 'run') {
	const end = args.indexOf('--');
	const options = args.slice(0, end);
	const command = args.slice(end + 1);
	if (options.includes('--scope')) {
		if (set['refuseScope'] === true) {
			process.stderr.write('Failed to start transient scope unit: Access denied\n');
			process.exit(1);
		}
		const [program = '', ...rest] = command;
		const ran = spawnSync(program, rest, { stdio: 'inherit' });
		process.exit(ran.status ?? 1);
	}
	const unit = options.find((arg) => arg.startsWith('--unit='))?.slice('--unit='.length) ?? '';
	if (!claim(unit)) {
		process.stderr.write(
			`Failed to start transient service unit: Unit ${unit}.service was already loaded or has a fragment file.\n`
		);
		process.exit(1);
	}
	if (options.includes('--expand-environment=no') && version < 254) {
		process.stderr.write(`systemd-run: unrecognized option '--expand-environment=no'\n`);
		process.exit(1);
	}
	const env: Record<string, string> = {};
	let output = '/dev/null';
	let error = '/dev/null';
	for (const option of options) {
		if (option.startsWith('--setenv=')) {
			const assignment = option.slice('--setenv='.length);
			const equals = assignment.indexOf('=');
			if (equals === -1) env[assignment] = process.env[assignment] ?? '';
			else env[assignment.slice(0, equals)] = assignment.slice(equals + 1);
		} else if (option.startsWith('--property=StandardOutput=append:')) {
			output = option.slice('--property=StandardOutput=append:'.length);
		} else if (option.startsWith('--property=StandardError=append:')) {
			error = option.slice('--property=StandardError=append:'.length);
		}
	}
	const description =
		options.find((arg) => arg.startsWith('--description='))?.slice('--description='.length) ?? '';
	writeFileSync(join(folder, `${unit}.description`), description);
	// As systemd does unless told not to: `$$` is `$`, and `$NAME` or `${NAME}` a variable's value.
	const expanded = options.includes('--expand-environment=no')
		? command
		: command.map((word) =>
				word.replace(/\$\$|\$\{(\w+)\}|\$(\w+)/g, (whole, braced?: string, bare?: string) =>
					whole === '$$' ? '$' : (env[braced ?? bare ?? ''] ?? '')
				)
			);
	const [program = '', ...rest] = expanded;
	const child = spawn(program, rest, {
		detached: true,
		env,
		cwd: '/',
		stdio: ['ignore', openSync(output, 'a'), openSync(error, 'a')]
	});
	writeFileSync(join(folder, `${unit}.pid`), String(child.pid));
	child.unref();
	process.exit(0);
} else if (which === 'ctl') {
	const unit = (args.at(-1) ?? '').replace(/\.service$/, '');
	const pid = pidOf(unit);
	if (args.includes('show')) {
		const properties = args
			.filter((arg) => arg.startsWith('--property='))
			.map((arg) => arg.slice('--property='.length));
		if (properties.includes('ActiveState') && set['failActiveState'] === true) {
			process.stderr.write('Failed to connect to bus: Connection refused\n');
			process.exit(1);
		}
		const loaded = pid !== undefined;
		const values: Record<string, string> = {
			LoadState: loaded && set['hideLoaded'] !== true ? 'loaded' : 'not-found',
			ActiveState: loaded ? 'active' : 'inactive',
			Description: loaded ? await descriptionOf(unit) : `${unit}.service`
		};
		const value = (name: string): string => values[name] ?? '';
		process.stdout.write(
			properties
				.map((name) => (args.includes('--value') ? value(name) : `${name}=${value(name)}`))
				.join('\n') + '\n'
		);
	} else if (args.includes('stop') && typeof pid === 'number') {
		process.kill(pid, 'SIGTERM');
		while (pidOf(unit) !== undefined) await new Promise((resolve) => setTimeout(resolve, 25));
	}
	process.exit(0);
}
