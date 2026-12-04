/**
 * What a store's objects take on disk (DESIGN 9.1): each Delve's figures,
 * from the objects its snapshots reach and their sizes on disk, and the
 * store's whole size. Each git call holds the store shared, so a collection
 * waits for it, and stops git when `stop` fires; between two calls the store
 * may be collected, which only makes an estimate a little off.
 */
import { parseByteSize, type ByteSize } from '#lib/core/byte-size.tiny.ts';
import {
	DelveReach,
	NO_DISK_USAGE,
	type DelveDiskUsage
} from '#lib/core/disk-usage/delve-sizes.ts';
import { parseObjectId } from '#lib/core/object-id.tiny.ts';
import { err, ok, type Result } from '#lib/core/result.ts';
import type { SnapshotId } from '#lib/core/snapshot-id.tiny.ts';
import { runGit, runGitText } from '../git/run-git.ts';
import { SNAPSHOT_REFS } from './snapshots.ts';
import type { Store } from './store.ts';
import type { StoreError } from './store-error.ts';
import { withStoreLock } from './store-lock.ts';

function bytes(store: Store, value: number, what: string): Result<ByteSize, StoreError> {
	const size = parseByteSize(value);
	return size.ok
		? size
		: err({ kind: 'StoreDamaged', store: store.id, detail: `git gave no size for ${what}` });
}

const zero = NO_DISK_USAGE.own;

/**
 * What each Delve's snapshots take on disk in the store
 * (`#lib/core/disk-usage/delve-sizes.ts`). git lists what each Delve's
 * snapshots reach, one call per Delve, then gives the size on disk of every
 * object any of them reaches, in one more: N+1 calls for N Delves, each
 * walking only what that Delve reaches. A Delve alone in its store has git
 * add up its reach itself, in one call. The sizes are of a loose object's
 * file, or its entry in a pack, which for an object stored as a delta
 * against another is the delta's size. A snapshot gone meanwhile reaches
 * nothing, and an object missing from the store counts nothing, so one
 * damaged object never stops the rest being measured. The store is held
 * shared for each call alone, not between them, so a collection, and every
 * read queued behind it, waits for one call at most, never for the whole
 * measurement; an object collected meanwhile only counts nothing.
 */
export function delveDiskUsage<Delve>(
	store: Store,
	snapshotsOf: ReadonlyMap<Delve, readonly SnapshotId[]>,
	stop?: AbortSignal
): Promise<Result<ReadonlyMap<Delve, DelveDiskUsage>, StoreError>> {
	const stopWhen = stop === undefined ? {} : { stopWhen: stop };
	const tipsOf = (snapshots: readonly SnapshotId[]): string =>
		snapshots.map((id) => `${SNAPSHOT_REFS}${id}\n`).join('');
	const held = <T>(work: () => Promise<T>): Promise<T> => withStoreLock(store.dir, 'shared', work);
	return (async () => {
		const [only, ...others] = snapshotsOf;
		if (only === undefined) return ok(new Map());
		if (others.length === 0) {
			const [delve, snapshots] = only;
			if (snapshots.length === 0) return ok(new Map([[delve, NO_DISK_USAGE]]));
			const measured = await held(() =>
				runGitText({
					cwd: store.dir,
					args: [
						'rev-list',
						'--objects',
						'--no-walk',
						'--disk-usage',
						'--ignore-missing',
						'--missing=allow-any',
						'--stdin'
					],
					input: tipsOf(snapshots),
					...stopWhen
				})
			);
			if (!measured.ok) return measured;
			const size = bytes(store, Number(measured.value.trim()), 'its objects');
			return size.ok ? ok(new Map([[delve, { own: size.value, shared: zero }]])) : size;
		}
		const reach = new DelveReach(snapshotsOf.keys());
		for (const [delve, snapshots] of snapshotsOf) {
			if (snapshots.length === 0) continue;
			const lines = new LineReader();
			let unreadable: string | undefined;
			const listed = await held(() =>
				runGit({
					cwd: store.dir,
					args: [
						'rev-list',
						'--objects',
						'--no-object-names',
						'--no-walk',
						'--ignore-missing',
						'--missing=allow-any',
						'--stdin'
					],
					input: tipsOf(snapshots),
					discardOutput: true,
					enough: (chunk) => {
						lines.read(chunk, (line) => {
							const id = parseObjectId(line);
							if (id.ok) reach.reaches(delve, id.value);
							else unreadable ??= line;
						});
						return false;
					},
					...stopWhen
				})
			);
			if (!listed.ok) return listed;
			lines.end((line) => (unreadable ??= line));
			if (unreadable !== undefined) return damaged(store, `an object listed as ${unreadable}`);
		}
		const ids = [...reach.objects()];
		if (ids.length === 0) return ok(reach.figures());
		const lines = new LineReader();
		let unreadable: string | undefined;
		const sized = await held(() =>
			runGit({
				cwd: store.dir,
				args: ['cat-file', '--batch-check=%(objectname) %(objectsize:disk)', '--buffer'],
				input: `${ids.join('\n')}\n`,
				discardOutput: true,
				enough: (chunk) => {
					lines.read(chunk, (line) => {
						const [name = '', size = ''] = line.split(' ');
						// An object missing from the store is said as `<id> missing`, and counts nothing.
						if (size === 'missing') return;
						const id = parseObjectId(name);
						const onDisk = parseByteSize(Number(size));
						if (id.ok && size !== '' && onDisk.ok) reach.count(id.value, onDisk.value);
						else unreadable ??= line;
					});
					return false;
				},
				...stopWhen
			})
		);
		if (!sized.ok) return sized;
		lines.end((line) => (unreadable ??= line));
		if (unreadable !== undefined) return damaged(store, `a size given as ${unreadable}`);
		return ok(reach.figures());
	})();
}

/**
 * Splits git's output into lines as it comes, keeping only the part of a
 * line a piece ended in. Object ids and sizes are ASCII, so any character
 * that is not reads as a line that is not an id.
 */
class LineReader {
	#rest = '';

	read(chunk: Buffer, line: (text: string) => void): void {
		const text = this.#rest + chunk.toString('latin1');
		let start = 0;
		for (let end = text.indexOf('\n'); end !== -1; end = text.indexOf('\n', start)) {
			line(text.slice(start, end));
			start = end + 1;
		}
		this.#rest = text.slice(start);
	}

	/** What was left after the last line break, which git never leaves. */
	end(line: (text: string) => void): void {
		if (this.#rest !== '') line(this.#rest);
		this.#rest = '';
	}
}

function damaged(store: Store, what: string): Result<never, StoreError> {
	return err({ kind: 'StoreDamaged', store: store.id, detail: `git gave ${what}` });
}

/**
 * The store's size on disk, as git counts it: its loose objects, its packs
 * and what is left over in its pack folder.
 */
export function storeSizeOnDisk(
	store: Store,
	stop?: AbortSignal
): Promise<Result<ByteSize, StoreError>> {
	return withStoreLock(store.dir, 'shared', async () => {
		const counted = await runGitText({
			cwd: store.dir,
			args: ['count-objects', '-v'],
			...(stop === undefined ? {} : { stopWhen: stop })
		});
		if (!counted.ok) return counted;
		let kib = 0;
		for (const line of counted.value.split('\n')) {
			const [name = '', value = ''] = line.split(': ');
			if (name === 'size' || name === 'size-pack' || name === 'size-garbage') kib += Number(value);
		}
		return bytes(store, kib * 1024, 'the store');
	});
}
