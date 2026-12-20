/** Exercise the fast command without depending on the developer's installed tools. */
import { spawnSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { tempDirectory } from '../tests/support/fixture-repos.ts';

async function check(version?: string, ...args: string[]) {
	const dir = await tempDirectory();
	const tool = (name: string, body: string) =>
		writeFile(join(dir, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
	await tool('pnpm', 'echo "node-$1"');
	await tool('svelte-kit', 'echo "kit-$1"');
	if (version !== undefined) {
		await tool(
			'bun',
			`if [ "$1" = --version ]; then echo "${version}"; exit 0; fi
echo "bun-$1"
[ "$1" != check ]`
		);
	}
	return spawnSync(process.execPath, [join(import.meta.dirname, 'fast.ts'), ...args], {
		env: { PATH: dir },
		encoding: 'utf8'
	});
}

it('uses the Node tools when Bun is absent, unsupported or explicitly disabled', async () => {
	for (const result of [await check(), await check('1.4.9'), await check('1.5.0', '--node')]) {
		expect(result.status).toBe(0);
		expect(result.stdout.split('\n')).toEqual(
			expect.arrayContaining(['node-format:check', 'node-check', 'node-test:core'])
		);
	}
});

it('runs all three Bun checks and propagates a type error without retrying on Node', async () => {
	const result = await check('1.5.1');
	expect(result.status).toBe(1);
	expect(result.stdout.split('\n')).toEqual(
		expect.arrayContaining(['bun-fmt', 'kit-sync', 'bun-check', 'bun-test'])
	);
	expect(result.stdout).not.toContain('node-');
});
