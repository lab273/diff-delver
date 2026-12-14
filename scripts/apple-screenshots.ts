/** Runs screenshot comparisons in a disposable x86-64 Linux container on Apple silicon. */
import { execFileSync, spawnSync } from 'node:child_process';
import { lstatSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export async function appleScreenshots(root: string, filters: readonly string[]): Promise<number> {
	if (process.arch !== 'arm64') {
		console.error('Apple Container needs an Apple silicon Mac. Run the screenshot tests on Linux.');
		return 2;
	}
	const version = spawnSync('container', ['--version'], { stdio: 'ignore' });
	if (version.error !== undefined) {
		console.error(
			'Install Apple Container and run container system start before comparing screenshots.'
		);
		return 2;
	}
	const source = await realpath(await mkdtemp(join(tmpdir(), 'diff-delver-screenshot-source-')));
	try {
		const files = execFileSync(
			'git',
			['ls-files', '-z', '--deduplicate', '--cached', '--others', '--exclude-standard'],
			{
				cwd: root,
				encoding: 'utf8',
				maxBuffer: 16 * 1024 * 1024
			}
		)
			.split('\0')
			.filter((path) => {
				if (path === '') return false;
				const entry = lstatSync(join(root, path), { throwIfNoEntry: false });
				return entry?.isFile() === true || entry?.isSymbolicLink() === true;
			});
		execFileSync(
			'/usr/bin/tar',
			[
				'-cf',
				join(source, 'source.tar'),
				'--no-xattrs',
				'--no-acls',
				'--no-fflags',
				'--disable-copyfile',
				'--null',
				'-T',
				'-'
			],
			{ cwd: root, input: files.join('\0') + '\0' }
		);
		await copyFile(join(root, 'scripts', 'apple-screenshots.sh'), join(source, 'bootstrap.sh'));

		const verify = join(root, '.verify');
		await mkdir(verify, { recursive: true });
		const results = await realpath(await mkdtemp(join(verify, 'apple-screenshots-')));
		console.log(`Screenshot test results: ${results}`);
		const run = spawnSync(
			'container',
			[
				'run',
				'--rm',
				'--init',
				'--platform',
				'linux/amd64',
				'--rosetta',
				'--cpus',
				'4',
				'--memory',
				'8g',
				'--shm-size',
				'1g',
				'--volume',
				`${source}:/inputs:ro`,
				'--volume',
				`${results}:/results`,
				'docker.io/library/ubuntu:26.04',
				'/bin/bash',
				'-c',
				'bash /inputs/bootstrap.sh "$@"',
				'screenshots',
				...filters
			],
			{ cwd: root, stdio: 'inherit' }
		);
		if (run.error !== undefined) console.error(run.error.message);
		return run.status ?? 1;
	} finally {
		await rm(source, { recursive: true, force: true });
	}
}
