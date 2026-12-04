/**
 * A file's colours, packed: for each line, its runs of colour in order, each
 * run one 32-bit number (its start, its length and its kind), and where each
 * line's runs begin. This is the form the colour cache keeps (`file-colours.ts`)
 * and the form the highlighting worker sends back (`highlight-worker.ts`), its
 * two arrays moved from one thread to the other without being copied.
 */
import { characterCount } from '#lib/core/character-count.tiny.ts';
import { TOKEN_KINDS, type ColourRun, type TokenKind } from '#lib/core/highlight/colour-run.ts';
import type { LineNumber } from '#lib/core/line-number.tiny.ts';

/** A run's start and length each take this many bits of its four bytes, and its kind the rest. */
const POSITION_BITS = 14;
const MOST_POSITION = 2 ** POSITION_BITS - 1;

export class PackedColours {
	readonly #runs: Uint32Array<ArrayBuffer>;
	/** Line `i`'s runs are `#runs[#starts[i]]` up to `#starts[i + 1]`. */
	readonly #starts: Uint32Array<ArrayBuffer>;

	private constructor(runs: Uint32Array<ArrayBuffer>, starts: Uint32Array<ArrayBuffer>) {
		this.#runs = runs;
		this.#starts = starts;
	}

	/**
	 * Packs each line's runs. A run that would not fit, which the limit on a
	 * line's length rules out, is an error, so a file is never coloured wrongly.
	 */
	static of(lines: readonly (readonly ColourRun[])[]): PackedColours {
		const starts = new Uint32Array(lines.length + 1);
		let total = 0;
		for (const runs of lines) total += runs.length;
		const packed = new Uint32Array(total);
		let at = 0;
		for (const [i, runs] of lines.entries()) {
			starts[i] = at;
			for (const run of runs) {
				if (run.start > MOST_POSITION || run.length > MOST_POSITION) {
					throw new RangeError(`A run of colour at ${String(run.start)} is too far along to keep`);
				}
				const kind = TOKEN_KINDS.indexOf(run.kind);
				packed[at] =
					((kind << (2 * POSITION_BITS)) | (run.start << POSITION_BITS) | run.length) >>> 0;
				at += 1;
			}
		}
		starts[lines.length] = at;
		return new PackedColours(packed, starts);
	}

	/**
	 * The colours from their two arrays, as `parts` gives them, once they are
	 * checked to fit together: an error when they do not, rather than colours
	 * read wrong.
	 */
	static fromParts(
		runs: Uint32Array<ArrayBuffer>,
		starts: Uint32Array<ArrayBuffer>
	): PackedColours {
		const last = starts.at(-1);
		if (last !== runs.length || starts[0] !== 0) {
			throw new RangeError('Packed colours whose lines do not cover their runs');
		}
		for (let i = 1; i < starts.length; i += 1) {
			if ((starts[i] ?? 0) < (starts[i - 1] ?? 0)) {
				throw new RangeError('Packed colours whose lines go backwards');
			}
		}
		return new PackedColours(runs, starts);
	}

	/** The two arrays, to be sent to another thread. */
	get parts(): {
		readonly runs: Uint32Array<ArrayBuffer>;
		readonly starts: Uint32Array<ArrayBuffer>;
	} {
		return { runs: this.#runs, starts: this.#starts };
	}

	/** How many lines the file has. */
	get lineCount(): number {
		return this.#starts.length - 1;
	}

	/** The bytes the colours take. */
	get bytes(): number {
		return this.#runs.byteLength + this.#starts.byteLength;
	}

	/** The runs of colour of line `number`, or undefined past the end of the file. */
	line(number: LineNumber): readonly ColourRun[] | undefined {
		const from = this.#starts[number - 1];
		const to = this.#starts[number];
		if (from === undefined || to === undefined) return undefined;
		const runs: ColourRun[] = [];
		for (let at = from; at < to; at += 1) {
			const packed = this.#runs[at] ?? 0;
			const kind: TokenKind | undefined = TOKEN_KINDS[packed >>> (2 * POSITION_BITS)];
			if (kind === undefined) throw new RangeError('A kept run of colour has no kind');
			runs.push({
				start: characterCount((packed >>> POSITION_BITS) & MOST_POSITION),
				length: characterCount(packed & MOST_POSITION),
				kind
			});
		}
		return runs;
	}
}
