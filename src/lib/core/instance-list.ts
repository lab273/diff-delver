/**
 * Listing the instances of diff delver on this machine, and removing named
 * ones (DESIGN 3.3), pure: which copy of diff delver a daemon was run by, from
 * the file it was run by; which instances count as gone, their copy's folder
 * no longer there; and what `diff-delver instances` and `instances remove`
 * print.
 *
 * An instance with no record of its copy, as one an earlier diff delver
 * made, is never called gone: nothing says its copy is.
 */
import type { AbsolutePath } from './absolute-path.tiny.ts';
import { parseAbsolutePath } from './absolute-path.tiny.ts';
import { folderInWords } from './agent-setup/shell-words.ts';
import type { ByteSize } from './byte-size.tiny.ts';
import type { InstanceName } from './instance-name.tiny.ts';
import type { PortNumber } from './port-number.tiny.ts';
import type { ProcessId } from './process-id.tiny.ts';
import { describeByteSize } from './viewer/words.ts';

/** What the command that lists the instances is called, as messages name it. */
export const INSTANCES_COMMAND = 'diff-delver instances';

/** The words that remove named instances, before their names. */
export const REMOVE_INSTANCES_COMMAND = `${INSTANCES_COMMAND} remove`;

/**
 * The folder of the copy of diff delver a command was run by, from the file
 * it was run by: `<copy>/bin/diff-delver.js`, as `node bin/diff-delver.js`
 * and the installed command run it, or the build's own
 * `<copy>/build/cli/diff-delver.js`. Undefined for any other file, which says
 * nothing of a copy.
 */
export function copyFolderOf(entry: AbsolutePath): AbsolutePath | undefined {
	const parts = entry.split('/');
	const [file, parent, grandparent] = [parts.at(-1), parts.at(-2), parts.at(-3)];
	if (file !== 'diff-delver.js') return undefined;
	const depth = parent === 'bin' ? 2 : parent === 'cli' && grandparent === 'build' ? 3 : 0;
	if (depth === 0) return undefined;
	const folder = parts.slice(0, -depth).join('/');
	const parsed = parseAbsolutePath(folder === '' ? '/' : folder);
	return parsed.ok ? parsed.value : undefined;
}

/** What an instance's data folder records of the copy that last ran its daemon. */
export type CopyOfInstance =
	/** Nothing recorded, as by a diff delver from before it was, or a record that cannot be read. */
	| { readonly kind: 'unrecorded' }
	/** The copy's folder, and whether it is still there: undefined when that could not be told. */
	| {
			readonly kind: 'recorded';
			readonly folder: AbsolutePath;
			readonly there: boolean | undefined;
	  };

/**
 * Its daemon: answering at a port; its process there but not answering, as a
 * daemon that hangs or is still starting, or a process id given since to
 * another program; or none.
 */
export type InstanceDaemon =
	| { readonly kind: 'running'; readonly port: PortNumber }
	| { readonly kind: 'not-answering'; readonly pid: ProcessId }
	| { readonly kind: 'none' };

export interface ListedInstance {
	/** Undefined for the default instance. */
	readonly name: InstanceName | undefined;
	readonly daemon: InstanceDaemon;
	/** About what its data folder takes on disk, or undefined when it has none yet. */
	readonly size: ByteSize | undefined;
	/** Which copy ran it; only a named instance has one. */
	readonly copy: CopyOfInstance | undefined;
}

/** Whether an instance's copy is gone: recorded, and its folder no longer there. */
export function copyIsGone(instance: ListedInstance): boolean {
	return (
		instance.name !== undefined &&
		instance.copy?.kind === 'recorded' &&
		instance.copy.there === false
	);
}

function describeCopy(copy: CopyOfInstance | undefined, home: AbsolutePath | undefined): string {
	if (copy === undefined) return '';
	if (copy.kind === 'unrecorded') return ' Which copy of diff delver ran it is not recorded.';
	const folder = folderInWords(copy.folder, home);
	switch (copy.there) {
		case true:
			return ` Run by the copy in ${folder}.`;
		case false:
			return ` Run by the copy in ${folder}, which is no longer there.`;
		case undefined:
			return ` Run by the copy in ${folder}, which could not be checked.`;
	}
}

/** Below this, as an empty folder takes, a folder's size is said as almost nothing. */
const ALMOST_NOTHING = 1024;

function describeDaemon(daemon: InstanceDaemon): string {
	switch (daemon.kind) {
		case 'running':
			return `running on port ${String(daemon.port)}`;
		case 'not-answering':
			return `its process, number ${String(daemon.pid)}, is there but does not answer`;
		case 'none':
			return 'not running';
	}
}

function describeOne(instance: ListedInstance, home: AbsolutePath | undefined): string {
	const running = describeDaemon(instance.daemon);
	const size =
		instance.size === undefined
			? 'nothing on disk yet'
			: instance.size < ALMOST_NOTHING
				? 'almost nothing on disk'
				: `about ${describeByteSize(instance.size)} on disk`;
	return `  ${instance.name ?? 'default'}: ${running}, ${size}.${describeCopy(instance.copy, home)}`;
}

/**
 * What `diff-delver instances` prints: the default instance first, then the
 * named ones as given, then how to remove those whose copy is gone, as one
 * command to copy.
 */
export function describeInstances(
	instances: readonly ListedInstance[],
	home: AbsolutePath | undefined
): string[] {
	const lines = ['Instances of diff delver on this machine:'];
	for (const instance of instances) lines.push(describeOne(instance, home));
	const named = instances.filter((instance) => instance.name !== undefined);
	if (named.length === 0) {
		lines.push('', 'There are no other instances.');
		return lines;
	}
	const gone = named.flatMap((instance) =>
		copyIsGone(instance) && instance.name !== undefined ? [instance.name] : []
	);
	lines.push('');
	if (gone.length === 0) {
		lines.push(
			`No instance’s copy is gone. To remove one anyway, run ${REMOVE_INSTANCES_COMMAND} <name>.`
		);
	} else {
		lines.push(
			gone.length === 1
				? 'To remove the instance whose copy is gone, run:'
				: 'To remove the instances whose copy is gone, run:',
			`  ${REMOVE_INSTANCES_COMMAND} ${gone.join(' ')}`
		);
	}
	return lines;
}

/** What became of removing one named instance. */
export type Removal =
	/** Its daemon stopped, if one ran, and its data folder deleted, which took about `size`. */
	| {
			readonly kind: 'removed';
			readonly name: InstanceName;
			readonly stopped: boolean;
			readonly size: ByteSize | undefined;
	  }
	/** There is no folder of that name among the instances. */
	| { readonly kind: 'no-such-instance'; readonly name: InstanceName }
	/** Its entry, or the folder of instances, is a link or no folder, so it is left alone. */
	| { readonly kind: 'not-a-folder'; readonly name: InstanceName; readonly path: string }
	| { readonly kind: 'would-not-stop'; readonly name: InstanceName; readonly pid: ProcessId }
	/**
	 * Its lockfile names a process that is there but does not answer, so it is
	 * not asked to stop, nor taken for gone, and its folder is left alone.
	 */
	| { readonly kind: 'not-answering'; readonly name: InstanceName; readonly pid: ProcessId }
	/** Its daemon was stopped, if one ran, but its folder could not be deleted. */
	| {
			readonly kind: 'not-deleted';
			readonly name: InstanceName;
			readonly path: string;
			readonly reason: string;
	  };

export function removalFailed(removal: Removal): boolean {
	return removal.kind !== 'removed';
}

/** What `diff-delver instances remove` prints for one name. */
export function describeRemoval(removal: Removal): string {
	const { name } = removal;
	switch (removal.kind) {
		case 'removed': {
			const size = removal.size === undefined ? '' : `, about ${describeByteSize(removal.size)}`;
			return removal.stopped
				? `Removed ${name}: stopped its diff delver and deleted its data${size}.`
				: `Removed ${name}: deleted its data${size}.`;
		}
		case 'no-such-instance':
			return `There is no instance named ${name}, so nothing was removed for it. ${INSTANCES_COMMAND} lists them.`;
		case 'not-a-folder':
			return `${name} was not removed: ${removal.path} is a link or not a folder, so it is left alone.`;
		case 'would-not-stop':
			return `${name} was not removed: its diff delver did not stop when asked, so its data is left as it is. End its process, number ${String(removal.pid)}, then try again.`;
		case 'not-answering':
			return `${name} was not removed: its diff delver, process number ${String(removal.pid)}, does not answer, so its data is left as it is. If that process is a diff delver that hangs, end it, then try again.`;
		case 'not-deleted':
			return `${name}’s diff delver is not running, but its data could not be deleted (${removal.reason}). Delete ${removal.path} yourself.`;
	}
}
