/**
 * The names a file's lines use, asked of the daemon a block of lines at a
 * time and kept while the page shows the file, so moving the pointer over
 * its code asks once per block (DESIGN 8.7). A file not read yet is asked
 * again the next time.
 */
import { describeApiError } from '#lib/api/client.ts';
import type { NamesQuery } from '#lib/api/schemas.ts';
import type { NameOnLine } from '#lib/core/code/names-on-line.ts';
import { lineNumberOf, type LineNumber } from '#lib/core/line-number.tiny.ts';
import type { EscapedPath } from '#lib/core/path-bytes.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';
import type { Side } from '#lib/core/side.tiny.ts';
import { pageClient } from '#lib/ui/client.ts';

/** What the page knows of a line's names. */
export type LineNamesAnswer =
	| { readonly kind: 'names'; readonly names: readonly NameOnLine[] }
	/** The file's language has no pack. */
	| { readonly kind: 'no pack' }
	/** Its code was not read; `later` when asking again may find it. */
	| { readonly kind: 'not read'; readonly later: boolean }
	| { readonly kind: 'problem'; readonly message: string };

/** The lines asked for at once. */
const BLOCK = 100;

const NONE: readonly NameOnLine[] = [];

/** Where a file is: its path in the diff, or with `exact` its path on the side. */
export interface NamesFile {
	readonly id: ReportId;
	readonly version: RevisionNumber;
	readonly path: EscapedPath;
	readonly exact: boolean;
}

export class LineNames {
	readonly #file: NamesFile;
	readonly #blocks = new Map<string, Promise<ReadonlyMap<number, LineNamesAnswer>>>();
	readonly #known = new Map<string, LineNamesAnswer>();

	constructor(file: NamesFile) {
		this.#file = file;
	}

	/** A line's names, when they have come. */
	known(side: Side, line: LineNumber): LineNamesAnswer | undefined {
		return this.#known.get(`${side}:${String(line)}`);
	}

	/** A line's names, asked for with the block of lines around it. */
	async of(side: Side, line: LineNumber): Promise<LineNamesAnswer> {
		const known = this.known(side, line);
		if (known !== undefined) return known;
		const first = 1 + Math.floor((line - 1) / BLOCK) * BLOCK;
		const key = `${side}:${String(first)}`;
		let block = this.#blocks.get(key);
		if (block === undefined) {
			block = this.#ask(side, first);
			this.#blocks.set(key, block);
		}
		const answers = await block;
		const answer = answers.get(line) ?? answers.get(0) ?? { kind: 'names', names: NONE };
		if (answer.kind === 'problem' || (answer.kind === 'not read' && answer.later))
			this.#blocks.delete(key);
		else this.#known.set(`${side}:${String(line)}`, answer);
		return answer;
	}

	/** One block's answers by line; for the whole block, at 0. */
	async #ask(side: Side, first: number): Promise<ReadonlyMap<number, LineNamesAnswer>> {
		const query: NamesQuery = {
			version: this.#file.version,
			side,
			path: this.#file.path,
			first: lineNumberOf(first),
			last: lineNumberOf(first + BLOCK - 1),
			...(this.#file.exact ? { exact: '1' as const } : {})
		};
		const read = await pageClient().readNames(this.#file.id, query);
		if (!read.ok) return new Map([[0, { kind: 'problem', message: describeApiError(read.error) }]]);
		const answer = read.value;
		switch (answer.kind) {
			case 'names': {
				const lines = new Map<number, LineNamesAnswer>();
				for (const on of answer.lines) lines.set(on.line, { kind: 'names', names: on.names });
				return lines;
			}
			case 'no pack':
				return new Map([[0, { kind: 'no pack' }]]);
			case 'not read':
				return new Map([[0, { kind: 'not read', later: answer.later }]]);
		}
	}
}

/**
 * Each file's names asked for, kept by the file while the Delve and the
 * version shown are the same: asked of another, those kept are let go.
 */
export class NamesByFile {
	readonly #kept = new Map<string, LineNames>();
	#shown = '';

	of(file: NamesFile): LineNames {
		const shown = `${file.id}\u0000${String(file.version)}`;
		if (shown !== this.#shown) {
			this.#kept.clear();
			this.#shown = shown;
		}
		const key = `${file.path}\u0000${String(file.exact)}`;
		let found = this.#kept.get(key);
		if (found === undefined) {
			found = new LineNames(file);
			this.#kept.set(key, found);
		}
		return found;
	}
}
