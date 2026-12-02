/**
 * Instances of diff delver (DESIGN 3.3), pure: several can run on one machine,
 * each with a data folder, a daemon, a port and cookies of its own.
 *
 * - The default instance: the machine's default data folder, port 12321.
 * - A named instance (`--instance <name>`, or `DIFF_DELVER_INSTANCE`): the
 *   folder `instances/<name>` in the default one, and a port of its own from
 *   its name (`core/daemon/stable-port.ts`).
 * - A data folder given by itself (`--data-directory`, or
 *   `DIFF_DELVER_DATA_DIRECTORY`): no instance, and a free port; unless it is
 *   an instance's own folder (`instanceAtFolder`), when it is that instance.
 *
 * Which one a command uses is `selectInstance`: what the command line says
 * first, then the environment, then the build's own default (a copy being
 * worked on in a linked worktree gets an instance of its own), then the
 * default instance. `--instance` beside `--data-directory` is refused, and so
 * are both variables at once, since either would leave the other unused.
 */
import type { AbsolutePath } from './absolute-path.tiny.ts';
import { parseAbsolutePath } from './absolute-path.tiny.ts';
import { parseServiceUnit, type ServiceUnit } from './daemon/service-unit.tiny.ts';
import {
	MOST_INSTANCE_NAME_LENGTH,
	parseInstanceName,
	type InstanceName
} from './instance-name.tiny.ts';
import { err, ok, type Result } from './result.ts';

export type Instance =
	{ readonly kind: 'default' } | { readonly kind: 'named'; readonly name: InstanceName };

export const DEFAULT_INSTANCE: Instance = { kind: 'default' };

/** The word for the default instance, as `--instance default`. */
export const DEFAULT_INSTANCE_WORD = 'default';

/** The environment variable that names the instance, when `--instance` is not given. */
export const INSTANCE_VARIABLE = 'DIFF_DELVER_INSTANCE';

/** The folder of the default data folder that holds the named instances' data folders. */
export const INSTANCES_FOLDER = 'instances';

export interface InvalidInstance {
	readonly kind: 'InvalidInstance';
	readonly given: string;
}

/** An instance as given: `default`, or a name. */
export function parseInstance(given: string): Result<Instance, InvalidInstance> {
	if (given === DEFAULT_INSTANCE_WORD) return ok(DEFAULT_INSTANCE);
	const name = parseInstanceName(given);
	return name.ok
		? ok({ kind: 'named', name: name.value })
		: err({ kind: 'InvalidInstance', given });
}

/** The instance as `--instance` takes it. */
export function instanceWord(instance: Instance): string {
	return instance.kind === 'default' ? DEFAULT_INSTANCE_WORD : instance.name;
}

/** The name of a named instance, or undefined for the default one. */
export function nameOf(instance: Instance): InstanceName | undefined {
	return instance.kind === 'named' ? instance.name : undefined;
}

/** The data folder of an instance, from the machine's default one. */
export function instanceDataDirectory(
	instance: Instance,
	machineDefault: AbsolutePath
): AbsolutePath {
	if (instance.kind === 'default') return machineDefault;
	const separator = machineDefault.includes('/') ? '/' : '\\';
	const base = machineDefault.endsWith(separator) ? machineDefault.slice(0, -1) : machineDefault;
	const joined = parseAbsolutePath([base, INSTANCES_FOLDER, instance.name].join(separator));
	if (!joined.ok) throw new Error(`Not absolute: ${base}`);
	return joined.value;
}

/**
 * The instance whose data folder `folder` is, for a data folder given by
 * itself: the machine's default folder is the default instance's, and a
 * folder of its `instances` folder named as an instance is that named
 * instance's. Both paths are compared as given, so the caller resolves links
 * first. Undefined for any other folder, which is no instance's.
 */
export function instanceAtFolder(
	folder: AbsolutePath,
	machineDefault: AbsolutePath
): Instance | undefined {
	if (folder === machineDefault) return DEFAULT_INSTANCE;
	const separator = machineDefault.includes('/') ? '/' : '\\';
	const last = folder.lastIndexOf(separator);
	const name = parseInstanceName(folder.slice(last + 1));
	if (!name.ok) return undefined;
	const named: Instance = { kind: 'named', name: name.value };
	return instanceDataDirectory(named, machineDefault) === folder ? named : undefined;
}

/** The systemd user service an instance's daemon runs as: `diff-delver`, or `diff-delver-<name>`. */
export function serviceUnitOf(instance: Instance): ServiceUnit {
	const unit = parseServiceUnit(
		instance.kind === 'default' ? 'diff-delver' : `diff-delver-${instance.name}`
	);
	if (!unit.ok) throw new Error(`No service is named ${unit.error.text}.`);
	return unit.value;
}

/** Which data folder a command uses: an instance's, or one given by itself, as given. */
export type Selection =
	| { readonly kind: 'instance'; readonly instance: Instance }
	| { readonly kind: 'folder'; readonly given: string };

export type SelectionError =
	| { readonly kind: 'InstanceWithDataDirectory'; readonly from: 'options' | 'variables' }
	| { readonly kind: 'InvalidInstanceVariable'; readonly given: string };

export interface SelectionFacts {
	/** `--instance`, read by the command line. */
	readonly option: Instance | undefined;
	/** `--data-directory`, as given. */
	readonly dataDirectoryOption: string | undefined;
	readonly variables: Readonly<Record<string, string | undefined>>;
	/** The variable that names the data folder. */
	readonly dataDirectoryVariable: string;
	/** The instance the build defaults to, when it is not the default one. */
	readonly buildDefault: InstanceName | undefined;
}

function given(value: string | undefined): string | undefined {
	return value === undefined || value === '' ? undefined : value;
}

export function selectInstance(facts: SelectionFacts): Result<Selection, SelectionError> {
	const folderOption = given(facts.dataDirectoryOption);
	if (facts.option !== undefined && folderOption !== undefined) {
		return err({ kind: 'InstanceWithDataDirectory', from: 'options' });
	}
	if (facts.option !== undefined) return ok({ kind: 'instance', instance: facts.option });
	if (folderOption !== undefined) return ok({ kind: 'folder', given: folderOption });
	const instanceVariable = given(facts.variables[INSTANCE_VARIABLE]);
	const folderVariable = given(facts.variables[facts.dataDirectoryVariable]);
	if (instanceVariable !== undefined && folderVariable !== undefined) {
		return err({ kind: 'InstanceWithDataDirectory', from: 'variables' });
	}
	if (instanceVariable !== undefined) {
		const instance = parseInstance(instanceVariable);
		return instance.ok
			? ok({ kind: 'instance', instance: instance.value })
			: err({ kind: 'InvalidInstanceVariable', given: instanceVariable });
	}
	if (folderVariable !== undefined) return ok({ kind: 'folder', given: folderVariable });
	return ok({
		kind: 'instance',
		instance:
			facts.buildDefault === undefined
				? DEFAULT_INSTANCE
				: { kind: 'named', name: facts.buildDefault }
	});
}

/** What a name for an instance may be, said after a name that is not one. */
export const INSTANCE_NAMES =
	'An instance’s name is lower-case letters, digits and hyphens, at most 32 of them, or default for the default instance.';

export function describeSelectionError(
	error: SelectionError,
	dataDirectoryVariable: string
): string {
	switch (error.kind) {
		case 'InstanceWithDataDirectory':
			return error.from === 'options'
				? '--instance and --data-directory each choose where diff delver keeps its data, so give one or the other, not both.'
				: `${INSTANCE_VARIABLE} and ${dataDirectoryVariable} are both set, and each chooses where diff delver keeps its data. Unset one of them, then try again.`;
		case 'InvalidInstanceVariable':
			return `${INSTANCE_VARIABLE} is set to "${error.given}", which is no instance’s name. ${INSTANCE_NAMES}`;
	}
}

/**
 * The instance a build made in a linked worktree of diff delver (a git
 * worktree or a jj workspace) defaults to, from the worktree's folder name:
 * lower-cased, every other character a hyphen, cut to 32. Never the default
 * instance, so a worktree never shares the person's own diff delver: a folder
 * named `default` is `default-copy`, and one with nothing left is `worktree`.
 */
export function instanceNameOfFolder(folder: string): InstanceName {
	const made = folder
		.toLowerCase()
		.replace(/[^a-z0-9-]/g, '-')
		.slice(0, MOST_INSTANCE_NAME_LENGTH);
	const name = parseInstanceName(
		made === '' ? 'worktree' : made === DEFAULT_INSTANCE_WORD ? 'default-copy' : made
	);
	if (!name.ok) throw new Error(`No instance is named ${name.error.given}.`);
	return name.value;
}

/** What the command prints first when it uses a named instance, so the person knows which diff delver answered. */
export function describeNamedInstance(name: InstanceName): string {
	return `Instance ${name} of diff delver, apart from your usual one.`;
}
