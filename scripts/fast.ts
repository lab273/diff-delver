/** Quick local feedback only. Full verification always uses the project's Node tools. */
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';

async function run(program: string, ...args: string[]): Promise<boolean> {
	try {
		const child = spawn(program, args, { stdio: 'inherit' });
		await once(child, 'close');
		if (child.exitCode === 0) return true;
		console.error(`Failed: ${[program, ...args].join(' ')}`);
	} catch (error) {
		console.error(error);
	}
	return false;
}

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== '--node')) {
	console.error('Usage: pnpm fast [--node]');
	process.exit(2);
}

function hasBun(): boolean {
	const version = spawnSync('bun', ['--version'], { encoding: 'utf8', timeout: 2000 });
	return version.status === 0 && /^1\.5\.\d+$/.test(version.stdout.trim());
}

const bun = args.length === 0 && hasBun();

// Vitest loads the SvelteKit Vite plugin. Avoid regenerating route types while
// the incremental checker is reading them.
async function nodeChecks(): Promise<boolean> {
	return (await run('pnpm', 'check')) && run('pnpm', 'test:core');
}

async function bunTypes(): Promise<boolean> {
	return (await run('svelte-kit', 'sync')) && run('bun', 'check', '--no-script');
}

console.log(
	bun
		? 'Bun 1.5 · format, TypeScript and core tests. Use pnpm check for Svelte components.'
		: 'Node · format, Svelte and TypeScript checks, and core tests.'
);
const results = await Promise.all(
	bun
		? [
				run('bun', 'fmt', '--check', '--no-script'),
				bunTypes(),
				run('bun', 'test', '--only-failures', 'src/lib/core')
			]
		: [run('pnpm', 'format:check'), nodeChecks()]
);
if (results.includes(false)) process.exitCode = 1;
