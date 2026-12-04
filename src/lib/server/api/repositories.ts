/**
 * The repositories of the diffs listed, for "Choose commits or a branch": each
 * once, with whether its folder is still there, so a page never offers a link
 * to a folder that has been moved or deleted.
 *
 * A folder on a network mount that has stopped answering would hold the list
 * up for as long as the mount hangs, so each check is given
 * `FOLDER_CHECK_MS`: a folder that has not answered by then counts as there,
 * and its link leads to the choose page, which says what is wrong if it
 * cannot read it. A check still under way is shared by the next list rather
 * than started again, so a hung folder holds one of Node's file threads, not
 * one for every list, and a list that comes once one list has waited the
 * whole time for it does not wait again.
 */
import { stat } from 'node:fs/promises';
import type { ListedDiff, ListedRepository } from '#lib/api/schemas.ts';
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import { knownRepositories, type KnownRepository } from '#lib/core/reports/switch-delves.ts';

/** How long the list waits for one folder before it counts it as there. */
export const FOLDER_CHECK_MS = 1_000;

/** Whether a path is a folder, as it answers. */
export type FolderCheck = (path: AbsolutePath) => Promise<boolean>;

async function isFolder(path: AbsolutePath): Promise<boolean> {
	try {
		return (await stat(path)).isDirectory();
	} catch {
		return false;
	}
}

/**
 * A folder's check while it is under way, and whether a list has already given
 * up waiting on it. Kept for the whole process, not for one daemon, since
 * whether a path answers is a fact of the machine, as the store locks are.
 */
interface Check {
	readonly answer: Promise<boolean>;
	overdue: boolean;
}

const underWay = new Map<string, Check>();

function shared(path: AbsolutePath, check: FolderCheck): Check {
	const going = underWay.get(path);
	if (going !== undefined) return going;
	const started: Check = {
		answer: check(path).finally(() => underWay.delete(path)),
		overdue: false
	};
	underWay.set(path, started);
	return started;
}

/** The check's answer, or `true` once `ms` has passed, or at once when a list already waited that long. */
function within(going: Check, ms: number): Promise<boolean> {
	if (going.overdue) return Promise.resolve(true);
	let timer: ReturnType<typeof setTimeout> | undefined;
	const late = new Promise<boolean>((resolve) => {
		timer = setTimeout(() => {
			going.overdue = true;
			resolve(true);
		}, ms);
	});
	return Promise.race([going.answer, late]).finally(() => {
		clearTimeout(timer);
	});
}

export function listedRepositories(diffs: readonly ListedDiff[]): Promise<ListedRepository[]> {
	return withFolders(knownRepositories(diffs.filter((diff) => diff.kind === 'diff')));
}

/** Each repository with whether its folder is there, or did not answer within `waitMs`. */
export function withFolders(
	known: readonly KnownRepository[],
	{ check = isFolder, waitMs = FOLDER_CHECK_MS }: { check?: FolderCheck; waitMs?: number } = {}
): Promise<ListedRepository[]> {
	return Promise.all(
		known.map(async (repository) => ({
			...repository,
			there: await within(shared(repository.directory, check), waitMs)
		}))
	);
}
