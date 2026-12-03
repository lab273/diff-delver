/**
 * `diff-delver instances` and `diff-delver instances remove <name>...`
 * (DESIGN 3.3): the instances of this machine's default data folder, read
 * without starting any daemon, and named ones removed, each daemon stopped
 * first as `diff-delver stop` stops it, through the launcher, and only then
 * its folder deleted. Nothing outside `instances/<name>` is ever deleted: a
 * name is an instance's name, which has no `/` or `..`, and an entry, or a
 * folder of instances, that is a link is left alone. The words are
 * `core/instance-list.ts`'s.
 */
import { lstat, readdir, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import { parseByteSize, type ByteSize } from '#lib/core/byte-size.tiny.ts';
import { INSTANCES_FOLDER, instanceDataDirectory, type Instance } from '#lib/core/instance.ts';
import type {
	CopyOfInstance,
	InstanceDaemon,
	ListedInstance,
	Removal
} from '#lib/core/instance-list.ts';
import { parseInstanceName, type InstanceName } from '#lib/core/instance-name.tiny.ts';
import { stopDaemon } from '../daemon/launcher.ts';
import { readLockfile } from '../daemon/lockfile.ts';
import { probeLock, processExists } from '../daemon/probe.ts';
import { readCopyRecord } from '../daemon/copy-record.ts';

function errorCode(error: unknown): string | undefined {
	return error instanceof Error && 'code' in error && typeof error.code === 'string'
		? error.code
		: undefined;
}

/**
 * About what a folder takes on disk, by the blocks of every file in it, links
 * counted as themselves and never followed; `skip` names an entry of the top
 * folder left out. Undefined when there is no folder; what cannot be read
 * counts nothing.
 */
async function sizeOnDisk(folder: string, skip?: string): Promise<ByteSize | undefined> {
	let total = 0;
	const walk = async (path: string, top: boolean): Promise<void> => {
		let entries;
		try {
			entries = await readdir(path, { withFileTypes: true });
		} catch {
			return;
		}
		await Promise.all(
			entries.map(async (entry) => {
				if (top && entry.name === skip) return;
				const inside = join(path, entry.name);
				try {
					const found = await lstat(inside);
					total += found.blocks * 512;
				} catch {
					return;
				}
				if (entry.isDirectory()) await walk(inside, false);
			})
		);
	};
	try {
		// The top folder is followed when it is a link, as a default data folder may be.
		const found = await stat(folder);
		if (!found.isDirectory()) return undefined;
		total += found.blocks * 512;
	} catch {
		return undefined;
	}
	await walk(folder, true);
	const size = parseByteSize(total);
	return size.ok ? size.value : undefined;
}

/**
 * The daemon of a data folder, never starting one: one whose process exists
 * but does not answer is never taken for none, as `tailscale off` never takes
 * it for gone, so its folder is not deleted under it.
 */
async function daemonOf(dataDirectory: AbsolutePath): Promise<InstanceDaemon> {
	let content;
	try {
		content = await readLockfile(dataDirectory);
	} catch {
		return { kind: 'none' };
	}
	if (content.kind !== 'lock') return { kind: 'none' };
	if ((await probeLock(content.lock)).kind === 'answering')
		return { kind: 'running', port: content.lock.port };
	return processExists(content.lock.pid)
		? { kind: 'not-answering', pid: content.lock.pid }
		: { kind: 'none' };
}

async function copyOfInstance(dataDirectory: AbsolutePath): Promise<CopyOfInstance> {
	const folder = await readCopyRecord(dataDirectory);
	if (folder === undefined) return { kind: 'unrecorded' };
	try {
		await stat(folder);
		return { kind: 'recorded', folder, there: true };
	} catch (error) {
		const code = errorCode(error);
		const gone = code === 'ENOENT' || code === 'ENOTDIR';
		return { kind: 'recorded', folder, there: gone ? false : undefined };
	}
}

/** The names of the folders of named instances, links and anything else left out, in order. */
async function namedInstances(machine: AbsolutePath): Promise<InstanceName[]> {
	let entries;
	try {
		entries = await readdir(join(machine, INSTANCES_FOLDER), { withFileTypes: true });
	} catch {
		return [];
	}
	return entries
		.filter((entry) => entry.isDirectory())
		.flatMap((entry) => {
			const name = parseInstanceName(entry.name);
			return name.ok ? [name.value] : [];
		})
		.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Every instance of the machine's default data folder `machine`: the default one first. */
export async function listInstances(machine: AbsolutePath): Promise<ListedInstance[]> {
	const usual = (async (): Promise<ListedInstance> => ({
		name: undefined,
		daemon: await daemonOf(machine),
		size: await sizeOnDisk(machine, INSTANCES_FOLDER),
		copy: undefined
	}))();
	const named = (await namedInstances(machine)).map(async (name): Promise<ListedInstance> => {
		const folder = instanceDataDirectory({ kind: 'named', name }, machine);
		const [daemon, size, copy] = await Promise.all([
			daemonOf(folder),
			sizeOnDisk(folder),
			copyOfInstance(folder)
		]);
		return { name, daemon, size, copy };
	});
	return Promise.all([usual, ...named]);
}

/** Whether `path` is a folder itself, not a link to one; undefined when there is nothing there. */
async function folderKind(path: string): Promise<'folder' | 'other' | undefined> {
	try {
		return (await lstat(path)).isDirectory() ? 'folder' : 'other';
	} catch (error) {
		const code = errorCode(error);
		if (code === 'ENOENT' || code === 'ENOTDIR') return undefined;
		return 'other';
	}
}

/** Removes one named instance of `machine`: stops its daemon, then deletes its folder. */
export async function removeInstance(machine: AbsolutePath, name: InstanceName): Promise<Removal> {
	const instances = join(machine, INSTANCES_FOLDER);
	const instance: Instance = { kind: 'named', name };
	const folder = instanceDataDirectory(instance, machine);
	const parent = await folderKind(instances);
	if (parent === undefined) return { kind: 'no-such-instance', name };
	if (parent === 'other') return { kind: 'not-a-folder', name, path: instances };
	const own = await folderKind(folder);
	if (own === undefined) return { kind: 'no-such-instance', name };
	if (own === 'other') return { kind: 'not-a-folder', name, path: folder };
	const daemon = await daemonOf(folder);
	if (daemon.kind === 'not-answering') return { kind: 'not-answering', name, pid: daemon.pid };
	const stopped = await stopDaemon(folder);
	if (stopped.kind === 'would-not-stop') return { kind: 'would-not-stop', name, pid: stopped.pid };
	const size = await sizeOnDisk(folder);
	try {
		// Removes links inside it as links, never what they point at.
		await rm(folder, { recursive: true, force: true });
	} catch (error) {
		return {
			kind: 'not-deleted',
			name,
			path: folder,
			reason: error instanceof Error ? error.message : String(error)
		};
	}
	return { kind: 'removed', name, stopped: stopped.kind === 'stopped', size };
}
