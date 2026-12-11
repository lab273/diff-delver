/**
 * Which of some blobs any store of the data folder holds, by asking each
 * store's git once (`cat-file --batch-check`): for dropping what codebase
 * exploration kept of blobs no store holds any more (DESIGN 9.1). A blob
 * that a store holds as some other kind of object is not held.
 */
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import { parseBlobId, type BlobId } from '#lib/core/blob-id.tiny.ts';
import { ok, type Result } from '#lib/core/result.ts';
import { runGit } from '../git/run-git.ts';
import { listStores } from './store.ts';
import type { StoreError } from './store-error.ts';

export async function blobsHeld(
	dataDirectory: AbsolutePath,
	blobs: readonly BlobId[]
): Promise<Result<ReadonlySet<BlobId>, StoreError>> {
	const held = new Set<BlobId>();
	if (blobs.length === 0) return ok(held);
	const stores = await listStores(dataDirectory);
	if (!stores.ok) return stores;
	for (const store of stores.value) {
		const asked = blobs.filter((blob) => !held.has(blob));
		if (asked.length === 0) break;
		const checked = await runGit({
			cwd: store.dir,
			args: ['cat-file', '--batch-check=%(objectname) %(objecttype)'],
			input: `${asked.join('\n')}\n`
		});
		if (!checked.ok) return checked;
		for (const line of checked.value.stdout.toString('latin1').split('\n')) {
			const [id, type] = line.split(' ');
			const blob = parseBlobId(id ?? '');
			if (blob.ok && type === 'blob') held.add(blob.value);
		}
	}
	return ok(held);
}
