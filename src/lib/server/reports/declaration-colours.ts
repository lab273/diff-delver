/**
 * The colours of the headers of Declarations changed, for the report service
 * (DESIGN 8.3, 8.7): for each file's rows, by their place among them, the
 * row's header, its header in the base and the headers of what
 * holds it, each laid over its lines as the same code is coloured
 * (`#lib/core/code/header-colours.ts`), and empty where it is plain.
 *
 * Every file's sides are coloured at once. What a file of a snapshot yields
 * never changes, so it is kept by file for the last few snapshots asked for,
 * and a file whose rows were not read before, as when the code worker was not
 * there for it, is added when it is; one with a side not coloured, as when
 * colouring was ended or failed, is not kept, and is worked out again when
 * next asked for, which for a side too large to colour is only asking git
 * its size.
 */
import type { DeclarationRow, DiffDeclarations } from '#lib/core/code/declarations.ts';
import type { FileHeaderColours, RowHeaderColours } from '#lib/core/code/header-colours.ts';
import type { CodeTags } from '#lib/core/code/tags.ts';
import type { ColourRun } from '#lib/core/highlight/colour-run.ts';
import type { RepoPath } from '#lib/core/repo-path.tiny.ts';
import type { Side } from '#lib/core/side.tiny.ts';
import type { HeaderColourer } from './colours.ts';
import type { FoundDeclarations } from './declarations.ts';

/** How many snapshots' colours are kept in memory, as many as their declarations. */
const KEPT_SNAPSHOTS = 8;

/** A file's colours, and whether they may be kept. */
interface FileColouring {
	readonly colours: FileHeaderColours;
	readonly lasting: boolean;
}

/** A file's paths on each side, where it has that side. */
export type SidePaths = Readonly<Record<Side, RepoPath | undefined>>;

/** What lays one side of a file's headers over its colours: undefined where it is plain. */
export type SideColourer<S> = (
	snapshot: S,
	side: Side,
	path: RepoPath
) => Promise<HeaderColourer | undefined>;

/** The plain colours of every row of a file. */
function plainColours(path: RepoPath, rows: readonly DeclarationRow[]): FileHeaderColours {
	return {
		path,
		rows: rows.map((row, number) => ({
			number,
			header: [],
			old: [],
			containers: row.containers.map(() => [])
		}))
	};
}

/**
 * Kept by snapshot, of type `S`, named by `keyOf`; each side coloured by
 * `colourer`. A colourer that fails, by refusing or throwing, leaves its
 * side plain, and its file is not kept; nothing here rejects.
 */
export class DeclarationColours<S> {
	readonly #keyOf: (snapshot: S) => string;
	readonly #colourer: SideColourer<S>;
	readonly #bySnapshot = new Map<string, Map<RepoPath, Promise<FileHeaderColours>>>();

	constructor(keyOf: (snapshot: S) => string, colourer: SideColourer<S>) {
		this.#keyOf = keyOf;
		this.#colourer = colourer;
	}

	/**
	 * The colours of the headers of `found`, the declarations the diff of
	 * `snapshot` changes, whose files' paths on each side `sides` gives.
	 */
	async of(
		snapshot: S,
		sides: (path: RepoPath) => SidePaths | undefined,
		found: Pick<FoundDeclarations, 'tags'> & { readonly rows: DiffDeclarations }
	): Promise<readonly FileHeaderColours[]> {
		const key = this.#keyOf(snapshot);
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
			const paths = sides(path);
			if (rows.length === 0 || tags === undefined || paths === undefined) continue;
			const made = this.#fileColours(snapshot, paths, path, rows, tags);
			const colours = made.then((file) => file.colours);
			kept.set(path, colours);
			void made.then((file) => {
				if (!file.lasting && kept.get(path) === colours) kept.delete(path);
			});
			files.push(colours);
		}
		return Promise.all(files);
	}

	/** A file's colours; never rejects. */
	async #fileColours(
		snapshot: S,
		paths: SidePaths,
		path: RepoPath,
		rows: readonly DeclarationRow[],
		tags: { readonly old: CodeTags | undefined; readonly new: CodeTags | undefined }
	): Promise<FileColouring> {
		const colourer = async (side: Side): Promise<HeaderColourer | undefined> => {
			const there = paths[side];
			if (there === undefined) return undefined;
			try {
				return await this.#colourer(snapshot, side, there);
			} catch {
				return undefined;
			}
		};
		const [old, now] = await Promise.all([colourer('old'), colourer('new')]);
		// A side there and not coloured may be coloured when asked again.
		const lasting =
			(paths.old === undefined || old !== undefined) &&
			(paths.new === undefined || now !== undefined);
		try {
			return {
				colours: {
					path,
					rows: rows.map((row, number) =>
						rowHeaderColours(path, row, number, { old, new: now }, tags)
					)
				},
				lasting
			};
		} catch {
			return { colours: plainColours(path, rows), lasting: false };
		}
	}
}

/**
 * A row's headers' colours, each laid over its lines on its side: the row's
 * own from its lines, its header in the base, as a signature change's or a
 * rename's, from its lines there when they are in the same file, and each
 * container's from the definition of its kind, name and header that holds
 * the row.
 */
function rowHeaderColours(
	path: RepoPath,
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
	// Its header in the base, from its lines there, where that is in the same file.
	let old: readonly ColourRun[] = [];
	const { before } = row;
	const first = before?.headerAt[0]?.line;
	const last = before?.headerAt.at(-1)?.line;
	if (before !== undefined && before.path === path && first !== undefined && last !== undefined) {
		old = sides.old?.(before.header, first, last) ?? [];
	}
	return { number, header, old, containers };
}
