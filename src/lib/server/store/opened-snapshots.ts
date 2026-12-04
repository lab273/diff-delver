/**
 * The trees of each snapshot opened, kept by its store, so opening it again
 * runs no git: a snapshot's id names the same two trees for as long as its ref
 * exists. `deleteSnapshot` forgets the snapshot it deletes, and
 * `collectGarbage` every snapshot of its store, so one whose ref was deleted
 * another way is looked up again once its objects may be gone. Kept by the
 * store's folder, not its `Store` object, so forgetting through any `Store` of
 * a folder forgets for all of them; and `openStore` forgets a store's
 * snapshots whenever it reads the store again. Each forgetting is counted, so
 * a lookup that one overtook keeps nothing.
 */
import type { SnapshotId } from '#lib/core/snapshot-id.tiny.ts';
import type { TreeId } from '#lib/core/tree-id.tiny.ts';
import type { Store } from './store.ts';

/** The two trees a snapshot pins. */
export interface SnapshotTrees {
	readonly base: TreeId;
	readonly head: TreeId;
}

interface Opened {
	forgettings: number;
	readonly trees: Map<SnapshotId, SnapshotTrees>;
}

const opened = new Map<string, Opened>();

function openedIn(store: Store): Opened {
	const known = opened.get(store.dir);
	if (known !== undefined) return known;
	const made: Opened = { forgettings: 0, trees: new Map() };
	opened.set(store.dir, made);
	return made;
}

/** The trees of a snapshot of the store opened before, if it is kept. */
export function keptTrees(store: Store, id: SnapshotId): SnapshotTrees | undefined {
	return opened.get(store.dir)?.trees.get(id);
}

/** A mark to take before looking a snapshot up, for `keepTrees`. */
export function forgettingMark(store: Store): number {
	return openedIn(store).forgettings;
}

/** Keeps a snapshot's trees, unless anything was forgotten since `mark` was taken. */
export function keepTrees(store: Store, id: SnapshotId, trees: SnapshotTrees, mark: number): void {
	const kept = openedIn(store);
	if (kept.forgettings === mark) kept.trees.set(id, trees);
}

/** Forgets one snapshot of the store, or, with no id, all of them. */
export function forgetTrees(store: Store, id?: SnapshotId): void {
	const kept = openedIn(store);
	kept.forgettings += 1;
	if (id === undefined) kept.trees.clear();
	else kept.trees.delete(id);
}
