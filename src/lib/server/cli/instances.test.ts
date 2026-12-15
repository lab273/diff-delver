/**
 * `diff-delver instances` and `diff-delver instances remove`, run as a process
 * from the build, as a person runs them, with a private home,
 * so the machine's default data folder is a temporary one. No daemon is
 * started as a systemd service (`DIFF_DELVER_NO_SERVICE`, set for every test).
 */
import { instanceHome, instanceRoot } from '../../../../tests/support/instance-home.ts';
import { execFile } from 'node:child_process';
import { mkdir, readdir, stat, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { parseAbsolutePath, type AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import { folderInWords } from '#lib/core/agent-setup/shell-words.ts';
import { BUILT_COMMAND } from '../../../../tests/support/build.ts';
import {
	defineFixture,
	emptyRepo,
	tempDirectory,
	useFixture
} from '../../../../tests/support/fixture-repos.ts';
import { reviewer, type Reviewer } from '../../../../tests/support/reviewer-git.ts';
import { writeCopyRecord } from '../daemon/copy-record.ts';
import { readLockfile } from '../daemon/lockfile.ts';
import { processExists } from '../daemon/probe.ts';

const edited = defineFixture('instances-edited', async (repo) => {
	await repo.write('a.ts', 'export const a = 1;\n');
	await repo.commit('base');
	await repo.write('a.ts', 'export const a = 2;\n');
});

interface Ran {
	readonly code: number;
	readonly stdout: string;
	readonly stderr: string;
}

function path(text: string): AbsolutePath {
	const parsed = parseAbsolutePath(text);
	if (!parsed.ok) throw new Error(text);
	return parsed.value;
}

/** Runs the built command with the test's git setup, no display, and the given home. */
function run(args: readonly string[], cwd: string, who: Reviewer, dataHome: string): Promise<Ran> {
	const env: NodeJS.ProcessEnv = { ...process.env, ...who.gitEnv, ...instanceHome(dataHome) };
	delete env['DISPLAY'];
	delete env['WAYLAND_DISPLAY'];
	delete env['DIFF_DELVER_DATA_DIRECTORY'];
	delete env['DIFF_DELVER_INSTANCE'];
	return new Promise((resolve) => {
		execFile(process.execPath, [BUILT_COMMAND, ...args], { cwd, env }, (error, stdout, stderr) => {
			const code = error === null ? 0 : typeof error.code === 'number' ? error.code : 1;
			resolve({ code, stdout, stderr });
		});
	});
}

async function exists(where: string): Promise<boolean> {
	try {
		await stat(where);
		return true;
	} catch {
		return false;
	}
}

describe('diff-delver instances', () => {
	it('lists only the default instance when there are no others', async () => {
		const who = await reviewer();
		const repo = await emptyRepo();
		const listed = await run(['instances'], repo.dir, who, await tempDirectory());
		expect(listed).toEqual({
			code: 0,
			stdout: [
				'Instances of diff delver on this machine:',
				'  default: not running, nothing on disk yet.',
				'',
				'There are no other instances.',
				''
			].join('\n'),
			stderr: ''
		});
	});

	it('lists running and stopped instances with their copies, and removes one that runs', async () => {
		const who = await reviewer();
		const repo = await useFixture(edited);
		const dataHome = await tempDirectory();
		const instances = join(instanceRoot(dataHome), 'instances');
		onTestFinished(async () => {
			await run(['stop', '--instance', 'listed-running'], repo.dir, who, dataHome);
		});

		// One running, started as the command starts it, which records the copy it was run by.
		const started = await run(
			['--no-open', '--instance', 'listed-running'],
			repo.dir,
			who,
			dataHome
		);
		expect(started.code).toBe(0);
		const lock = await readLockfile(path(join(instances, 'listed-running')));
		if (lock.kind !== 'lock') throw new Error('no lock');
		// One stopped, whose copy is still there; one whose copy is gone; one with no record.
		const copy = await tempDirectory();
		for (const [name, folder] of [
			['stopped', copy],
			['gone', join(copy, 'removed-since')],
			['no-record', undefined]
		] as const) {
			await mkdir(join(instances, name), { recursive: true });
			await writeFile(join(instances, name, 'daemon.log'), 'x'.repeat(10_000));
			if (folder !== undefined) await writeCopyRecord(path(join(instances, name)), path(folder));
		}
		const outside = await tempDirectory();
		await writeFile(join(outside, 'keep.txt'), 'kept');
		await symlink(outside, join(instances, 'a-link'));
		// A link inside an instance, to a folder elsewhere, is removed as a link, never followed.
		await symlink(outside, join(instances, 'gone', 'a-link-inside'));

		const listed = await run(['instances'], repo.dir, who, dataHome);
		expect(listed.code).toBe(0);
		// The command's home folder is the test's git setup's, so these paths are written whole.
		const home = path(who.gitEnv['HOME'] ?? homedir());
		const root = folderInWords(path(dirname(dirname(BUILT_COMMAND))), home);
		const lines = listed.stdout.trimEnd().split('\n');
		expect(lines[0]).toBe('Instances of diff delver on this machine:');
		expect(lines[1]).toMatch(
			/^ {2}default: not running, (about [\d.,]+ (bytes|KB|MB)|almost nothing) on disk\.$/
		);
		// Every one but the link, in order of name.
		expect(lines.slice(2, 6)).toEqual([
			expect.stringMatching(
				new RegExp(
					`^ {2}gone: not running, about [\\d.]+ KB on disk\\. Run by the copy in ${escapeRegExp(folderInWords(path(join(copy, 'removed-since')), home))}, which is no longer there\\.$`
				)
			),
			expect.stringMatching(
				new RegExp(
					`^ {2}listed-running: running on port ${String(lock.lock.port)}, about [\\d.,]+ (KB|MB) on disk\\. Run by the copy in ${escapeRegExp(root)}\\.$`
				)
			),
			expect.stringMatching(
				/^ {2}no-record: not running, about [\d.]+ KB on disk\. Which copy of diff delver ran it is not recorded\.$/
			),
			expect.stringMatching(
				new RegExp(
					`^ {2}stopped: not running, about [\\d.]+ KB on disk\\. Run by the copy in ${escapeRegExp(folderInWords(path(copy), home))}\\.$`
				)
			)
		]);
		expect(lines.slice(6)).toEqual([
			'',
			'To remove the instance whose copy is gone, run:',
			'  diff-delver instances remove gone'
		]);

		// Removing the running one stops its daemon first, then deletes its folder.
		const removed = await run(
			['instances', 'remove', 'listed-running', 'gone'],
			repo.dir,
			who,
			dataHome
		);
		expect(removed.code).toBe(0);
		expect(removed.stderr).toBe('');
		const said = removed.stdout.trimEnd().split('\n');
		expect(said[0]).toMatch(
			/^Removed listed-running: stopped its diff delver and deleted its data, about [\d.,]+ (KB|MB)\.$/
		);
		expect(said[1]).toMatch(/^Removed gone: deleted its data, about [\d.]+ KB\.$/);
		// Its process may still be ending, or not yet reaped, a moment after it let its lockfile go.
		await expect.poll(() => processExists(lock.lock.pid)).toBe(false);
		expect((await readdir(instances)).sort()).toEqual(['a-link', 'no-record', 'stopped']);
		expect(await exists(join(outside, 'keep.txt'))).toBe(true);
	});

	it('lists a daemon whose process is there but does not answer, and never removes its folder', async () => {
		const who = await reviewer();
		const repo = await emptyRepo();
		const dataHome = await tempDirectory();
		const folder = join(instanceRoot(dataHome), 'instances', 'hangs');
		await mkdir(folder, { recursive: true });
		// This test's own process, which is there, at a port where nothing answers.
		const server = createServer();
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
		const address = server.address();
		await new Promise((resolve) => server.close(resolve));
		if (address === null || typeof address === 'string') throw new Error('no port');
		await writeFile(
			join(folder, 'daemon.lock'),
			JSON.stringify({
				port: address.port,
				pid: process.pid,
				token: 'a'.repeat(64),
				version: '0.0.0-dev+test',
				startedAt: 0
			})
		);

		const listed = await run(['instances'], repo.dir, who, dataHome);
		expect(listed.stdout).toContain(
			`  hangs: its process, number ${String(process.pid)}, is there but does not answer,`
		);
		const removed = await run(['instances', 'remove', 'hangs'], repo.dir, who, dataHome);
		expect(removed.code).toBe(1);
		expect(removed.stderr).toBe(
			`hangs was not removed: its diff delver, process number ${String(process.pid)}, does not answer, so its data is left as it is. If that process is a diff delver that hangs, end it, then try again.\n`
		);
		expect(await exists(join(folder, 'daemon.lock'))).toBe(true);
	});

	it('refuses the default instance, a name that is no instance, and a link, touching nothing', async () => {
		const who = await reviewer();
		const repo = await emptyRepo();
		const dataHome = await tempDirectory();
		const instances = join(instanceRoot(dataHome), 'instances');
		await mkdir(instances, { recursive: true });
		const outside = await tempDirectory();
		await writeFile(join(outside, 'keep.txt'), 'kept');
		await symlink(outside, join(instances, 'a-link'));

		const usual = await run(['instances', 'remove', 'default'], repo.dir, who, dataHome);
		expect(usual.code).toBe(2);
		expect(usual.stderr).toMatch(
			/^diff-delver instances remove never removes the default instance/
		);
		const unknown = await run(['instances', 'remove', 'nobody-here'], repo.dir, who, dataHome);
		expect(unknown).toEqual({
			code: 1,
			stdout: '',
			stderr:
				'There is no instance named nobody-here, so nothing was removed for it. diff-delver instances lists them.\n'
		});
		const dots = await run(['instances', 'remove', '..'], repo.dir, who, dataHome);
		expect(dots.code).toBe(2);
		const link = await run(['instances', 'remove', 'a-link'], repo.dir, who, dataHome);
		expect(link.code).toBe(1);
		expect(link.stderr).toBe(
			`a-link was not removed: ${join(instances, 'a-link')} is a link or not a folder, so it is left alone.\n`
		);
		expect(await exists(join(outside, 'keep.txt'))).toBe(true);
		expect(await exists(join(instances, 'a-link'))).toBe(true);

		// A folder of instances that is itself a link: what is in it is left alone too.
		const linkedHome = await tempDirectory();
		const elsewhere = await tempDirectory();
		await mkdir(join(elsewhere, 'held'));
		await mkdir(instanceRoot(linkedHome), { recursive: true });
		await symlink(elsewhere, join(instanceRoot(linkedHome), 'instances'));
		const held = await run(['instances', 'remove', 'held'], repo.dir, who, linkedHome);
		expect(held.code).toBe(1);
		expect(held.stderr).toMatch(/^held was not removed: .*instances is a link or not a folder/);
		expect(await exists(join(elsewhere, 'held'))).toBe(true);
	});
});

/** Text matched as itself in a regular expression. */
function escapeRegExp(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
