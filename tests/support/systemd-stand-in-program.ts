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
 * - `systemctl --user show --property=LoadState|ActiveState --value <name>.service`:
 *   `loaded` and `active` while that process runs, else `not-found` and
 *   `inactive`, as for a unit collected once it ended;
 * - `systemctl --user stop <name>.service`: ends the process and waits for it.
 *
 * Every call is recorded in `calls.jsonl`. It never runs systemd.
 */
import { spawn } from 'node:child_process';
import { appendFileSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [folder = '', which = '', ...args] = process.argv.slice(2);
appendFileSync(join(folder, 'calls.jsonl'), `${JSON.stringify({ which, args })}\n`);

function pidOf(unit: string): number | undefined {
	try {
		const pid = Number(readFileSync(join(folder, `${unit}.pid`), 'utf8'));
		process.kill(pid, 0);
		return pid;
	} catch {
		return undefined;
	}
}

if (which === 'run') {
	const end = args.indexOf('--');
	const options = args.slice(0, end);
	const command = args.slice(end + 1);
	const unit = options.find((arg) => arg.startsWith('--unit='))?.slice('--unit='.length) ?? '';
	if (pidOf(unit) !== undefined) {
		process.stderr.write(
			`Failed to start transient service unit: Unit ${unit}.service was already loaded or has a fragment file.\n`
		);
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
	const [program = '', ...rest] = command;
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
		const property = args.find((arg) => arg.startsWith('--property='));
		const loaded = pid !== undefined;
		process.stdout.write(
			property === '--property=LoadState'
				? `${loaded ? 'loaded' : 'not-found'}\n`
				: `${loaded ? 'active' : 'inactive'}\n`
		);
	} else if (args.includes('stop') && pid !== undefined) {
		process.kill(pid, 'SIGTERM');
		while (pidOf(unit) !== undefined) await new Promise((resolve) => setTimeout(resolve, 25));
	}
	process.exit(0);
}
