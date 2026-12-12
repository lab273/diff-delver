/**
 * The colours of the headers of Declarations changed, for the report service
 * (DESIGN 8.3, 8.7): for each file's rows, by their place among them, the
 * row's header, the old header of a signature change and the headers of what
 * holds it, each laid over its lines as the same code is coloured
 * (`#lib/core/code/header-colours.ts`), and empty where it is plain.
 *
 * Every file's sides are coloured at once. What a file of a snapshot yields
 * never changes, so it is kept by file for the last few snapshots asked for,
 * and a file whose rows were not read before, as when the code worker was not
 * there for it, is added when it is; one with a side not coloured, as when
 * colouring was ended, is not kept, and is worked out again when next asked
 * for, which for a side too large to colour is only asking git its size.
 */
import type { DeclarationRow } from '#lib/core/code/declarations.ts';
import type { FileHeaderColours, RowHeaderColours } from '#lib/core/code/header-colours.ts';
import type { CodeTags } from '#lib/core/code/tags.ts';
import type { Diff } from '#lib/core/diff/diff.ts';
import type { ColourRun } from '#lib/core/highlight/colour-run.ts';
import type { RepoPath } from '#lib/core/repo-path.tiny.ts';
import type { Side } from '#lib/core/side.tiny.ts';
import type { Snapshot } from '../store/index.ts';
import type { Colours, HeaderColourer } from './colours.ts';
import type { FoundDeclarations } from './declarations.ts';

/** How many snapshots' colours are kept in memory, as many as their declarations. */
const KEPT_SNAPSHOTS = 8;

/** A file's colours as they will be, and whether they may be kept. */
interface FileColouring {
	readonly colours: Promise<FileHeaderColours>;
	readonly lasting: Promise<boolean>;
}

export class DeclarationColours {
	readonly #colours: Colours;
	readonly #bySnapshot = new Map<string, Map<RepoPath, Promise<FileHeaderColours>>>();

	constructor(colours: Colours) {
		this.#colours = colours;
	}

	/** The colours of the headers of `found`, the declarations the diff of `snapshot` changes. */
	async of(
		snapshot: Snapshot,
		diff: Diff,
		found: FoundDeclarations
	): Promise<readonly FileHeaderColours[]> {
		const key = `${snapshot.store.id}/${snapshot.id}`;
		const kept = this.#bySnapshot.get(key) ?? new Map<RepoPath, Promise<FileHeaderColours>>();
		// Asked for again: the most recent.
		this.#bySnapshot.delete(key);
		this.#bySnapshot.set(key, kept);
		while (this.#bySnapshot.size > KEPT_SNAPSHOTS) {
			const oldest = this.#bySnapshot.keys().next();
			if (oldest.done === true) break;
			this.#bySnapshot.delete(oldest.value);
		}
		const files: Promise<FileHeaderColours>[] = [];
		for (const [path, rows] of found.rows) {
			const known = kept.get(path);
			if (known !== undefined) {
				files.push(known);
				continue;
			}
			const tags = found.tags.get(path);
			if (rows.length === 0 || tags === undefined) continue;
			const made = this.#fileColours(snapshot, diff, path, rows, tags);
			if (made === undefined) continue;
			kept.set(path, made.colours);
			void made.lasting.then((lasting) => {
				if (!lasting && kept.get(path) === made.colours) kept.delete(path);
			});
			files.push(made.colours);
		}
		return Promise.all(files);
	}

	#fileColours(
		snapshot: Snapshot,
		diff: Diff,
		path: RepoPath,
		rows: readonly DeclarationRow[],
		tags: { readonly old: CodeTags | undefined; readonly new: CodeTags | undefined }
	): FileColouring | undefined {
		const file = diff.byPath.get(path);
		if (file === undefined) return undefined;
		const colourer = (side: Side): Promise<HeaderColourer | undefined> => {
			const there = file.file[side];
			return there === undefined
				? Promise.resolve(undefined)
				: this.#colours.headerColourer(snapshot, side, there.path);
		};
		const sides = Promise.all([colourer('old'), colourer('new')]);
		return {
			colours: sides.then(([old, now]) => ({
				path,
				rows: rows.map((row, number) => rowHeaderColours(row, number, { old, new: now }, tags))
			})),
			// A side there and not coloured may be coloured when asked again.
			lasting: sides.then(
				([old, now]) =>
					(file.file.old === undefined || old !== undefined) &&
					(file.file.new === undefined || now !== undefined)
			)
		};
	}
}

/**
 * A row's headers' colours, each laid over its lines on its side: the row's
 * own from its lines, the old header of a signature change from the
 * definition of its name and kind with that header in the base, and each
 * container's from the definition of its kind, name and header that holds
 * the row.
 */
function rowHeaderColours(
	row: DeclarationRow,
	number: number,
	sides: Readonly<Record<Side, HeaderColourer | undefined>>,
	tags: { readonly old: CodeTags | undefined; readonly new: CodeTags | undefined }
): RowHeaderColours {
	const colour = sides[row.side];
	const header = colour?.(row.header, row.first, row.last) ?? [];
	const containers = row.containers.map((holder) => {
		const at = tags[row.side]?.definitions.find(
			(d) =>
				!d.local &&
				d.kind === holder.kind &&
				d.name === holder.name &&
				d.header === holder.header &&
				d.first <= row.first &&
				d.last >= row.last
		);
		return at === undefined ? [] : (colour?.(holder.header, at.first, at.last) ?? []);
	});
	let old: readonly ColourRun[] = [];
	if (row.state.kind === 'signature changed') {
		const was = row.state.old;
		const at = tags.old?.definitions.find(
			(d) => !d.local && d.kind === row.kind && d.name === row.name && d.header === was
		);
		if (at !== undefined) old = sides.old?.(was, at.first, at.last) ?? [];
	}
	return { number, header, old, containers };
}
