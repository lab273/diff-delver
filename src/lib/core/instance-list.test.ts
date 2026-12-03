import { describe, expect, it } from 'vitest';
import { parseAbsolutePath, type AbsolutePath } from './absolute-path.tiny.ts';
import { parseByteSize, type ByteSize } from './byte-size.tiny.ts';
import { parseInstanceName, type InstanceName } from './instance-name.tiny.ts';
import {
	copyFolderOf,
	copyIsGone,
	describeInstances,
	describeRemoval,
	removalFailed,
	type CopyOfInstance,
	type ListedInstance
} from './instance-list.ts';
import { parsePortNumber, type PortNumber } from './port-number.tiny.ts';
import { parseProcessId } from './process-id.tiny.ts';

function path(text: string): AbsolutePath {
	const parsed = parseAbsolutePath(text);
	if (!parsed.ok) throw new Error(text);
	return parsed.value;
}

function name(text: string): InstanceName {
	const parsed = parseInstanceName(text);
	if (!parsed.ok) throw new Error(text);
	return parsed.value;
}

function bytes(value: number): ByteSize {
	const parsed = parseByteSize(value);
	if (!parsed.ok) throw new Error(String(value));
	return parsed.value;
}

function port(value: number): PortNumber {
	const parsed = parsePortNumber(value);
	if (!parsed.ok) throw new Error(String(value));
	return parsed.value;
}

const home = path('/home/someone');

function named(text: string, copy: CopyOfInstance, runningOn?: number): ListedInstance {
	return {
		name: name(text),
		daemon: runningOn === undefined ? { kind: 'none' } : { kind: 'running', port: port(runningOn) },
		size: bytes(3 * 1024 * 1024),
		copy
	};
}

const usual: ListedInstance = {
	name: undefined,
	daemon: { kind: 'running', port: port(12321) },
	size: bytes(120 * 1024 * 1024),
	copy: undefined
};

describe('the copy an instance was run by', () => {
	it('is the folder of the checkout or worktree the command was run from', () => {
		expect(copyFolderOf(path('/src/wt/fix-bar/bin/diff-delver.js'))).toBe('/src/wt/fix-bar');
		expect(copyFolderOf(path('/src/wt/fix-bar/build/cli/diff-delver.js'))).toBe('/src/wt/fix-bar');
		expect(copyFolderOf(path('/bin/diff-delver.js'))).toBe('/');
	});

	it('is nothing for a file that says nothing of a copy', () => {
		expect(copyFolderOf(path('/src/wt/fix-bar/diff-delver.js'))).toBeUndefined();
		expect(copyFolderOf(path('/src/wt/fix-bar/bin/other.js'))).toBeUndefined();
		expect(copyFolderOf(path('/src/wt/cli/diff-delver.js'))).toBeUndefined();
	});

	it('is gone only when recorded and no longer there', () => {
		const folder = path('/src/wt/x');
		expect(copyIsGone(named('a', { kind: 'recorded', folder, there: false }))).toBe(true);
		expect(copyIsGone(named('a', { kind: 'recorded', folder, there: true }))).toBe(false);
		expect(copyIsGone(named('a', { kind: 'recorded', folder, there: undefined }))).toBe(false);
		expect(copyIsGone(named('a', { kind: 'unrecorded' }))).toBe(false);
		expect(copyIsGone(usual)).toBe(false);
	});
});

describe('what diff-delver instances prints', () => {
	it('says when there are no other instances', () => {
		expect(describeInstances([usual], home)).toEqual([
			'Instances of diff delver on this machine:',
			'  default: running on port 12321, about 120 MB on disk.',
			'',
			'There are no other instances.'
		]);
		expect(
			describeInstances([{ ...usual, daemon: { kind: 'none' }, size: undefined }], home)[1]
		).toBe('  default: not running, nothing on disk yet.');
		expect(describeInstances([{ ...usual, size: bytes(0) }], home)[1]).toBe(
			'  default: running on port 12321, almost nothing on disk.'
		);
		const pid = parseProcessId(4242);
		if (!pid.ok) throw new Error('pid');
		expect(
			describeInstances([{ ...usual, daemon: { kind: 'not-answering', pid: pid.value } }], home)[1]
		).toBe(
			'  default: its process, number 4242, is there but does not answer, about 120 MB on disk.'
		);
	});

	it('lists each named one with its copy, then one command that removes those whose copy is gone', () => {
		expect(
			describeInstances(
				[
					usual,
					named(
						'fix-bar',
						{ kind: 'recorded', folder: path('/home/someone/wt/fix-bar'), there: true },
						12400
					),
					named('old', { kind: 'recorded', folder: path('/srv/wt/old'), there: false }),
					named('older', { kind: 'recorded', folder: path('/srv/wt/older'), there: false }),
					named('unsure', { kind: 'recorded', folder: path('/srv/wt/unsure'), there: undefined }),
					named('mystery', { kind: 'unrecorded' })
				],
				home
			)
		).toEqual([
			'Instances of diff delver on this machine:',
			'  default: running on port 12321, about 120 MB on disk.',
			'  fix-bar: running on port 12400, about 3 MB on disk. Run by the copy in ~/wt/fix-bar.',
			'  old: not running, about 3 MB on disk. Run by the copy in /srv/wt/old, which is no longer there.',
			'  older: not running, about 3 MB on disk. Run by the copy in /srv/wt/older, which is no longer there.',
			'  unsure: not running, about 3 MB on disk. Run by the copy in /srv/wt/unsure, which could not be checked.',
			'  mystery: not running, about 3 MB on disk. Which copy of diff delver ran it is not recorded.',
			'',
			'To remove the instances whose copy is gone, run:',
			'  diff-delver instances remove old older'
		]);
	});

	it('offers to remove one by name when no copy is gone', () => {
		expect(describeInstances([usual, named('mystery', { kind: 'unrecorded' })], home).at(-1)).toBe(
			'No instance’s copy is gone. To remove one anyway, run diff-delver instances remove <name>.'
		);
	});
});

describe('what diff-delver instances remove prints', () => {
	const pid = parseProcessId(4242);
	if (!pid.ok) throw new Error('pid');
	it.each([
		[
			{ kind: 'removed', name: name('a'), stopped: true, size: bytes(2048) },
			false,
			'Removed a: stopped its diff delver and deleted its data, about 2 KB.'
		],
		[
			{ kind: 'removed', name: name('a'), stopped: false, size: undefined },
			false,
			'Removed a: deleted its data.'
		],
		[
			{ kind: 'no-such-instance', name: name('a') },
			true,
			'There is no instance named a, so nothing was removed for it. diff-delver instances lists them.'
		],
		[
			{ kind: 'not-a-folder', name: name('a'), path: '/d/instances/a' },
			true,
			'a was not removed: /d/instances/a is a link or not a folder, so it is left alone.'
		],
		[
			{ kind: 'would-not-stop', name: name('a'), pid: pid.value },
			true,
			'a was not removed: its diff delver did not stop when asked, so its data is left as it is. End its process, number 4242, then try again.'
		],
		[
			{ kind: 'not-answering', name: name('a'), pid: pid.value },
			true,
			'a was not removed: its diff delver, process number 4242, does not answer, so its data is left as it is. If that process is a diff delver that hangs, end it, then try again.'
		]
	] as const)('says %j', (removal, failed, words) => {
		expect(removalFailed(removal)).toBe(failed);
		expect(describeRemoval(removal)).toBe(words);
	});
});
