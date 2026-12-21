/**
 * The colours of whole files, worked out when first asked for and kept for
 * the daemon's life, so a part's lines, the unchanged lines opened around
 * them and the whole file all agree, and a file is coloured once however
 * often it is shown. A file is kept by its git object id and language, so the
 * same file in two versions of a diff, or in two diffs, is coloured once.
 *
 * What is kept is packed: each run of colour in four bytes and each line in
 * four more (`PackedColours`), so a file's colours take what they hold and no
 * more, about 20 bytes a line for ordinary code. The colouring itself is
 * done in the code worker for languages with colour queries and in the
 * Shiki worker for the rest, including files with incomplete syntax.
 * Files coloured longest ago are let go first once more than `MOST_BYTES_KEPT`
 * are kept. Besides those, what the cache holds is the files being coloured,
 * `MOST_AT_ONCE` with the worker and at most `MOST_WAITING` waiting for it,
 * each as its lines until it is done.
 *
 * A file the worker kept past its time limit (`too-long`) is remembered apart,
 * as shown plain for the daemon's life, so it never costs that long again or
 * ends the worker over the other files it has; at most `MOST_TOO_LONG_KEPT`
 * of them, the oldest forgotten first. A file not coloured because the worker
 * was unavailable is not remembered, and is coloured when next asked for.
 */
import { hasTreeColours } from '../code/tree-colours.ts';
import { ok } from '#lib/core/result.ts';
import type { ReadCode } from '../code/code-reader.ts';
import type { BlobId } from '#lib/core/blob-id.tiny.ts';
import type { ByteSize } from '#lib/core/byte-size.tiny.ts';
import type { Language } from '#lib/core/highlight/language.ts';
import { tooMuchToColour } from '#lib/core/highlight/limits.ts';
import { lineCountOf } from '#lib/core/line-count.tiny.ts';
import type { LineText } from '#lib/core/line-text.tiny.ts';
import { describeColourFailure, type Colour } from './colour-worker.ts';
import type { PackedColours } from './packed-colours.ts';

/** Why a side of a file is shown plain. */
export type PlainReason =
	/** Its language is not one diff delver colours. */
	| 'language'
	/** It is too large to colour (`limits.ts`). */
	| 'large'
	/** Its lines are so long it looks minified. */
	| 'minified'
	/** It is binary. */
	| 'binary'
	/** Colouring it failed; the daemon's log says why. */
	| 'failed';

export type FileColours =
	| { readonly kind: 'coloured'; readonly lines: PackedColours }
	| { readonly kind: 'plain'; readonly reason: PlainReason };

/**
 * How many bytes of colours are kept at most, across every file: 64 MiB.
 * Measured, 300,000 lines of ordinary TypeScript take 6.9 MB of the heap this
 * way, against 76 MB kept as objects, and 300,000 lines of 140 runs each take
 * 265 MB against 3 GB; the heap a full cache takes is at most about one and a
 * half times what it counts.
 */
export const MOST_BYTES_KEPT = 64 * 1024 * 1024;

/** How many files that took the worker too long are remembered as plain. */
export const MOST_TOO_LONG_KEPT = 64;

/** What keeping one file costs besides its colours, counted so that many small files are bounded too. */
const BYTES_PER_FILE = 512;

export class ColourCache {
	/** By blob and language, oldest first; a colouring under way is kept as its promise. */
	readonly #kept = new Map<string, { colours: Promise<FileColours>; bytes: number }>();
	#bytes = 0;
	/** The files that took the worker too long, by blob and language, oldest first. */
	readonly #tooLong = new Set<string>();
	/** What each colouring came to, once it has: so what is ready can be had without waiting. */
	readonly #settled = new WeakMap<Promise<FileColours>, FileColours>();
	readonly #log: (line: string) => void;
	readonly #colour: Colour;
	readonly #read: ReadCode | undefined;
	readonly #parsing = new Map<string, Promise<PackedColours | undefined>>();
	readonly #most: number;

	/**
	 * `colour` colours a whole side of a file; `log` hears why a file could not
	 * be coloured; `most` is how many bytes are kept at most.
	 */
	constructor(
		colour: Colour,
		log: (line: string) => void,
		most: number = MOST_BYTES_KEPT,
		read?: ReadCode
	) {
		this.#read = read;
		this.#colour = colour;
		this.#log = log;
		this.#most = most;
	}

	/**
	 * Declarations can supply colours from their parse, including to a viewer
	 * asking while the parse is running. Never replace a requested or settled file.
	 */
	share(blob: BlobId, language: Language, parsing: Promise<PackedColours | undefined>): void {
		const key = `${blob}\u0000${language}`;
		if (this.#kept.has(key) || this.#parsing.has(key)) return;
		this.#parsing.set(key, parsing);
		void parsing.then((lines) => {
			this.#parsing.delete(key);
			if (!lines || this.#kept.has(key)) return;
			const colours = this.#now({ kind: 'coloured', lines });
			this.#kept.set(key, { colours, bytes: 0 });
			this.#count(key, lines);
		});
	}

	#count(key: string, lines: PackedColours): void {
		const kept = this.#kept.get(key);
		if (!kept) return;
		kept.bytes = lines.bytes + BYTES_PER_FILE;
		this.#bytes += kept.bytes;
		this.#letGo(key);
	}

	async #highlight(
		key: string,
		lines: readonly LineText[],
		language: Language
	): ReturnType<Colour> {
		if (hasTreeColours(language) && this.#read !== undefined) {
			const pending = this.#parsing.get(key);
			if (pending !== undefined) {
				const colours = await pending;
				if (colours !== undefined) return ok(colours);
			} else {
				const parsed = await this.#read(lines, language, 'colours');
				if (parsed.ok && parsed.value?.colours !== undefined) return ok(parsed.value.colours);
			}
		}
		return this.#colour(lines, language);
	}

	/** How many bytes the colours kept take. */
	get bytesKept(): number {
		return this.#bytes;
	}

	/** The colours of the file `blob`, of `size` bytes and these lines, in `language`. */
	colours(
		blob: BlobId,
		language: Language | undefined,
		size: ByteSize,
		lines: readonly LineText[]
	): Promise<FileColours> {
		return this.#coloursOf(blob, blob, language, size, lines);
	}

	/**
	 * The colours of the file `blob` as `colours` gives them, if they are worked
	 * out already; otherwise undefined, and they are begun, so they are ready
	 * when next asked for. For what may show plain rather than wait.
	 */
	ready(
		blob: BlobId,
		language: Language | undefined,
		size: ByteSize,
		lines: readonly LineText[]
	): FileColours | undefined {
		return this.#settled.get(this.colours(blob, language, size, lines));
	}

	/**
	 * The colours of a snippet of a file, such as a fenced code block of a
	 * Markdown file (DESIGN 8.4), by the file's blob and which snippet of it
	 * it is, of `size` bytes and these lines, in `language`: coloured as a
	 * file of its own, within the same limits, and kept the same way.
	 */
	snippetColours(
		blob: BlobId,
		snippet: string,
		language: Language,
		size: ByteSize,
		lines: readonly LineText[]
	): Promise<FileColours> {
		return this.#coloursOf(
			`${blob}\u0000${snippet}`,
			`${snippet} of ${blob}`,
			language,
			size,
			lines
		);
	}

	#coloursOf(
		what: string,
		named: string,
		language: Language | undefined,
		size: ByteSize,
		lines: readonly LineText[]
	): Promise<FileColours> {
		if (language === undefined) return this.#now({ kind: 'plain', reason: 'language' });
		const tooMuch = tooMuchToColour(size, lineCountOf(lines.length));
		if (tooMuch !== undefined) return this.#now({ kind: 'plain', reason: tooMuch });
		const key = `${what}\u0000${language}`;
		if (this.#tooLong.has(key)) return this.#now({ kind: 'plain', reason: 'failed' });
		const found = this.#kept.get(key);
		if (found !== undefined) {
			// Used again: now the newest.
			this.#kept.delete(key);
			this.#kept.set(key, found);
			return found.colours;
		}
		const colours = this.#highlight(key, lines, language).then((result): FileColours => {
			const kept = this.#kept.get(key);
			if (!result.ok) {
				const failure = result.error;
				// Said once by the worker for every file, not again for each.
				if (failure.kind !== 'unavailable' || failure.why !== 'off') {
					this.#log(`Could not colour ${named} as ${language}: ${describeColourFailure(failure)}`);
				}
				// Not the file's fault: coloured again when next asked for.
				if (failure.kind === 'unavailable' && kept?.colours === colours) this.#kept.delete(key);
				// The file's own, and costly to try: plain from now on, remembered apart.
				if (failure.kind === 'too-long') this.#rememberTooLong(key, kept?.colours === colours);
				return { kind: 'plain', reason: 'failed' };
			}
			// Counted once it is done, if it is still kept.
			if (kept?.colours === colours) {
				this.#count(key, result.value);
			}
			return { kind: 'coloured', lines: result.value };
		});
		void colours.then((settled) => {
			this.#settled.set(colours, settled);
		});
		this.#kept.set(key, { colours, bytes: 0 });
		return colours;
	}

	/** Colours known at once, as settled already. */
	#now(colours: FileColours): Promise<FileColours> {
		const settled = Promise.resolve(colours);
		this.#settled.set(settled, colours);
		return settled;
	}

	/** Remembers a file as too long to colour, forgetting the oldest past the most; `kept` takes it out of the colours kept. */
	#rememberTooLong(key: string, kept: boolean): void {
		if (kept) this.#kept.delete(key);
		this.#tooLong.add(key);
		for (const oldest of this.#tooLong) {
			if (this.#tooLong.size <= MOST_TOO_LONG_KEPT) break;
			this.#tooLong.delete(oldest);
		}
	}

	/** Lets go of the files coloured longest ago until no more than the most is kept, `keep` aside. */
	#letGo(keep: string): void {
		for (const [oldest, entry] of this.#kept) {
			if (this.#bytes <= this.#most) break;
			if (oldest === keep) continue;
			this.#kept.delete(oldest);
			this.#bytes -= entry.bytes;
		}
	}
}
