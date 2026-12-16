/**
 * Declarations changed (DESIGN 8.7): which of a diff's declarations it adds,
 * removes, changes, renames and moves, found from the definitions on the two
 * sides of each file (`tags.ts`), with nothing known of types.
 *
 * - Definitions on the two sides of a file are matched by kind, name and the
 *   names of the definitions that contain them. Overloads, which share all
 *   three, are paired by header first, white space aside, then in order.
 * - A matched pair whose own text is the same, comments, white space and
 *   the definitions it holds aside (`CodeDefinition.text`), did not change,
 *   wherever its lines went, and is not listed; it may be shown, muted, as
 *   the container of one that is. One whose header differs, white space
 *   aside, has its **signature changed**; any other is **changed**.
 * - What is left unmatched is **added** or **removed**: only the outermost,
 *   since what it contains comes and goes with it. A removed and an added
 *   definition of the same kind with the same text, name aside, anywhere in
 *   the diff, are one definition: **renamed from** its old name when the name
 *   differs, and otherwise **moved from** its old file or container. One
 *   removed with no such partner may have moved, keeping its name, into an
 *   added definition, as functions wrapped in a new object: it is listed as
 *   moved, inside it.
 * - A row is only for a declaration whose lines the diff changes: what
 *   decides where it is listed (`touched`). A removed one is listed where its
 *   removed lines are; an added, moved or renamed one where its added lines
 *   are; a changed one where its own changed lines are, on either side, or,
 *   when it changed only on its first or last line and shares them with what
 *   it holds, those.
 * - Locals, what a function or an initialiser defines inside itself, are left
 *   out: they are part of their function's own lines.
 */
import type { LineNumber } from '../line-number.tiny.ts';
import { RangeSet } from '../range-set.ts';
import type { RepoPath } from '../repo-path.tiny.ts';
import type { Side } from '../side.tiny.ts';
import type { CodeHeader } from './code-header.tiny.ts';
import type { CodeName } from './code-name.tiny.ts';
import { NO_LEAD, type LineLead } from './line-lead.tiny.ts';
import { textColumnOf, type TextColumn } from './text-column.tiny.ts';
import type { CodeDefinition, CodeTags, DefinitionKind, TextPlace } from './tags.ts';

/** Where a moved declaration was: a file by its path, as the diff has it or as an address writes it. */
export type MovedFrom<P = RepoPath> =
	| { readonly kind: 'file'; readonly path: P }
	| { readonly kind: 'container'; readonly name: CodeName }
	| { readonly kind: 'top' };

export type DeclarationState<P = RepoPath> =
	| { readonly kind: 'added' }
	| { readonly kind: 'removed' }
	| { readonly kind: 'changed' }
	| { readonly kind: 'signature changed'; readonly old: CodeHeader }
	| { readonly kind: 'renamed'; readonly from: CodeName }
	| { readonly kind: 'moved'; readonly from: MovedFrom<P> };

/**
 * A definition that holds a row's, for context: its kind, name and header,
 * the first line of its header on each side it is on, and the column that
 * line starts at on the row's side, with what is before it there.
 */
export interface DeclarationContainer {
	readonly kind: DefinitionKind;
	readonly name: CodeName;
	readonly header: CodeHeader;
	readonly lines: { readonly old: LineNumber | undefined; readonly new: LineNumber | undefined };
	readonly column: TextColumn;
	readonly lead: LineLead;
}

/**
 * Where a declaration was in the base, for one matched there, renamed or
 * moved: the file it was in, by the path the diff knows it by, and its
 * header there, with where each of its lines is written.
 */
export interface DeclarationBefore {
	readonly path: RepoPath;
	readonly header: CodeHeader;
	readonly headerAt: readonly TextPlace[];
	readonly headerLead: LineLead;
}

/** One declaration the diff changes. */
export interface DeclarationRow {
	readonly kind: DefinitionKind;
	readonly name: CodeName;
	/** Its header where it is: in the head, or, removed, in the base. */
	readonly header: CodeHeader;
	/** Where each line of its header is written, on its side. */
	readonly headerAt: readonly TextPlace[];
	/** What its header's first line has before it, as white space. */
	readonly headerLead: LineLead;
	readonly state: DeclarationState;
	/** Where it was in the base, unless it was added or removed. */
	readonly before: DeclarationBefore | undefined;
	/** The definitions that hold it on its side, outermost first. */
	readonly containers: readonly DeclarationContainer[];
	/** Its side and lines, which the row goes to. */
	readonly side: Side;
	readonly first: LineNumber;
	readonly last: LineNumber;
	/** The changed lines that decide where it is listed. */
	readonly touched: { readonly old: RangeSet; readonly new: RangeSet };
}

/** A changed file's definitions on its two sides, where it has a pack. */
export interface FileTags {
	/** The path the diff knows it by. */
	readonly path: RepoPath;
	/** Its path in the base, where it has one. */
	readonly oldPath: RepoPath | undefined;
	/** Its changed lines on each side. */
	readonly changed: { readonly old: RangeSet; readonly new: RangeSet };
	/** Its tags in the base; undefined when it was added, or that side was not read. */
	readonly old: CodeTags | undefined;
	readonly new: CodeTags | undefined;
}

/** The rows of each file, in the diff's order, with those of a file in the order of its lines. */
export type DiffDeclarations = ReadonlyMap<RepoPath, readonly DeclarationRow[]>;

/** A row in the snapshot also knows its definition's index on its side. */
export interface IndexedDeclaration extends DeclarationRow {
	readonly index: number;
}
export type IndexedDeclarations = ReadonlyMap<RepoPath, readonly IndexedDeclaration[]>;

/**
 * The rows new since a review (DESIGN 8.7). Pair definitions with the
 * reviewed head just as we pair them with the base. A removal is new only
 * if the declaration was still there at review time. An added container
 * represents its members too, so compare its whole shape.
 */
export function newDeclarations(
	rows: readonly IndexedDeclaration[],
	sides: Pick<FileTags, 'old' | 'new'>,
	reviewed: CodeTags | undefined
): ReadonlySet<number> {
	const earlier = entriesOf(reviewed).filter((e) => e !== undefined);
	const now = entriesOf(sides.new).filter((e) => e !== undefined);
	const { pairs, oldLeft } = pairEntries(earlier, now);
	const previous = new Map(pairs.map(([o, n]) => [n.index, o.definition]));
	const removed = new Set(rows.filter((r) => r.side === 'old').map((r) => r.index));
	const gone = (removed.size === 0 ? [] : entriesOf(sides.old))
		.filter((e) => e !== undefined)
		.filter((e) => removed.has(e.index));
	const recent = new Set(pairEntries(gone, oldLeft).pairs.map(([o]) => o.index));
	const fresh = new Set<number>();
	for (const [number, row] of rows.entries()) {
		if (row.side === 'old') {
			if (recent.has(row.index)) fresh.add(number);
			continue;
		}
		const before = previous.get(row.index);
		const current = sides.new?.definitions[row.index];
		const field = row.state.kind === 'added' ? 'shape' : 'text';
		if (before === undefined || before[field] !== current?.[field]) fresh.add(number);
	}
	return fresh;
}

/** A definition of a side, with what it is matched by and what it holds. */
interface Entry {
	readonly definition: CodeDefinition;
	readonly index: number;
	readonly key: string;
	/** What holds it, outermost first: each one's kind, name and header, and its index. */
	readonly containers: readonly (Omit<DeclarationContainer, 'lines' | 'column' | 'lead'> & {
		readonly at: number;
	})[];
	/** The lines of the definitions it holds directly, locals aside. */
	readonly inner: RangeSet;
}

const NONE = RangeSet.fromNumbers([]);

/** Text compared white space aside. */
function bare(text: string): string {
	return text.replace(/\s+/gu, '');
}

function entriesOf(tags: CodeTags | undefined): readonly (Entry | undefined)[] {
	if (tags === undefined) return [];
	const { definitions } = tags;
	const entries: (Entry | undefined)[] = [];
	const inner = definitions.map(() => NONE);
	for (const d of definitions) {
		if (d.local || d.parent === undefined) continue;
		const held = inner[d.parent];
		if (held !== undefined) inner[d.parent] = held.add(d.first, d.last);
	}
	for (const [index, definition] of definitions.entries()) {
		if (definition.local) {
			entries.push(undefined);
			continue;
		}
		const containers: Entry['containers'][number][] = [];
		for (let at = definition.parent; at !== undefined; at = definitions[at]?.parent) {
			const holder = definitions[at];
			if (holder === undefined) break;
			containers.unshift({ kind: holder.kind, name: holder.name, header: holder.header, at });
		}
		const key = [
			definition.kind,
			...containers.map((c) => `${c.kind} ${c.name}`),
			definition.name
		].join('\u0000');
		entries.push({
			definition,
			index,
			key,
			containers,
			inner: inner[index] ?? NONE
		});
	}
	return entries;
}

/** The pairs of two sides' entries, each a base index and a head index. */
function pairEntries(
	olds: readonly Entry[],
	news: readonly Entry[]
): { pairs: [Entry, Entry][]; oldLeft: Entry[]; newLeft: Entry[] } {
	const byKey = new Map<string, { old: Entry[]; new: Entry[] }>();
	const slot = (key: string): { old: Entry[]; new: Entry[] } => {
		let found = byKey.get(key);
		if (found === undefined) {
			found = { old: [], new: [] };
			byKey.set(key, found);
		}
		return found;
	};
	for (const e of olds) slot(e.key).old.push(e);
	for (const e of news) slot(e.key).new.push(e);
	const pairs: [Entry, Entry][] = [];
	const paired = new Set<Entry>();
	for (const { old, new: now } of byKey.values()) {
		// Overloads by header first, then in order.
		for (const o of old) {
			const same = now.find(
				(n) => !paired.has(n) && bare(n.definition.header) === bare(o.definition.header)
			);
			if (same !== undefined) {
				pairs.push([o, same]);
				paired.add(o);
				paired.add(same);
			}
		}
		const restOld = old.filter((e) => !paired.has(e));
		const restNew = now.filter((e) => !paired.has(e));
		for (let i = 0; i < Math.min(restOld.length, restNew.length); i += 1) {
			const o = restOld[i];
			const n = restNew[i];
			if (o === undefined || n === undefined) continue;
			pairs.push([o, n]);
			paired.add(o);
			paired.add(n);
		}
	}
	return {
		pairs,
		oldLeft: olds.filter((e) => !paired.has(e)),
		newLeft: news.filter((e) => !paired.has(e))
	};
}

/** The changed lines of a side within a definition, those of what it holds taken out when `own`. */
function changedWithin(changed: RangeSet, entry: Entry, own: boolean): RangeSet {
	const within = changed.within(entry.definition.first, entry.definition.last);
	return own ? within.subtract(entry.inner) : within;
}

/** The changed lines of a side that are a definition's first or last. */
function endsOf(changed: RangeSet, entry: Entry): RangeSet {
	const { first, last } = entry.definition;
	return changed.within(first, first).union(changed.within(last, last));
}

/** A definition left unmatched, with whether what holds it was matched. */
interface Left {
	readonly file: FileTags;
	readonly entry: Entry;
	readonly side: Side;
}

/** Whether an entry's container was left unmatched too, so it comes and goes with it. */
function heldByLeft(
	entry: Entry,
	left: ReadonlySet<number>,
	all: readonly (Entry | undefined)[]
): boolean {
	for (let at = entry.definition.parent; at !== undefined; at = all[at]?.definition.parent) {
		if (left.has(at)) return true;
	}
	return false;
}

/** Each definition of a file's sides matched on the other, by its index. */
interface Partners {
	readonly old: ReadonlyMap<number, Entry>;
	readonly new: ReadonlyMap<number, Entry>;
}

const NO_PARTNERS: Partners = { old: new Map(), new: new Map() };

/** Where a definition of one side was or is in the base. */
function beforeOf(file: FileTags, entry: Entry): DeclarationBefore {
	const d = entry.definition;
	return { path: file.path, header: d.header, headerAt: d.headerAt, headerLead: d.headerLead };
}

function rowOf(
	file: FileTags,
	partners: Partners,
	entry: Entry,
	side: Side,
	state: DeclarationState,
	before: DeclarationBefore | undefined,
	touched: { readonly old: RangeSet; readonly new: RangeSet }
): IndexedDeclaration {
	const d = entry.definition;
	const definitions = file[side]?.definitions ?? [];
	const containers = entry.containers.map(({ at, ...holder }): DeclarationContainer => {
		const holding = definitions[at];
		const written = holding?.headerAt[0];
		const here = written?.line;
		const there = partners[side].get(at)?.definition.headerAt[0]?.line;
		return {
			...holder,
			lines: side === 'new' ? { old: there, new: here } : { old: here, new: there },
			column: written?.column ?? textColumnOf(0),
			lead: holding?.headerLead ?? NO_LEAD
		};
	});
	return {
		kind: d.kind,
		name: d.name,
		index: entry.index,
		header: d.header,
		headerAt: d.headerAt,
		headerLead: d.headerLead,
		state,
		before,
		containers,
		side,
		first: d.first,
		last: d.last,
		touched
	};
}

function shapeOf(left: Left): string {
	return `${left.entry.definition.kind}\u0000${left.entry.definition.shape}`;
}

/** Definitions left unmatched, by kind and shape. */
function shapes(lefts: readonly Left[]): Map<string, Left[]> {
	const byShape = new Map<string, Left[]>();
	for (const left of lefts) {
		const list = byShape.get(shapeOf(left)) ?? [];
		list.push(left);
		byShape.set(shapeOf(left), list);
	}
	return byShape;
}

/** What an added definition is that one removed, of its kind and shape, became. */
function movedState(removed: Left, added: Left): DeclarationState {
	const { name } = removed.entry.definition;
	if (added.entry.definition.name !== name) return { kind: 'renamed', from: name };
	if (added.file.path !== removed.file.path) {
		return {
			kind: 'moved',
			from: { kind: 'file', path: removed.file.oldPath ?? removed.file.path }
		};
	}
	const holder = removed.entry.containers.at(-1);
	return {
		kind: 'moved',
		from: holder === undefined ? { kind: 'top' } : { kind: 'container', name: holder.name }
	};
}

/** The declarations a diff changes, by file. */
export function declarationsOf(files: readonly FileTags[]): IndexedDeclarations {
	const rows = new Map<RepoPath, IndexedDeclaration[]>();
	const removed: Left[] = [];
	const added: Left[] = [];
	/** Those added inside an added definition, which come with it. */
	const addedInside: Left[] = [];
	const partnersOf = new Map<FileTags, Partners>();
	for (const file of files) {
		const { old, new: now } = file;
		const list: IndexedDeclaration[] = [];
		rows.set(file.path, list);
		const oldAll = entriesOf(old);
		const newAll = entriesOf(now);
		const olds = oldAll.filter((e) => e !== undefined);
		const news = newAll.filter((e) => e !== undefined);
		const { pairs, oldLeft, newLeft } = pairEntries(olds, news);
		const partners: Partners = {
			old: new Map(pairs.map(([o, n]) => [o.index, n])),
			new: new Map(pairs.map(([o, n]) => [n.index, o]))
		};
		partnersOf.set(file, partners);
		for (const [o, n] of pairs) {
			// Its own text is the same: only what it holds changed, or where it is.
			if (o.definition.text === n.definition.text) continue;
			const own = {
				old: changedWithin(file.changed.old, o, true),
				new: changedWithin(file.changed.new, n, true)
			};
			// Its own change may be on its first or last line, shared with what it
			// holds, as in `object Config { const val X = 1 }`: those lines are its too.
			const touched =
				own.old.isEmpty && own.new.isEmpty
					? { old: endsOf(file.changed.old, o), new: endsOf(file.changed.new, n) }
					: own;
			// Its own lines are not in the diff, as when only white space changed there.
			if (touched.old.isEmpty && touched.new.isEmpty) continue;
			list.push(
				rowOf(
					file,
					partners,
					n,
					'new',
					bare(o.definition.header) === bare(n.definition.header)
						? { kind: 'changed' }
						: { kind: 'signature changed', old: o.definition.header },
					beforeOf(file, o),
					touched
				)
			);
		}
		const oldGone = new Set(oldLeft.map((e) => e.index));
		const newCome = new Set(newLeft.map((e) => e.index));
		for (const entry of oldLeft) {
			if (!heldByLeft(entry, oldGone, oldAll)) removed.push({ file, entry, side: 'old' });
		}
		for (const entry of newLeft) {
			(heldByLeft(entry, newCome, newAll) ? addedInside : added).push({
				file,
				entry,
				side: 'new'
			});
		}
	}
	// A removed and an added definition of the same kind and shape are one, renamed or moved.
	const byShape = shapes(added);
	// One removed may also have moved into an added container, keeping its name.
	const byShapeInside = shapes(addedInside);
	const movedTo = new Map<Left, { state: DeclarationState; from: Left }>();
	const movedInside: Left[] = [];
	const gone: Left[] = [];
	for (const left of removed) {
		const shape = shapeOf(left);
		const candidates = byShape.get(shape) ?? [];
		const d = left.entry.definition;
		// Its own name first, beside or inside an added definition; then another name, renamed.
		const inside = byShapeInside.get(shape) ?? [];
		const same = candidates.find((c) => c.entry.definition.name === d.name);
		const into =
			same === undefined ? inside.find((c) => c.entry.definition.name === d.name) : undefined;
		if (into !== undefined) {
			inside.splice(inside.indexOf(into), 1);
			movedTo.set(into, { state: movedState(left, into), from: left });
			movedInside.push(into);
			continue;
		}
		const pick = same ?? candidates.at(0);
		if (pick !== undefined) {
			candidates.splice(candidates.indexOf(pick), 1);
			movedTo.set(pick, { state: movedState(left, pick), from: left });
			continue;
		}
		gone.push(left);
	}
	for (const left of gone) {
		const touched = { old: changedWithin(left.file.changed.old, left.entry, false), new: NONE };
		if (touched.old.isEmpty) continue;
		rows
			.get(left.file.path)
			?.push(
				rowOf(
					left.file,
					partnersOf.get(left.file) ?? NO_PARTNERS,
					left.entry,
					'old',
					{ kind: 'removed' },
					undefined,
					touched
				)
			);
	}
	for (const left of [...added, ...movedInside]) {
		const touched = { old: NONE, new: changedWithin(left.file.changed.new, left.entry, false) };
		if (touched.new.isEmpty) continue;
		const moved = movedTo.get(left);
		rows
			.get(left.file.path)
			?.push(
				rowOf(
					left.file,
					partnersOf.get(left.file) ?? NO_PARTNERS,
					left.entry,
					'new',
					moved?.state ?? { kind: 'added' },
					moved === undefined ? undefined : beforeOf(moved.from.file, moved.from.entry),
					touched
				)
			);
	}
	for (const list of rows.values()) {
		list.sort((a, b) => a.first - b.first || a.last - b.last);
	}
	return rows;
}
