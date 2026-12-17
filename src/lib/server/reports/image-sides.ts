/**
 * The sides of a file as a part shows them beside an image (DESIGN 8.4), for
 * the report service and the changes since: whether a side is a plain file,
 * and what its start says it is, read from the snapshot or given.
 */
import type { ByteSize } from '#lib/core/byte-size.tiny.ts';
import type { FileVersion } from '#lib/core/diff/file-diff.ts';
import { fileModeKind } from '#lib/core/file-mode.tiny.ts';
import { looksBinary } from '#lib/core/file-text.ts';
import type { RepoPath } from '#lib/core/repo-path.tiny.ts';
import { drawable, VECTOR_BYTES } from './vector-drawable.ts';
import {
	extensionOf,
	namedAsImage,
	imageFormatOf,
	MAX_IMAGE_SIZE
} from '#lib/core/image/image-format.ts';
import { bytesToKnowDimensions, imageDimensionsOf } from '#lib/core/image/image-dimensions.ts';
import { err, ok, type Result } from '#lib/core/result.ts';
import type { Side } from '#lib/core/side.tiny.ts';
import { readSnapshotFileStart, snapshotEntry, type Snapshot } from '../store/index.ts';
import type { ReportError } from './report-error.ts';
import type { ImageSide, ImageFile } from './service-types.ts';

/** Whether a side of a file is a file of its own, and not a link or a submodule. */
export function isPlainFile(version: FileVersion): boolean {
	const kind = fileModeKind(version.mode);
	return kind === 'regular' || kind === 'executable';
}

/**
 * A side of a file as a part shows it beside an image, read from the snapshot
 * by the path it has on that side, of which only the start is read: undefined
 * when the file does not have it; its format, its size and, when its start
 * says it, its width and height when it is an image,
 * marked when it is larger than the page shows; and what it is when it is no
 * picture.
 */
export async function imageSideOf(
	snapshot: Snapshot,
	side: Side,
	version: FileVersion | undefined
): Promise<Result<ImageSide | undefined, ReportError>> {
	if (version === undefined) return ok(undefined);
	const entry = await snapshotEntry(snapshot, side, version.path);
	if (!entry.ok) return entry;
	if (entry.value.kind !== 'file') return err({ kind: 'PathNotFound', side, path: version.path });
	const size = entry.value.size;
	if (!isPlainFile(version)) return ok({ kind: 'other', what: 'link', size });
	// Only its start: enough to know its format, or whether it is binary, and its size in pixels.
	const read = await readSnapshotFileStart(
		snapshot,
		side,
		version.path,
		previewBytes(version.path)
	);
	if (!read.ok) return read;
	return ok(imageSideFrom(version, size, read.value.start));
}

/**
 * A side of a plain file as a part shows it beside an image, from its size
 * and the start of its bytes (`bytesToKnowDimensions`): an image, marked
 * when it is larger than the page shows, or what it is when it is no picture.
 */
export function imageSideFrom(version: FileVersion, size: ByteSize, start: Uint8Array): ImageSide {
	if (!isPlainFile(version)) return { kind: 'other', what: 'link', size };
	if (extensionOf(version.path) === 'xml') {
		const preview = drawable(start, size);
		if (preview !== undefined) {
			if ('problem' in preview)
				return { kind: 'unavailable-vector', problem: preview.problem, size };
			return {
				kind: 'image',
				format: 'svg',
				drawable: true,
				size,
				dimensions: imageDimensionsOf('svg', preview.svg)
			};
		}
	}
	const format = imageFormatOf(version.path, start);
	if (format === undefined) {
		return { kind: 'other', what: looksBinary(start) ? 'binary' : 'text', size };
	}
	const dimensions = imageDimensionsOf(format, start);
	return size > MAX_IMAGE_SIZE
		? { kind: 'too-large', format, size, dimensions }
		: { kind: 'image', format, size, dimensions };
}

/** XML is only a candidate until the Android vector root is seen. */
export function mayHavePreview(path: RepoPath): boolean {
	return namedAsImage(path) || extensionOf(path) === 'xml';
}

export function previewBytes(path: RepoPath): number {
	return extensionOf(path) === 'xml' ? VECTOR_BYTES : bytesToKnowDimensions(path);
}

/** Keep the original XML exclusively in the text diff. */
export function previewImage(path: RepoPath, bytes: Uint8Array): ImageFile | undefined {
	if (extensionOf(path) === 'xml') {
		const preview = drawable(bytes);
		return preview !== undefined && 'svg' in preview
			? { format: 'svg', bytes: preview.svg }
			: undefined;
	}
	const format = imageFormatOf(path, bytes);
	return format === undefined ? undefined : { format, bytes };
}
