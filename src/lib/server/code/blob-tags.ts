/**
 * What reading a file of a snapshot found (DESIGN 8.7), by its path and
 * blob: its tags, from what was kept of the blob (`kept-code.ts`) or read now
 * in the code worker and kept. Declarations changed, the tree index and
 * going to a definition all read files this way.
 *
 * A file that is too large, looks generated or minified, or is not text, is
 * not read, as colouring leaves it plain (DESIGN 8.3); nor is one the code
 * worker could not read, and what reads it is told why: its code could not
 * be read (`failed`); reading code is off, or the grammar could not be
 * loaded, and it is tried again when next asked for (`cannot now`); the
 * code worker was busy or ended, and it is read when next asked for (`not
 * yet`); or it is not read by rule, as too large (`left out`). A file in a
 * language with no pack has no tags.
 */
import type { BlobId } from '#lib/core/blob-id.tiny.ts';
import { hasPack } from '#lib/core/code/packs.ts';
import type { CodeTags } from '#lib/core/code/tags.ts';
import { linesOf, looksBinary } from '#lib/core/file-text.ts';
import { languageOf } from '#lib/core/highlight/language.ts';
import { MOST_BYTES_TO_COLOUR, tooMuchToColour } from '#lib/core/highlight/limits.ts';
import { lineCountOf } from '#lib/core/line-count.tiny.ts';
import type { RepoPath } from '#lib/core/repo-path.tiny.ts';
import { ok } from '#lib/core/result.ts';
import { readBlobWithin, type Snapshot } from '../store/index.ts';
import type { KeptCode, ShareColours } from './kept-code.ts';

/** A file's tags, none in a language with no pack, or why it was not read. */
export type BlobTags =
	| { readonly kind: 'tags'; readonly tags: CodeTags | undefined }
	| { readonly kind: 'unread'; readonly why: 'failed' | 'cannot now' | 'not yet' | 'left out' };

/** The tags of the file at `path`, whose blob is `blob`, in `snapshot`'s store. */
export async function blobTags(
	kept: KeptCode,
	snapshot: Snapshot,
	path: RepoPath,
	blob: BlobId,
	log: (line: string) => void,
	share?: ShareColours
): Promise<BlobTags> {
	const language = languageOf(path);
	if (language === undefined || !hasPack(language)) return { kind: 'tags', tags: undefined };
	const read = await kept.tagsOf(
		blob,
		language,
		async () => {
			const found = await readBlobWithin(snapshot, blob, MOST_BYTES_TO_COLOUR);
			if (!found.ok) return found;
			if (found.value.kind !== 'read' || looksBinary(found.value.bytes)) return ok(undefined);
			const lines = linesOf(found.value.bytes);
			if (tooMuchToColour(found.value.size, lineCountOf(lines.length)) !== undefined) {
				return ok(undefined);
			}
			return ok(lines);
		},
		share
	);
	if (!read.ok) {
		const { error } = read;
		if ('kind' in error && error.kind === 'unavailable') {
			switch (error.why) {
				case 'ended':
				case 'closed':
				case 'busy':
					return { kind: 'unread', why: 'not yet' };
				case 'off':
				case 'grammar':
				case 'request':
					return { kind: 'unread', why: 'cannot now' };
				default: {
					const never: never = error;
					return never;
				}
			}
		}
		log(`diff delver could not read the code of ${path}: ${JSON.stringify(error)}`);
		return { kind: 'unread', why: 'failed' };
	}
	return read.value === undefined
		? { kind: 'unread', why: 'left out' }
		: { kind: 'tags', tags: read.value };
}
