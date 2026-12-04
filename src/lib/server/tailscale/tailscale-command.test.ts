/**
 * A `tailscale serve` dies with the process that started it (DESIGN 9.2),
 * with the stand-in `tailscale` (`tests/support/tailscale-stand-in.ts`): run
 * through `setpriv --pdeathsig KILL` where there is one, so a daemon killed
 * outright takes it with it, and killed by a daemon that exits otherwise.
 * Each test starts the `serve` from a process of its own
 * (`tests/support/serve-parent.ts`), as a daemon would, and ends that.
 */
import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { chmod, readFile, writeFile } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, onTestFinished } from 'vitest';
import { parseAbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import { parsePortNumber, type PortNumber } from '#lib/core/port-number.tiny.ts';
import { tailscaleCommand } from '#lib/core/tailscale/tailscale-command.tiny.ts';
import { tempDirectory } from '../../../../tests/support/fixture-repos.ts';
import {
	tailscaleStandIn,
	type TailscaleStandIn
} from '../../../../tests/support/tailscale-stand-in.ts';
import { findSetpriv, serveCommandLine } from './tailscale-command.ts';

/**
 * The machine's own setpriv, where it takes `--pdeathsig`, which only the real
 * one can show it acts on. GitHub's Ubuntu runners have util-linux's, so CI
 * runs the test that needs it; a machine without one reports it skipped
 * instead of passing it unseen.
 */
const MACHINE_SETPRIV = process.platform === 'linux' ? await findSetpriv() : undefined;

const PARENT = fileURLToPath(new URL('../../../../tests/support/serve-parent.ts', import.meta.url));

function port(value: number): PortNumber {
	const parsed = parsePortNumber(value);
	if (!parsed.ok) throw new Error(String(value));
	return parsed.value;
}

function running(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

/** A process of its own that has started a `serve` on the stand-in, and that `serve`'s id. */
async function serveParent(
	standIn: TailscaleStandIn,
	env: NodeJS.ProcessEnv = process.env
): Promise<{ parent: ChildProcessByStdio<Writable, Readable, null>; serve: number }> {
	const parent = spawn(process.execPath, [PARENT, standIn.command, '40123'], {
		stdio: ['pipe', 'pipe', 'inherit'],
		env
	});
	onTestFinished(() => {
		parent.kill('SIGKILL');
	});
	parent.stdout.setEncoding('utf8');
	const said = await new Promise<string>((resolve, reject) => {
		let text = '';
		parent.stdout.on('data', (chunk: string) => {
			text += chunk;
			if (text.includes('\n')) resolve(text.trim());
		});
		parent.once('exit', () => {
			reject(new Error('The process that starts serve ended first.'));
		});
	});
	const serve = Number(said);
	if (!Number.isInteger(serve)) throw new Error(`It said: ${said}`);
	onTestFinished(() => {
		if (running(serve)) process.kill(serve, 'SIGKILL');
	});
	return { parent, serve };
}

/**
 * A folder holding a stand-in `setpriv`, which writes each call's arguments to
 * `calls` beside it: one that takes `--pdeathsig` runs the command after `--`,
 * and one too old to take it refuses it, as util-linux before 2.33 and
 * BusyBox do.
 */
async function setprivStandIn(takesDeathSignal: boolean): Promise<string> {
	const folder = await tempDirectory();
	const calls = join(folder, 'calls');
	const refuse = `if [ "$1" = --pdeathsig ]; then echo "setpriv: unrecognized option '--pdeathsig'" >&2; exit 1; fi`;
	const run = 'shift 3; exec "$@"';
	await writeFile(
		join(folder, 'setpriv'),
		`#!/bin/sh\necho "$*" >> '${calls}'\n${takesDeathSignal ? run : refuse}\n`
	);
	await chmod(join(folder, 'setpriv'), 0o755);
	return folder;
}

describe('a tailscale serve and the daemon that started it', () => {
	it('is run through setpriv, which execs it, so it dies with its parent', () => {
		const setpriv = parseAbsolutePath('/usr/bin/setpriv');
		if (!setpriv.ok) throw new Error('bad path');
		const command = tailscaleCommand('tailscale');
		expect(serveCommandLine(command, port(40123), setpriv.value)).toEqual({
			file: '/usr/bin/setpriv',
			args: [
				'--pdeathsig',
				'KILL',
				'--',
				'tailscale',
				'serve',
				'--https=12321',
				'http://127.0.0.1:40123'
			]
		});
		expect(serveCommandLine(command, port(40123), undefined)).toEqual({
			file: 'tailscale',
			args: ['serve', '--https=12321', 'http://127.0.0.1:40123']
		});
	});

	it.runIf(MACHINE_SETPRIV !== undefined)(
		'ends when its daemon is killed outright, where there is setpriv',
		async () => {
			const standIn = await tailscaleStandIn();
			const { parent, serve } = await serveParent(standIn);
			expect(running(serve)).toBe(true);
			expect((await standIn.serves()).map((s) => s.pid)).toEqual([serve]);
			parent.kill('SIGKILL');
			await expect.poll(() => running(serve)).toBe(false);
			expect(await standIn.serves()).toEqual([]);
		}
	);

	it.runIf(process.platform === 'linux')(
		'uses a setpriv only once it is seen to take --pdeathsig',
		async () => {
			const modern = await setprivStandIn(true);
			const old = await setprivStandIn(false);
			const path = process.env['PATH'] ?? '';
			expect(await findSetpriv(`${modern}${delimiter}${path}`)).toBe(join(modern, 'setpriv'));
			expect(await findSetpriv(`${old}${delimiter}${path}`)).toBeUndefined();
			expect(await readFile(join(old, 'calls'), 'utf8')).toBe('--pdeathsig KILL -- true\n');
		}
	);

	it.runIf(process.platform === 'linux')(
		'serves as it is where setpriv is too old to take --pdeathsig',
		async () => {
			const old = await setprivStandIn(false);
			const standIn = await tailscaleStandIn();
			const { parent, serve } = await serveParent(standIn, {
				...process.env,
				PATH: `${old}${delimiter}${process.env['PATH'] ?? ''}`
			});
			expect((await standIn.serves()).map((s) => s.pid)).toEqual([serve]);
			// Asked once whether it takes the option, and never given the serve.
			expect(await readFile(join(old, 'calls'), 'utf8')).toBe('--pdeathsig KILL -- true\n');
			parent.stdin.write('exit\n');
			await expect.poll(() => running(serve)).toBe(false);
		}
	);

	it('ends when its daemon exits without stopping it', async () => {
		const standIn = await tailscaleStandIn();
		const { parent, serve } = await serveParent(standIn);
		parent.stdin.write('exit\n');
		await expect.poll(() => running(serve)).toBe(false);
		expect(await standIn.serves()).toEqual([]);
	});
});
