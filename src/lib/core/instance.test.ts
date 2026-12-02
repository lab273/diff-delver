import { describe, expect, it } from 'vitest';
import { parseAbsolutePath, type AbsolutePath } from './absolute-path.tiny.ts';
import { parseInstanceName, type InstanceName } from './instance-name.tiny.ts';
import {
	DEFAULT_INSTANCE,
	describeNamedInstance,
	describeSelectionError,
	INSTANCE_VARIABLE,
	instanceAtFolder,
	instanceDataDirectory,
	instanceNameOfFolder,
	instanceWord,
	parseInstance,
	selectInstance,
	serviceUnitOf,
	type Instance,
	type SelectionFacts
} from './instance.ts';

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

describe('an instance’s name', () => {
	it('is lower-case letters, digits and hyphens, at most 32, and never default', () => {
		for (const good of ['a', 'my-copy', 'copy-2', '-', 'x'.repeat(32)]) {
			expect(parseInstanceName(good).ok).toBe(true);
		}
		for (const bad of ['', 'default', 'My-copy', 'my copy', 'my_copy', 'x'.repeat(33), 'é']) {
			expect(parseInstanceName(bad).ok).toBe(false);
		}
	});

	it('is read with default meaning the default instance', () => {
		expect(parseInstance('default')).toEqual({ ok: true, value: DEFAULT_INSTANCE });
		expect(parseInstance('mine')).toEqual({ ok: true, value: { kind: 'named', name: 'mine' } });
		expect(parseInstance('Mine').ok).toBe(false);
		expect(instanceWord(DEFAULT_INSTANCE)).toBe('default');
		expect(instanceWord({ kind: 'named', name: name('mine') })).toBe('mine');
	});
});

describe('an instance’s data folder and service', () => {
	const machine = path('/home/someone/.local/share/diff-delver');

	it('is the default data folder for the default instance, and a folder in it for a named one', () => {
		expect(instanceDataDirectory(DEFAULT_INSTANCE, machine)).toBe(machine);
		expect(instanceDataDirectory({ kind: 'named', name: name('mine') }, machine)).toBe(
			'/home/someone/.local/share/diff-delver/instances/mine'
		);
		expect(
			instanceDataDirectory(
				{ kind: 'named', name: name('mine') },
				path('C:\\Users\\someone\\AppData\\Local\\diff-delver')
			)
		).toBe('C:\\Users\\someone\\AppData\\Local\\diff-delver\\instances\\mine');
	});

	it('runs as the service diff-delver, or diff-delver and its name', () => {
		expect(serviceUnitOf(DEFAULT_INSTANCE)).toBe('diff-delver');
		expect(serviceUnitOf({ kind: 'named', name: name('mine') })).toBe('diff-delver-mine');
		expect(serviceUnitOf({ kind: 'named', name: name('x'.repeat(32)) })).toBe(
			`diff-delver-${'x'.repeat(32)}`
		);
	});
});

describe('the instance whose folder a data folder given by itself is', () => {
	const machine = path('/home/r/.local/share/diff-delver');
	it('is the default instance for the default folder, a named one for its own, and none for any other', () => {
		expect(instanceAtFolder(machine, machine)).toEqual(DEFAULT_INSTANCE);
		expect(
			instanceAtFolder(path('/home/r/.local/share/diff-delver/instances/my-copy'), machine)
		).toEqual({ kind: 'named', name: 'my-copy' });
		for (const other of [
			'/home/r/elsewhere',
			'/home/r/.local/share/diff-delver/instances',
			'/home/r/.local/share/diff-delver/instances/Not-A-Name',
			'/home/r/.local/share/diff-delver/instances/default',
			'/home/r/.local/share/diff-delver/other/my-copy',
			'/home/r/.local/share/diff-delver/instances/my-copy/deeper'
		]) {
			expect(instanceAtFolder(path(other), machine)).toBeUndefined();
		}
	});
});

describe('which instance a command uses', () => {
	const none: SelectionFacts = {
		option: undefined,
		dataDirectoryOption: undefined,
		variables: {},
		dataDirectoryVariable: 'DIFF_DELVER_DATA_DIRECTORY',
		buildDefault: undefined
	};
	const mine: Instance = { kind: 'named', name: name('mine') };

	it('is the default instance when nothing says otherwise', () => {
		expect(selectInstance(none)).toEqual({
			ok: true,
			value: { kind: 'instance', instance: DEFAULT_INSTANCE }
		});
	});

	it('is the build’s own default before that, and anything given before that', () => {
		const built = { ...none, buildDefault: name('worktree') };
		expect(selectInstance(built)).toEqual({
			ok: true,
			value: { kind: 'instance', instance: { kind: 'named', name: 'worktree' } }
		});
		expect(selectInstance({ ...built, option: DEFAULT_INSTANCE })).toEqual({
			ok: true,
			value: { kind: 'instance', instance: DEFAULT_INSTANCE }
		});
		expect(selectInstance({ ...built, variables: { [INSTANCE_VARIABLE]: 'default' } })).toEqual({
			ok: true,
			value: { kind: 'instance', instance: DEFAULT_INSTANCE }
		});
		expect(selectInstance({ ...built, dataDirectoryOption: 'data' })).toEqual({
			ok: true,
			value: { kind: 'folder', given: 'data' }
		});
		expect(
			selectInstance({ ...built, variables: { DIFF_DELVER_DATA_DIRECTORY: '/data' } })
		).toEqual({ ok: true, value: { kind: 'folder', given: '/data' } });
	});

	it('takes the command line before the environment', () => {
		expect(
			selectInstance({ ...none, option: mine, variables: { DIFF_DELVER_DATA_DIRECTORY: '/d' } })
		).toEqual({ ok: true, value: { kind: 'instance', instance: mine } });
		expect(
			selectInstance({
				...none,
				dataDirectoryOption: 'd',
				variables: { [INSTANCE_VARIABLE]: 'mine' }
			})
		).toEqual({ ok: true, value: { kind: 'folder', given: 'd' } });
		expect(selectInstance({ ...none, variables: { [INSTANCE_VARIABLE]: 'mine' } })).toEqual({
			ok: true,
			value: { kind: 'instance', instance: mine }
		});
	});

	it('refuses an instance beside a data folder, and a variable that names no instance', () => {
		const both = selectInstance({ ...none, option: mine, dataDirectoryOption: 'd' });
		expect(both).toEqual({
			ok: false,
			error: { kind: 'InstanceWithDataDirectory', from: 'options' }
		});
		const bothVariables = selectInstance({
			...none,
			variables: { [INSTANCE_VARIABLE]: 'mine', DIFF_DELVER_DATA_DIRECTORY: '/d' }
		});
		expect(bothVariables.ok ? undefined : bothVariables.error).toEqual({
			kind: 'InstanceWithDataDirectory',
			from: 'variables'
		});
		const bad = selectInstance({ ...none, variables: { [INSTANCE_VARIABLE]: 'Mine!' } });
		if (bad.ok) throw new Error('taken');
		expect(describeSelectionError(bad.error, 'DIFF_DELVER_DATA_DIRECTORY')).toBe(
			'DIFF_DELVER_INSTANCE is set to "Mine!", which is no instance’s name. An instance’s name is lower-case letters, digits and hyphens, at most 32 of them, or default for the default instance.'
		);
		if (both.ok) throw new Error('taken');
		expect(describeSelectionError(both.error, 'DIFF_DELVER_DATA_DIRECTORY')).toBe(
			'--instance and --data-directory each choose where diff delver keeps its data, so give one or the other, not both.'
		);
	});

	it('names a named instance in what the command prints', () => {
		expect(describeNamedInstance(name('mine'))).toBe(
			'Instance mine of diff delver, apart from your usual one.'
		);
	});
});

describe('the instance a worktree’s build defaults to', () => {
	it('is its folder’s name made into an instance’s name', () => {
		expect(instanceNameOfFolder('t3-40bfb7df-7728d760b03113b3')).toBe(
			't3-40bfb7df-7728d760b03113b3'
		);
		expect(instanceNameOfFolder('My Feature_Branch')).toBe('my-feature-branch');
		expect(instanceNameOfFolder('a'.repeat(40))).toBe('a'.repeat(32));
		// Never the default instance, nor none.
		expect(instanceNameOfFolder('Default')).toBe('default-copy');
		expect(instanceNameOfFolder('default')).toBe('default-copy');
		expect(instanceNameOfFolder('')).toBe('worktree');
	});
});
