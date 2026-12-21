/**
 * Colouring code by language, for the report service (DESIGN 8.3): lines of
 * a file of a revision, or of the changes since, and the fenced code blocks
 * of a Markdown file drawn rendered, read from the snapshot and coloured by
 * the code or highlighting worker, with the colours kept by
 * blob and language for the daemon's life (`file-colours.ts`).
 */
import { hasTreeColours } from '../code/tree-colours.ts';
import { Buffer } from 'node:buffer';
import { MOST_BYTES_TO_COLOUR } from '#lib/core/highlight/limits.ts';
import { parseByteSize, type ByteSize } from '#lib/core/byte-size.tiny.ts';
import type { Diff } from '#lib/core/diff/diff.ts';
import type { FileVersion } from '#lib/core/diff/file-diff.ts';
import type { BlobId } from '#lib/core/blob-id.tiny.ts';
import { lineNumberOf, type LineNumber } from '#lib/core/line-number.tiny.ts';
import type { Side } from '#lib/core/side.tiny.ts';
import type { LineSpan } from '#lib/core/viewer/part-lines.ts';
import type { ColourRun } from '#lib/core/highlight/colour-run.ts';
import { languageOf } from '#lib/core/highlight/language.ts';
import { linesOf, looksBinary } from '#lib/core/file-text.ts';
import { MOST_MARKDOWN_BYTES } from '#lib/core/markdown/markdown-file.ts';
import { colouredFences } from '#lib/core/markdown/fences.ts';
import { parseLineText } from '#lib/core/line-text.tiny.ts';
import type { ReadCode } from '../code/code-reader.ts';
import type { ShareColours } from '../code/kept-code.ts';
import { ColourCache, type FileColours } from '#lib/server/highlight/file-colours.ts';
import { headerColours } from '#lib/core/code/header-colours.ts';
import { type ColourWorker, MOST_AT_ONCE } from '#lib/server/highlight/colour-worker.ts';
import type { RepoPath } from '#lib/core/repo-path.tiny.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import { err, ok, type Result } from '#lib/core/result.ts';
import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';
import {
	readBlobWithin,
	readSnapshotFileWithin,
	type Snapshot,
	type StoreError
} from '../store/index.ts';
import { asOf } from './current-revision.ts';
import type { ServiceContext } from './service-context.ts';
import type { Comparison } from './changes-since.ts';
import type { SinceFile, SinceStart } from '#lib/core/since/since-files.ts';
import type { ReportError } from './report-error.ts';
import type { SideColours, PartColours, FenceColours, MarkdownColours } from './service-types.ts';

/** The reads of the changes since that colouring them takes (`Comparisons`). */
export interface SinceReads {
	/** The comparison of the changes since, kept for each pair of versions. */
	readonly compare: (
		id: ReportId,
		version: RevisionNumber,
		start: SinceStart
	) => Promise<Result<Comparison, ReportError>>;
	/** A blob of the earlier side, written again when collection took it. */
	readonly earlierBlob: <T>(
		id: ReportId,
		version: RevisionNumber,
		start: SinceStart,
		compared: Comparison,
		file: SinceFile,
		read: (snapshot: Snapshot, blob: BlobId) => Promise<Result<T | undefined, StoreError>>
	) => Promise<Result<T, ReportError>>;
}

/** Lays a header written from line `first` to `last` of a file over its code coloured: its runs of colour. */
export type HeaderColourer = (
	header: string,
	first: LineNumber,
	last: LineNumber
) => readonly ColourRun[];

/** The most of a definition's lines its header is looked for in: a header is its first few, comments aside. */
const MOST_HEADER_LINES = 200;

export class Colours {
	readonly #context: ServiceContext;
	readonly #since: SinceReads;
	/** The thread that colours files, off the daemon's own (`colour-worker.ts`). */
	readonly #worker: ColourWorker;
	/** Files' colours, kept by blob and language for the daemon's life. */
	readonly #cache: ColourCache;

	constructor(context: ServiceContext, since: SinceReads, worker: ColourWorker, read: ReadCode) {
		this.#context = context;
		this.#since = since;
		this.#worker = worker;
		this.#cache = new ColourCache(worker.colour, context.log, undefined, read);
	}

	readonly share: ShareColours = (blob, language, colours) => {
		this.#cache.share(blob, language, colours);
	};

	/** Starts the highlighting worker if it is not running, so the first colours do not wait for it. */
	prepare(diff: Diff): void {
		for (const { file } of diff.files) {
			if (file.content.kind !== 'text') continue;
			for (const side of [file.old, file.new]) {
				const language = side && languageOf(side.path);
				if (language !== undefined && !hasTreeColours(language)) {
					this.#worker.prepare();
					return;
				}
			}
		}
	}

	/**
	 * A side of a file of a snapshot, by its path on that side, as what lays a
	 * header written from line `first` to `last` over the same code coloured
	 * (`header-colours.ts`): its runs of colour, empty where none of it could
	 * be placed. Undefined where the side is shown plain: too large, not
	 * text, in a language not coloured, or with `ready`, not coloured yet;
	 * `ready` waits for nothing, but begins the colouring.
	 */
	async headerColourer(
		snapshot: Snapshot,
		side: Side,
		path: RepoPath,
		ready = false
	): Promise<HeaderColourer | undefined> {
		const file = await readSnapshotFileWithin(snapshot, side, path, MOST_BYTES_TO_COLOUR);
		if (!file.ok || file.value.kind === 'symlink' || file.value.binary) return undefined;
		const lines = linesOf(file.value.bytes);
		const language = languageOf(path, lines[0]);
		const { blob, size } = file.value;
		const colours = ready
			? this.#cache.ready(blob, language, size, lines)
			: await this.#cache.colours(blob, language, size, lines);
		if (colours?.kind !== 'coloured') return undefined;
		const packed = colours.lines;
		return (header, first, last) => {
			const end = Math.min(last, first + MOST_HEADER_LINES - 1, lines.length);
			const over: { text: string; runs: readonly ColourRun[] }[] = [];
			for (let at: number = first; at <= end; at += 1) {
				over.push({ text: lines[at - 1] ?? '', runs: packed.line(lineNumberOf(at)) ?? [] });
			}
			return headerColours(header, over);
		};
	}

	/**
	 * The colours of the fenced code blocks of both sides of a changed file of
	 * the version shown, each by the language its fence names, for drawing a
	 * Markdown file rendered (DESIGN 8.4): each block coloured as a file of its
	 * own, within the limits on colouring, and kept by the side's blob and the
	 * block's number, so a file's blocks are coloured once. Only the first
	 * `MOST_FENCES_COLOURED` of a side are; a side that is not drawn rendered,
	 * too large or not text, has none. The code is read from the snapshot,
	 * never sent by the page.
	 */
	async readMarkdownColours(
		id: ReportId,
		version: RevisionNumber,
		path: RepoPath
	): Promise<Result<MarkdownColours, ReportError>> {
		const shown = this.#context.db.read((q) => asOf(q, id, version));
		if (!shown.ok) return shown;
		const content = await this.#context.contentOf(shown.value.report, shown.value.revision);
		if (!content.ok) return content;
		const { snapshot, diff } = content.value;
		const file = diff.byPath.get(path);
		if (file === undefined) return err({ kind: 'FileNotInDiff', path });
		const sideOf = async (
			side: Side
		): Promise<Result<readonly FenceColours[] | undefined, ReportError>> => {
			const there = file.file[side];
			if (there === undefined || file.file.content.kind !== 'text') return ok(undefined);
			const read = await readSnapshotFileWithin(snapshot, side, there.path, MOST_MARKDOWN_BYTES);
			if (!read.ok) return read.error.kind === 'FileTooLarge' ? ok(undefined) : read;
			if (read.value.binary) return ok(undefined);
			const blob = read.value.blob;
			const fences = colouredFences(linesOf(read.value.bytes));
			const coloured: FenceColours[] = [];
			// A few at a time, as the highlighting worker takes them, so one file never fills its queue.
			for (let at = 0; at < fences.length; at += MOST_AT_ONCE) {
				const some = await Promise.all(
					fences.slice(at, at + MOST_AT_ONCE).map(async (fence): Promise<FenceColours> => {
						const lines = fence.lines.flatMap((line) => {
							const text = parseLineText(line);
							return text.ok ? [text.value] : [];
						});
						const size = parseByteSize(Buffer.byteLength(fence.lines.join('\n')));
						const plain: FileColours = { kind: 'plain', reason: 'language' };
						const colours =
							fence.language === undefined || !size.ok
								? plain
								: await this.#cache.snippetColours(
										blob,
										`fence ${String(fence.fence)}`,
										fence.language,
										size.value,
										lines
									);
						const all = { first: lineNumberOf(1), last: lineNumberOf(Math.max(1, lines.length)) };
						return { fence: fence.fence, colours: pickColours(colours, [all]) };
					})
				);
				coloured.push(...some);
			}
			return ok(coloured);
		};
		const old = await sideOf('old');
		if (!old.ok) return old;
		const now = await sideOf('new');
		if (!now.ok) return now;
		return ok({ old: old.value, new: now.value });
	}

	/**
	 * The colours of lines of the file at `path` in the revision numbered
	 * `version`, by language (DESIGN 8.3): for each side, the lines asked for,
	 * coloured as part of the whole file, or why that side is shown plain. Each
	 * side is read at its own path, so a renamed or copied file's old side is
	 * its old file, in that file's language. A side the file does not have, or
	 * that no line was asked of, is undefined; a path not in the diff is
	 * `FileNotInDiff` unless the caller asks for the exact path on both sides.
	 * In the changes since `since` (DESIGN 6.5), the old side is the file's
	 * earlier code, the comparison's old tree, coloured from its blob, which is
	 * written again when collection took it (`Comparisons.earlierBlob`).
	 * With `apart`, `path` is a file's path in the changes since, as for one
	 * they show apart that the diff may not have, and both sides are coloured
	 * from their blobs in them.
	 */
	async readColours(
		id: ReportId,
		version: RevisionNumber,
		path: RepoPath,
		wanted: Readonly<Record<Side, readonly LineSpan[]>>,
		exact = false,
		since?: SinceStart,
		apart = false
	): Promise<Result<PartColours, ReportError>> {
		if (since !== undefined && apart)
			return this.#sinceFileColours(id, version, since, path, wanted);
		const shown = this.#context.db.read((q) => asOf(q, id, version));
		if (!shown.ok) return shown;
		const content = await this.#context.contentOf(shown.value.report, shown.value.revision);
		if (!content.ok) return content;
		const { snapshot, diff } = content.value;
		const inDiff = diff.byPath.get(path);
		if (!exact && inDiff === undefined) return err({ kind: 'FileNotInDiff', path });
		const earlier = async (): Promise<Result<SideColours | undefined, ReportError>> => {
			if (since === undefined || wanted.old.length === 0) return ok(undefined);
			const compared = await this.#since.compare(id, version, since);
			if (!compared.ok) return compared;
			const file = compared.value.files.find((f) => f.inDiff === path && f.kind !== 'base-only');
			if (file === undefined) return ok(undefined);
			return this.#earlierColours(id, version, since, compared.value, file, wanted.old);
		};
		const side = async (which: Side): Promise<Result<SideColours | undefined, ReportError>> => {
			if (which === 'old' && since !== undefined) return earlier();
			const spans = wanted[which];
			const at = exact ? path : inDiff?.file[which]?.path;
			if (spans.length === 0 || at === undefined) return ok(undefined);
			// A file too large to colour is left plain from its size alone, before any of it is read.
			const file = await readSnapshotFileWithin(snapshot, which, at, MOST_BYTES_TO_COLOUR);
			if (!file.ok) {
				const { kind } = file.error;
				if (kind === 'FileTooLarge') return ok({ kind: 'plain', reason: 'large' });
				if (kind === 'PathNotFound') return ok(undefined);
				// Asked by its exact path, a folder or a submodule has nothing to colour.
				if (exact && (kind === 'PathIsDirectory' || kind === 'PathIsSubmodule'))
					return ok(undefined);
				return err(file.error);
			}
			if (exact && file.value.kind === 'symlink') return ok(undefined);
			if (file.value.binary) return ok({ kind: 'plain', reason: 'binary' });
			const lines = linesOf(file.value.bytes);
			const colours = await this.#cache.colours(
				file.value.blob,
				languageOf(at, lines[0]),
				file.value.size,
				lines
			);
			return ok(pickColours(colours, spans));
		};
		const old = await side('old');
		if (!old.ok) return old;
		const now = await side('new');
		if (!now.ok) return now;
		return ok({ old: old.value, new: now.value });
	}

	/**
	 * The colours of lines of both sides of a file of the changes since, by its
	 * path in them (`readColours` with `apart`), each side coloured from its
	 * blob in them, the earlier side's written again when collection took it,
	 * as a merged tree's may be (`Comparisons.earlierBlob`).
	 */
	async #sinceFileColours(
		id: ReportId,
		version: RevisionNumber,
		since: SinceStart,
		path: RepoPath,
		wanted: Readonly<Record<Side, readonly LineSpan[]>>
	): Promise<Result<PartColours, ReportError>> {
		const compared = await this.#since.compare(id, version, since);
		if (!compared.ok) return compared;
		const file = compared.value.files.find((f) => f.change.path === path);
		if (file === undefined) {
			return err({ kind: 'FileNotChangedSince', path, from: compared.value.since.from });
		}
		const side = async (which: Side): Promise<Result<SideColours | undefined, ReportError>> => {
			const there = file.change[which];
			const spans = wanted[which];
			if (there === undefined || spans.length === 0 || file.change.content.kind === 'submodule')
				return ok(undefined);
			if (which === 'old')
				return this.#earlierColours(id, version, since, compared.value, file, spans);
			return this.#blobColours(compared.value.current, there, spans);
		};
		const old = await side('old');
		if (!old.ok) return old;
		const now = await side('new');
		if (!now.ok) return now;
		return ok({ old: old.value, new: now.value });
	}

	/**
	 * The colours of lines of one side of a file, from its blob in `snapshot`'s
	 * store, in the language of the path it has there; undefined when the
	 * store no longer has the blob.
	 */
	async #blobColours(
		snapshot: Snapshot,
		there: FileVersion,
		spans: readonly LineSpan[]
	): Promise<Result<SideColours | undefined, ReportError>> {
		// A file too large to colour is left plain from its size alone, before any of it is read.
		const read = await readBlobWithin(snapshot, there.blob, MOST_BYTES_TO_COLOUR);
		if (!read.ok) return read;
		if (read.value.kind === 'missing') return ok(undefined);
		return this.#colourBlob(there, read.value, spans);
	}

	/**
	 * The colours of lines of the earlier side of a file of the changes since,
	 * read through `Comparisons.earlierBlob`, so a merged tree's blob that collection took
	 * is written again; undefined only when even that cannot have it.
	 */
	async #earlierColours(
		id: ReportId,
		version: RevisionNumber,
		since: SinceStart,
		compared: Comparison,
		file: SinceFile,
		spans: readonly LineSpan[]
	): Promise<Result<SideColours | undefined, ReportError>> {
		const before = file.change.old;
		// A submodule's blob is a commit the store never has, and nothing to colour.
		if (before === undefined || file.change.content.kind === 'submodule') return ok(undefined);
		const read = await this.#since.earlierBlob(
			id,
			version,
			since,
			compared,
			file,
			async (snapshot, blob) => {
				// A file too large to colour is left plain from its size alone, before any of it is read.
				const found = await readBlobWithin(snapshot, blob, MOST_BYTES_TO_COLOUR);
				if (!found.ok) return found;
				return ok(found.value.kind === 'missing' ? undefined : found.value);
			}
		);
		if (!read.ok) return read.error.kind === 'EarlierFileGone' ? ok(undefined) : read;
		return this.#colourBlob(before, read.value, spans);
	}

	/** The colours of lines of a blob read within the most a file may be and still be coloured. */
	async #colourBlob(
		there: FileVersion,
		read:
			| { readonly kind: 'read'; readonly bytes: Uint8Array; readonly size: ByteSize }
			| { readonly kind: 'large' },
		spans: readonly LineSpan[]
	): Promise<Result<SideColours, ReportError>> {
		if (read.kind === 'large') return ok({ kind: 'plain', reason: 'large' });
		if (looksBinary(read.bytes)) return ok({ kind: 'plain', reason: 'binary' });
		const lines = linesOf(read.bytes);
		const colours = await this.#cache.colours(
			there.blob,
			languageOf(there.path, lines[0]),
			read.size,
			lines
		);
		return ok(pickColours(colours, spans));
	}
}

/** The lines asked for of a file's colours, each that has any with its runs, or why it is plain. */
function pickColours(colours: FileColours, spans: readonly LineSpan[]): SideColours {
	if (colours.kind === 'plain') return colours;
	const found: { readonly number: LineNumber; readonly runs: readonly ColourRun[] }[] = [];
	for (const span of spans) {
		for (let n: number = span.first; n <= span.last; n += 1) {
			const runs = colours.lines.line(lineNumberOf(n));
			if (runs === undefined) break;
			if (runs.length > 0) found.push({ number: lineNumberOf(n), runs });
		}
	}
	return { kind: 'coloured', lines: found };
}
