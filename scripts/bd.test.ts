/**
 * What `pnpm bd` (scripts/bd.ts) says when beads' `bd` cannot be run: the
 * wrapper is run as a person would run it, with a PATH that has no `bd`, or a
 * `bd` that may not be run, so no real beads command is ever started.
 */
import { execFile } from 'node:child_process';
import { chmod, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { tempDirectory } from '../tests/support/fixture-repos.ts';

const run = promisify(execFile);
const SCRIPT = join(import.meta.dirname, 'bd.ts');

interface Ran {
	readonly status: number;
	readonly stdout: string;
	readonly stderr: string;
}

/** Runs `pnpm bd <args>` with only `path` on the PATH. */
async function bdWithPath(path: string, args: readonly string[]): Promise<Ran> {
	try {
		const { stdout, stderr } = await run(process.execPath, [SCRIPT, ...args], {
			env: { PATH: path, HOME: path }
		});
		return { status: 0, stdout, stderr };
	} catch (error: unknown) {
		if (!(error instanceof Error)) throw error;
		const status = 'code' in error && typeof error.code === 'number' ? error.code : -1;
		const stdout = 'stdout' in error && typeof error.stdout === 'string' ? error.stdout : '';
		const stderr = 'stderr' in error && typeof error.stderr === 'string' ? error.stderr : '';
		return { status, stdout, stderr };
	}
}

describe('pnpm bd without beads', () => {
	it('says beads is not installed and how to get it, for a command passed through', async () => {
		const empty = await tempDirectory();
		const ran = await bdWithPath(empty, ['ready']);
		expect(ran.stderr).not.toContain('RangeError');
		expect(ran.stderr).toContain('beads is not installed, or its bd command is not on your PATH');
		expect(ran.stderr).toContain('beads 1.3.4 or newer (https://beads.gascity.com/)');
		expect(ran.status).toBe(127);
	});

	it('says the same for a push, which checks the issue data first', async () => {
		const empty = await tempDirectory();
		const ran = await bdWithPath(empty, ['push']);
		expect(ran.stderr).not.toContain('RangeError');
		expect(ran.stderr).toContain('beads is not installed, or its bd command is not on your PATH');
		expect(ran.status).toBe(1);
	});

	it('says why when a bd on the PATH cannot be started', async () => {
		const folder = await tempDirectory();
		const bd = join(folder, 'bd');
		await writeFile(bd, '#!/bin/sh\nexit 0\n');
		await chmod(bd, 0o644);
		const ran = await bdWithPath(folder, ['ready']);
		expect(ran.stderr).not.toContain('RangeError');
		expect(ran.stderr).toContain('Could not start bd, the beads command (EACCES)');
		expect(ran.status).toBe(126);
	});
});
