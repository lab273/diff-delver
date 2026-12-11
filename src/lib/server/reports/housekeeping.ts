/**
 * Tidying the snapshot stores, for the report service (DESIGN 3.2, 9.1):
 * the snapshots it holds from tidying, removing those nothing refers to,
 * collecting the stores snapshots were discarded or Delves deleted from,
 * and forgetting the downloads kept for pull requests with no Delve.
 */
import { andThen, ok, type Result } from '#lib/core/result.ts';
import { reviewerMessage, type ReviewerMessage } from '#lib/core/reviewer-message.tiny.ts';
import type { SnapshotId } from '#lib/core/snapshot-id.tiny.ts';
import type { StoreId } from '#lib/core/store-id.tiny.ts';
import { timeBetween } from '#lib/core/timestamp.tiny.ts';
import { snapshotCountOf } from '#lib/core/snapshot-count.tiny.ts';
import type { PullRequestRef } from '#lib/core/github/pull-request.ts';
import { everyReport } from '../db/tables/reports.ts';
import { snapshotsInUse } from '../db/tables/revisions.ts';
import {
	forgetSnapshot,
	noticeSnapshot,
	sightingsIn
} from '../db/tables/unreferenced-snapshots.ts';
import {
	fetchKey,
	forgetPullRequestFetches,
	removeHalfKeptFetches,
	type KeptFetch
} from '../sources/github/index.ts';
import {
	collectGarbage,
	deleteSnapshot,
	describeStoreError,
	GRACE_PERIOD,
	listSnapshots,
	listStores,
	openStore,
	storesPackedSince,
	removeStaleFolders,
	type Snapshot,
	type Store,
	type StoreError
} from '../store/index.ts';
import type { DiskUsage } from './disk-usage.ts';
import type { ReportError } from './report-error.ts';
import type { ServiceContext } from './service-context.ts';
import type { Deleted, StoredSnapshot } from './service-types.ts';

/**
 * How long after the grace period a store a Delve was deleted from is
 * collected again, so that what it kept is old enough by then.
 */
const COLLECT_FREED_MARGIN_MS = 60_000;

/** What a delete says when its rows went but its snapshots could not be removed yet. */
function notFreed(error: StoreError): ReviewerMessage {
	return reviewerMessage(
		`The Delve was deleted, but the space its saved changes use could not be freed yet; diff delver frees it by itself later. What went wrong: ${describeStoreError(error)}`
	);
}

/** How `#held` names a snapshot. */
function heldKey(store: StoreId, snapshot: SnapshotId): string {
	return `${store}/${snapshot}`;
}

export class Housekeeping {
	readonly #context: ServiceContext;
	/** What each Delve takes on disk, measured again when a store is collected. */
	readonly #disk: DiskUsage;
	/** Forgets the diff kept for a snapshot that has been removed. */
	readonly #forgetDiff: (store: StoreId, snapshot: SnapshotId) => void;
	/**
	 * Snapshots taken and not yet referred to by a revision or deleted, as
	 * `store/snapshot`: the one a check keeps for the next update, and any an
	 * open, a check or an update is using. Tidying never removes them.
	 */
	readonly #held = new Set<string>();
	/** Stores snapshots were discarded from since they were last collected. */
	readonly #discarded = new Set<StoreId>();
	/**
	 * Stores a Delve was deleted from, with when, by the service's clock, to
	 * collect them again (`collectFreedStores`).
	 */
	readonly #collectAfter = new Map<StoreId, number>();

	/** Drops what was kept of the code read from blobs no store holds (`KeptCode.dropUnheld`). */
	readonly #dropUnheldCode: () => Promise<void>;

	constructor(
		context: ServiceContext,
		disk: DiskUsage,
		forgetDiff: (store: StoreId, snapshot: SnapshotId) => void,
		dropUnheldCode: () => Promise<void>
	) {
		this.#dropUnheldCode = dropUnheldCode;
		this.#context = context;
		this.#disk = disk;
		this.#forgetDiff = forgetDiff;
	}

	/** Holds a snapshot being taken or used from tidying (`#held`). */
	hold(store: StoreId, snapshot: SnapshotId): void {
		this.#held.add(heldKey(store, snapshot));
	}

	/** Lets tidying see a snapshot again: a revision now refers to it, or it is gone. */
	release(store: StoreId, snapshot: SnapshotId): void {
		this.#held.delete(heldKey(store, snapshot));
	}

	/**
	 * After a Delve's rows are deleted: removes its snapshots no other Delve
	 * uses and collects their stores, marks its stores to be measured again,
	 * and queues them to be collected again once the grace period has passed.
	 */
	async freeDeleted(
		snapshots: readonly StoredSnapshot[],
		stores: readonly StoreId[]
	): Promise<Deleted> {
		const removedSnapshots = await this.#removeSnapshots(snapshots);
		// What the other Delves of its stores share with it is theirs alone now.
		for (const store of stores) this.#disk.storeChanged(store);
		// The collection just made kept what was written within the grace
		// period, so its stores are collected again once that has passed.
		const freedBy = this.#context.clock.now() + GRACE_PERIOD + COLLECT_FREED_MARGIN_MS;
		for (const store of stores) this.#collectAfter.set(store, freedBy);
		return removedSnapshots;
	}

	/**
	 * Removes snapshots no revision refers to that have gone unreferenced for
	 * longer than the store's grace period, such as one a crash left between
	 * taking a snapshot and recording its revision, then collects the store.
	 * Never one this service holds (`#held`): the snapshot a check keeps for the
	 * next update, or one an open, a check or an update is using. The daemon
	 * calls this now and then; it returns what it removed.
	 */
	async removeUnusedSnapshots(): Promise<Result<readonly StoredSnapshot[], ReportError>> {
		const stores = await listStores(this.#context.dataDirectory);
		if (!stores.ok) return stores;
		const removed: StoredSnapshot[] = [];
		for (const store of stores.value) {
			const listed = await listSnapshots(store);
			if (!listed.ok) return listed;
			const now = this.#context.clock.now();
			const due = this.#context.db.write((q) =>
				andThen(snapshotsInUse(q), (inUse): Result<readonly SnapshotId[], ReportError> => {
					const used = new Set(inUse.filter((s) => s.store === store.id).map((s) => s.snapshot));
					for (const id of listed.value.map((s) => s.id)) {
						if (this.#held.has(heldKey(store.id, id))) used.add(id);
					}
					const present = new Set(listed.value.map((s) => s.id));
					for (const id of present) if (!used.has(id)) noticeSnapshot(q, store.id, id, now);
					return andThen(sightingsIn(q, store.id), (sightings) => {
						const old: SnapshotId[] = [];
						for (const sighting of sightings) {
							if (!present.has(sighting.snapshot) || used.has(sighting.snapshot)) {
								forgetSnapshot(q, store.id, sighting.snapshot);
							} else if (timeBetween(sighting.firstSeenAt, now) > GRACE_PERIOD) {
								old.push(sighting.snapshot);
							}
						}
						return ok(old);
					});
				})
			);
			if (!due.ok) return due;
			for (const snapshot of due.value) {
				const deleted = await deleteSnapshot(store, snapshot);
				if (!deleted.ok && deleted.error.kind !== 'SnapshotNotFound') return deleted;
				const forgotten = this.#context.db.write((q) => {
					forgetSnapshot(q, store.id, snapshot);
					return ok(undefined);
				});
				if (!forgotten.ok) return forgotten;
				removed.push({ store: store.id, snapshot });
			}
			if (due.value.length > 0) {
				const collected = await this.#collect(store);
				if (!collected.ok) return collected;
			}
		}
		return ok(removed);
	}

	/**
	 * Tidies the stores now and then (DESIGN 9.1): removes the snapshots nothing
	 * refers to (`removeUnusedSnapshots`), and collects every store this service
	 * discarded a snapshot from since the last tidy, such as one a check for
	 * changes took and did not need, so their objects do not pile up until the
	 * daemon next starts. The daemon calls it from time to time; it returns the
	 * stores it collected.
	 */
	async tidyStores(): Promise<Result<readonly StoreId[], ReportError>> {
		const removed = await this.removeUnusedSnapshots();
		if (!removed.ok) return removed;
		const collected = new Set(removed.value.map((r) => r.store));
		// Downloads kept for a pull request that has no Delve, such as one whose
		// opening failed after its fetch, and those a stopped move left half kept,
		// once a fetch under way cannot be adding one.
		const stores = await listStores(this.#context.dataDirectory);
		if (!stores.ok) return stores;
		const before = Date.now() - GRACE_PERIOD;
		for (const store of stores.value) {
			const live = new Set(this.#pullRequestsIn(store.id).map(fetchKey));
			const stray = (kept: KeptFetch): boolean => !live.has(kept.key) && kept.writtenAt < before;
			// A download under way that a stopped daemon left, in a folder of its own.
			await removeStaleFolders(store.dir, 'diff-delver-incoming-');
			// The half kept first, while their `.keep` files still name their packs.
			await removeHalfKeptFetches(store, before);
			if ((await forgetPullRequestFetches(store, stray)) > 0) this.#discarded.add(store.id);
		}
		// Taken now: a snapshot discarded while this runs is collected next time.
		const due = [...this.#discarded].filter((id) => !collected.has(id));
		this.#discarded.clear();
		for (const [i, id] of due.entries()) {
			const store = await openStore(this.#context.dataDirectory, id);
			const done = store.ok
				? await this.#collect(store.value)
				: store.error.kind === 'StoreNotFound'
					? ok(undefined)
					: store;
			if (!done.ok) {
				for (const left of due.slice(i)) this.#discarded.add(left);
				return done;
			}
			if (store.ok) collected.add(id);
		}
		return ok([...collected]);
	}

	/**
	 * Collects the stores Delves were deleted from once the store's grace
	 * period has passed since, by the service's clock, so that the objects the
	 * collection at deleting kept, as git keeps anything younger than that,
	 * are freed then, and "frees it within about an hour" is true. The daemon calls
	 * it from its repeating check; it returns the stores it collected. A store
	 * that could not be collected is tried again next time.
	 */
	async collectFreedStores(): Promise<Result<readonly StoreId[], ReportError>> {
		const now = this.#context.clock.now();
		const due = [...this.#collectAfter].filter(([, at]) => at <= now).map(([id]) => id);
		const collected: StoreId[] = [];
		for (const id of due) {
			this.#collectAfter.delete(id);
			const store = await openStore(this.#context.dataDirectory, id);
			if (!store.ok && store.error.kind === 'StoreNotFound') continue;
			const done = store.ok ? await this.#collect(store.value) : store;
			if (!done.ok) {
				// Tried again once the grace period has passed, not every few seconds.
				this.#collectAfter.set(id, now + GRACE_PERIOD);
				return done;
			}
			collected.push(id);
		}
		return ok(collected);
	}

	/**
	 * Queues for `collectFreedStores` every store a collection may have left
	 * something young in, so a Delve deleted just before the daemon last
	 * stopped is still freed within about an hour: those whose newest pack
	 * was written within the grace period, by the files' own times, each
	 * collected once that has passed. The daemon calls it once it is serving.
	 */
	async queueRecentlyPackedStores(): Promise<readonly StoreId[]> {
		const realNow = Date.now();
		const recent = await storesPackedSince(this.#context.dataDirectory, realNow - GRACE_PERIOD);
		const now = this.#context.clock.now();
		for (const [store, writtenAt] of recent) {
			const after = now + (writtenAt + GRACE_PERIOD - realNow) + COLLECT_FREED_MARGIN_MS;
			this.#collectAfter.set(store, Math.max(this.#collectAfter.get(store) ?? 0, after));
		}
		return [...recent.keys()];
	}

	/**
	 * Collects the store (`collectGarbage`), which changes its size on disk, so
	 * its figures are measured again, then drops what codebase exploration
	 * kept of blobs no store holds any more (DESIGN 9.1).
	 */
	async #collect(store: Store): Promise<Result<void, StoreError>> {
		const collected = await collectGarbage(store);
		this.#disk.storeChanged(store.id);
		await this.#dropUnheldCode();
		return collected;
	}

	/**
	 * The pull requests of the Delves whose snapshots are in `store`, whose
	 * downloads it keeps. One that cannot be read is left out, so its
	 * downloads may be forgotten, which costs only a longer download.
	 */
	#pullRequestsIn(store: StoreId): readonly PullRequestRef[] {
		const found = this.#context.db.read((q) =>
			ok(
				everyReport(q).flatMap((row) =>
					row.ok && row.value.store === store && row.value.source.kind === 'github'
						? [row.value.source.pullRequest]
						: []
				)
			)
		);
		return found.ok ? found.value : [];
	}

	/** Deletes a snapshot no revision will use, noting its store for the next tidy. */
	async discard(store: Snapshot['store'], id: SnapshotId): Promise<void> {
		this.#discarded.add(store.id);
		await deleteSnapshot(store, id);
		this.#held.delete(heldKey(store.id, id));
	}

	async #removeSnapshots(snapshots: readonly StoredSnapshot[]): Promise<Deleted> {
		const byStore = new Map<StoreId, SnapshotId[]>();
		for (const s of snapshots) byStore.set(s.store, [...(byStore.get(s.store) ?? []), s.snapshot]);
		let count = 0;
		for (const [storeId, ids] of byStore) {
			const store = await openStore(this.#context.dataDirectory, storeId);
			// A store that is gone holds nothing to remove.
			if (!store.ok && store.error.kind === 'StoreNotFound') continue;
			if (!store.ok)
				return { snapshots: snapshotCountOf(count), storeProblem: notFreed(store.error) };
			for (const id of ids) {
				this.#forgetDiff(storeId, id);
				const deleted = await deleteSnapshot(store.value, id);
				if (!deleted.ok && deleted.error.kind !== 'SnapshotNotFound') {
					return {
						snapshots: snapshotCountOf(count),
						storeProblem: notFreed(deleted.error)
					};
				}
				count += 1;
			}
			const collected = await this.#collect(store.value);
			if (!collected.ok)
				return {
					snapshots: snapshotCountOf(count),
					storeProblem: notFreed(collected.error)
				};
		}
		return { snapshots: snapshotCountOf(count), storeProblem: undefined };
	}
}
