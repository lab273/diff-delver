/**
 * A stand-in for the `tailscale` command, for tests and journeys (docs/DEVELOPING.md, "Real
 * tests": Tailscale is outside the machine, and a test must never change the
 * person's own). It is a small executable named `tailscale` in a folder of its
 * own, which runs `tailscale-stand-in-program.ts` with Node: a daemon is given
 * its path (`TailscaleOptions.command`), or a command is run with its folder
 * first on `PATH`. It answers `status`, `serve status`, `serve` and `serve
 * off` as Tailscale does, from the state the test sets, and a `serve` passes
 * requests on, with Tailscale's headers, from a free port the test reaches
 * (`reachedAt`), never 12321. It records every call. `tailscale-stand-in.ts`
 * gives a Vitest test one in a folder of its own.
 */
import { chmod, mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import {
	tailscaleCommand,
	type TailscaleCommand
} from '#lib/core/tailscale/tailscale-command.tiny.ts';
import {
	RunningServeSchema,
	StandInStateSchema,
	stillListed,
	type RunningServe,
	type StandInState
} from './tailscale-stand-in-state.ts';

export type { RunningServe, StandInState };

/** The machine's name on the stand-in's tailnet. */
export const STAND_IN_NAME = 'laptop.example-tailnet.ts.net';
/** The address diff delver has there. */
export const STAND_IN_ADDRESS = `https://${STAND_IN_NAME}:12321`;
/** The machine's own address there. */
export const STAND_IN_OWN = '100.100.1.1';
/** Another device of the tailnet, which every request through a `serve` comes from. */
export const STAND_IN_DEVICE = '100.101.102.103';

const PROGRAM = fileURLToPath(new URL('./tailscale-stand-in-program.ts', import.meta.url));

/** One call the stand-in was given: its arguments, or that a `serve` ended. */
const CallSchema = z.union([
	z.object({ pid: z.number(), args: z.array(z.string()) }),
	z.object({ pid: z.number(), ended: z.literal(true) })
]);
export type StandInCall = z.output<typeof CallSchema>;

export interface TailscaleStandIn {
	/** The executable, for `TailscaleOptions.command`. */
	readonly command: TailscaleCommand;
	/** Its folder, to put first on a command's `PATH`. */
	readonly folder: AbsolutePath;
	/** Changes what it says from now on. */
	set(changes: Partial<StandInState>): Promise<void>;
	/** Every call so far, in order. */
	calls(): Promise<readonly StandInCall[]>;
	/** The `serve` processes running now. */
	serves(): Promise<readonly RunningServe[]>;
	/** Runs a `serve` of its own, as a daemon that was killed leaves one; stopped when the test is done. */
	leaveServe(listener: number): Promise<RunningServe>;
}

/**
 * A stand-in in `folder`, an empty folder of its own, that answers as a
 * signed-in Tailscale with HTTPS certificates, operator rights and nothing
 * served. `whenDone` is given what stops a `serve` it leaves running, to call
 * once the test is done.
 */
export async function tailscaleStandInIn(
	folder: AbsolutePath,
	whenDone: (stop: () => void) => void
): Promise<TailscaleStandIn> {
	const statePath = join(folder, 'state.json');
	const state: StandInState = {
		running: true,
		backendState: 'Running',
		dnsName: `${STAND_IN_NAME}.`,
		addresses: [STAND_IN_OWN, 'fd7a:115c:a1e0::1'],
		certDomains: [STAND_IN_NAME],
		operator: true,
		device: STAND_IN_DEVICE,
		background: [],
		lingerMs: 0,
		ignoreTerm: false,
		hang: false,
		serveNotEnabled: false,
		saysOn: 'stdout',
		quiet: false,
		serveHeld: false,
		garbled: false
	};
	await writeFile(statePath, JSON.stringify(state));
	await mkdir(join(folder, 'serves'));
	const commandPath = join(folder, 'tailscale');
	const quote = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`;
	await writeFile(
		commandPath,
		`#!/bin/sh\nexec ${quote(process.execPath)} ${quote(PROGRAM)} ${quote(folder)} "$@"\n`
	);
	await chmod(commandPath, 0o755);

	const serves = async (): Promise<readonly RunningServe[]> => {
		const names = await readdir(join(folder, 'serves'));
		const read = await Promise.all(
			names
				.filter((name) => name.endsWith('.json'))
				.map(async (name) =>
					RunningServeSchema.safeParse(
						JSON.parse(await readFile(join(folder, 'serves', name), 'utf8').catch(() => 'null'))
					)
				)
		);
		const now = Date.now();
		return read.flatMap((parsed) =>
			parsed.success && stillListed(parsed.data, now) ? [parsed.data] : []
		);
	};

	return {
		command: tailscaleCommand(commandPath),
		folder,
		async set(changes) {
			const now = StandInStateSchema.parse(JSON.parse(await readFile(statePath, 'utf8')));
			// Whole or not at all, as the stand-in may read it meanwhile.
			await writeFile(`${statePath}.test`, JSON.stringify({ ...now, ...changes }));
			await rename(`${statePath}.test`, statePath);
		},
		async calls() {
			const text = await readFile(join(folder, 'calls.jsonl'), 'utf8').catch(() => '');
			return text
				.split('\n')
				.filter((line) => line !== '')
				.map((line) => CallSchema.parse(JSON.parse(line)));
		},
		serves,
		async leaveServe(listener) {
			const child = spawn(
				commandPath,
				['serve', '--https=12321', `http://127.0.0.1:${String(listener)}`],
				{ stdio: ['ignore', 'pipe', 'ignore'], detached: true }
			);
			child.unref();
			whenDone(() => {
				if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
			});
			await new Promise<void>((resolve, reject) => {
				child.stdout.once('data', () => {
					resolve();
				});
				child.once('exit', () => {
					reject(new Error('The stand-in’s serve did not start.'));
				});
			});
			child.stdout.destroy();
			const running = (await serves()).find((serve) => serve.pid === child.pid);
			if (running === undefined) throw new Error('The stand-in’s serve is not recorded.');
			return running;
		}
	};
}
