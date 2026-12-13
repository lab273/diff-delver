<!--
	Declarations changed (DESIGN 8.7): a panel at the head of a group, listing
	the declarations it changes in the order they are read
	(`core/viewer/declaration-lines.ts`), as diff delver found them in the
	code. It stands among the group's files as one more of them, with a file's
	border, corners and gap, and a heading drawn as a file's header is
	(`file-head` in src/app.css), its count where a file's counts are; its rows
	keep a quietly tinted ground, never drawn as lines of a file: no gutters
	and no line numbers. Each row is its header first, as code, coloured as in
	the diff, then at the right its state, on a chip in a column of its own,
	as wide in every panel as "Signature changed" needs on a wide window, level
	with the header's first line, what a rename or a move was from under it,
	and last its file, quiet, as much of its path as tells it from the panel's
	other files. A signature change or a
	rename is a small diff of its own, its old header over its new, lined up,
	the words changed marked
	(`core/viewer/declaration-diff.ts`). Rows next to each other that a
	container holds sit indented under it, muted, with a guide line. On a
	narrow window it runs the page's full width, as a file's lines do, its
	words at the page's margin, and on a phone each row is its header, whose
	parameters are shortened, but for a signature change or a rename, shown
	whole, with its state and file under it at the right.

	The declaration's own name in its header goes to its first changed line in
	the diff; a container's own name goes to its lines; every other name in a
	header peeks at its definition, chosen with a click or a tap, as in the
	diff, the old header's looked up in the base. The state chip is the row's
	control, as a line's number is a line's, and named so: pressed, by pointer,
	tap, Enter or Space, it opens the small menu under the row, Comment, Flag
	and Ask, then Show the change, which goes to the lines as the name does. A comment or a flag on a row is an ordinary
	draft comment on the lines its header is on (`core/viewer/declaration-comments.ts`),
	written in a box under the row, or under its lines while the panel is
	folded or put away, and drawn there once saved, with every
	comment and flag on exactly those lines, wherever it was written. The chips
	and the containers' names take one Tab stop, which remembers the last one
	used, and the arrow keys move between them; Enter opens a row's menu and
	goes to a container's lines, `g`
	lists the row's names, `c` and `f` comment on and flag the row here, and
	`q` goes to its first changed line and asks there; on a container's name
	`c`, `f` and `q` go to its lines and do there what they do on a line. Where
	the panel takes no comments, on a Delve that is closed or a version that is
	not the current one, the chip goes to the lines, by Enter too, and is named
	for that. A row whose lines are split between groups is listed in each,
	naming none of the others: its file's part says where they are. A
	long panel shows its first rows and "and N more". Open to begin with, unless `folded`, as in a section of
	one file or a file's own, where the file's lines say the same; folded, its
	heading still counts its rows.
-->
<script lang="ts">
	import type { DeclarationRowView, RowColoursView } from '#lib/api/schemas.ts';
	import { stateParts, stateWords, WIDEST_STATE } from '#lib/core/code/declaration-words.ts';
	import { headerPieces, type HeaderPiece } from '#lib/core/code/header-colours.ts';
	import { nearestName, type NameOnLine } from '#lib/core/code/names-on-line.ts';
	import { textColumnOf } from '#lib/core/code/text-column.tiny.ts';
	import {
		drawContainer,
		drawRow,
		fileLinesOf,
		placedNames,
		type DrawnLine,
		type PlacedName
	} from '#lib/core/viewer/declaration-diff.ts';
	import { panelLines, rowLimit, type PlacedRow } from '#lib/core/viewer/declaration-lines.ts';
	import {
		headerLines,
		onHeaderLines,
		shortHeader
	} from '#lib/core/viewer/declaration-comments.ts';
	import type { DraftCommentView } from '#lib/api/schemas.ts';
	import { shortNames } from '#lib/core/viewer/outline.ts';
	import { lineNumberOf, type LineNumber } from '#lib/core/line-number.tiny.ts';
	import type { EscapedPath } from '#lib/core/path-bytes.ts';
	import type { ReportId } from '#lib/core/report-id.tiny.ts';
	import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';
	import type { Side } from '#lib/core/side.tiny.ts';
	import { shownPath } from '#lib/core/shown-path.tiny.ts';
	import { tick, untrack } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { columnAt, rangeOf } from './code-column.ts';
	import HeaderCode from './HeaderCode.svelte';
	import { NamesByFile, type LineNames, type LineNamesAnswer } from './line-names.ts';
	import NamesMenu from './NamesMenu.svelte';
	import type { PeekAsk } from './peek.ts';
	import CommentBox from './CommentBox.svelte';
	import LineActions from './LineActions.svelte';
	import SavedComment from './SavedComment.svelte';
	import type { CommentPlace, Comments, Writing } from './comments.svelte.ts';

	let {
		id,
		of,
		rows,
		folded,
		colours = () => undefined,
		report,
		version,
		ongo,
		onpeek,
		read,
		commenting,
		onuse
	}: {
		/** The panel's id on the page, unique on it: the place a reader is taken to. */
		id: string;
		/** What it is of, for its name: a section's name or a file's path. */
		of: string;
		/** Its rows, each with its file, in the order they are read (`inReadingOrder`). */
		rows: readonly PlacedRow<DeclarationRowView, EscapedPath>[];
		/** Whether it starts folded: a file's own, or a section's of one file. */
		folded: boolean;
		/** The colours of a row's headers, by its file and place among the file's rows, once they have come. */
		colours?: (path: EscapedPath, number: number) => RowColoursView | undefined;
		/** The Delve and the version shown, whose code the names in the headers are looked up in. */
		report: ReportId;
		version: RevisionNumber;
		/** Goes to a row's lines, or a container's, then, for `c`, `f` or `q`, does there what the key does on a line. */
		ongo: (
			path: EscapedPath,
			at: { readonly side: Side; readonly line: LineNumber },
			then?: 'comment' | 'flag' | 'ask'
		) => void;
		/** Peeks at where a name in a header is defined (DESIGN 8.7). */
		onpeek: (ask: PeekAsk) => void;
		/** Whether the reader has read it, where it is a step of reading; said with its name. */
		read?: boolean | undefined;
		/**
		 * The draft's comments: on a Delve that is not open, or a version not
		 * the current one, `open` false, only shown. `shown` is whether the
		 * panel is on the screen, not hidden with the view it is in: only then
		 * does it draw a box, which is otherwise drawn under its lines or in
		 * the draft review.
		 */
		commenting?:
			| {
					readonly comments: Comments;
					readonly open: boolean;
					readonly shown: boolean;
					readonly showNewer: () => void;
			  }
			| undefined;
		/** A row was used, by its menu or a comment on it: for the panel's read state. */
		onuse?: (() => void) | undefined;
	} = $props();

	/** How a row is commented on, said after the heading's words, for a pointer and for a touch screen. */
	const PRESS_HINT = '; press a state to comment';
	const TAP_HINT = '; tap a state to comment';

	/** Whether its rows take comments now. */
	const canComment = $derived(commenting?.open === true);

	/** A phone: each row's state and file under its header, its parameters shortened. */
	const phone = new MediaQuery('(max-width: 40rem)', false);
	const compact = $derived(phone.current);

	/** Opened or closed by the reader; until then, as `folded` says. */
	let toggled = $state<boolean | undefined>();
	const open = $derived(toggled ?? !folded);
	let unfolded = $state(false);
	const count = $derived(rows.length);
	/** How many rows it holds, at the heading's right, where a file's counts are. */
	const counted = $derived(`${String(count)} ${count === 1 ? 'declaration' : 'declarations'}`);
	const laid = $derived(panelLines(rows, rowLimit(count, unfolded)));

	/** Each file's name, as much of its path as tells it from the panel's other files. */
	const fileNames = $derived.by(() => {
		const paths = [...new Set(rows.map((r) => r.path))];
		const names = shortNames(paths.map((path) => shownPath(path)));
		return new Map(paths.map((path, i) => [path, names[i] ?? shownPath(path)]));
	});

	function stateOf(row: DeclarationRowView): string {
		return stateWords(row.state, (path) => shownPath(path));
	}

	/** A row's state as drawn: the word on its chip and what a rename or a move was from. */
	function partsOf(row: DeclarationRowView) {
		return stateParts(row.state, (path) => shownPath(path));
	}

	/** The look of a row's chip, by its state. */
	function chipOf(row: DeclarationRowView): string {
		switch (row.state.kind) {
			case 'added':
				return 'added';
			case 'removed':
				return 'removed';
			case 'changed':
				return 'changed';
			case 'signature changed':
				return 'signature';
			case 'renamed':
			case 'moved':
				return 'moved';
		}
	}

	/** Whether a row is drawn as a small diff, its old header over its new. */
	function isPair(row: DeclarationRowView): boolean {
		return (
			(row.state.kind === 'signature changed' || row.state.kind === 'renamed') &&
			row.before !== null
		);
	}

	/** A line's text coloured as its code, with the words a change changed marked. */
	function piecesOf(
		line: DrawnLine<EscapedPath>,
		path: EscapedPath,
		row: DeclarationRowView,
		depth?: number
	): readonly HeaderPiece[] {
		const runs = colours(path, row.number);
		const over =
			depth !== undefined
				? runs?.containers[depth]
				: line.header === 'old'
					? runs?.old
					: runs?.header;
		return headerPieces(line.shown, over, line.changed);
	}

	/** What a row's chip, or a container's name, goes to, and how it is said. */
	interface Target {
		readonly at: { readonly side: Side; readonly line: LineNumber };
		/** Its name, which its own link says it goes to the lines of. */
		readonly name: string;
		/** What it says to a screen reader, before what its chip does. */
		readonly said: string;
	}

	function rowTarget(path: EscapedPath, row: DeclarationRowView): Target {
		return {
			at: row.at,
			name: row.name,
			said: `${stateOf(row)}: ${row.kind} ${row.name}, in ${shownPath(path)}`
		};
	}

	/** A container's, on its row's side, its first line: none where it is not on that side. */
	function containerTarget(
		path: EscapedPath,
		row: DeclarationRowView,
		depth: number
	): Target | undefined {
		const holder = row.containers[depth];
		const line = holder?.[row.side];
		if (holder === undefined || line === undefined || line === null) return undefined;
		return {
			at: { side: row.side, line },
			name: holder.name,
			said: `${holder.kind} ${holder.name}, which holds what follows, in ${shownPath(path)}`
		};
	}

	/** The key a row, or a container's line, is kept by, the same across a redraw. */
	function rowKey(path: EscapedPath, row: DeclarationRowView): string {
		return `${path}\u0000${String(row.number)}`;
	}
	function containerKey(path: EscapedPath, row: DeclarationRowView, depth: number): string {
		return `${rowKey(path, row)}\u0000holder${String(depth)}`;
	}

	// Comments on a row (DESIGN 8.7): on its header's lines, in the version shown.

	/** A row as a comment's box names it, unique on the page: the panel's id and the row's key. */
	function panelRowOf(key: string): string {
		return `${id}\u0000${key}`;
	}

	/** The lines a comment on a row is on, in the version shown. */
	function placeOf(path: EscapedPath, row: DeclarationRowView): CommentPlace | undefined {
		const lines = headerLines(row);
		return lines === undefined ? undefined : { version, anchor: { path, ...lines } };
	}

	/** The saved comments and flags on exactly a row's header's lines, drawn under it. */
	function savedOn(path: EscapedPath, row: DeclarationRowView): readonly DraftCommentView[] {
		const lines = headerLines(row);
		if (commenting === undefined || lines === undefined) return [];
		return (commenting.comments.saved ?? []).filter(
			(c) =>
				c.replyTo === null &&
				c.version === version &&
				c.anchor.path === path &&
				onHeaderLines(c.anchor, lines)
		);
	}

	/** The new comment being written under a row, begun there. */
	function writingOn(key: string): readonly Writing[] {
		if (commenting === undefined) return [];
		const row = panelRowOf(key);
		return commenting.comments.writing.filter(
			(w) =>
				w.editing === undefined &&
				w.openedIn === 'panel' &&
				w.panelRow === row &&
				w.place.version === version
		);
	}

	/** Comments on a row: its box takes the keyboard, wherever the page is. */
	function commentOn(path: EscapedPath, row: DeclarationRowView, key: string): void {
		const place = placeOf(path, row);
		if (commenting === undefined || place === undefined) return;
		rowMenu = undefined;
		onuse?.();
		commenting.comments.start(place, true, panelRowOf(key));
	}

	/** Flags a row, at once, the keyboard back on its chip. */
	async function flagRow(path: EscapedPath, row: DeclarationRowView, key: string): Promise<void> {
		const place = placeOf(path, row);
		if (commenting === undefined || place === undefined) return;
		rowMenu = undefined;
		onuse?.();
		await commenting.comments.flag(place);
		await tick();
		backToRow(key);
	}

	/** The keyboard back on a row's chip, once what was under it has gone, unless it is elsewhere. */
	function backToRow(key: string): void {
		const on = document.activeElement;
		if (on !== null && on !== document.body && on.isConnected) return;
		goWithKey(key)?.focus({ preventScroll: true });
	}

	/** The row whose menu is open, by its key. */
	let rowMenu = $state<string>();
	let rowMenuElement: HTMLElement | undefined = $state();

	async function openRowMenu(key: string): Promise<void> {
		menu = undefined;
		rowMenu = key;
		onuse?.();
		await tick();
		rowMenuElement?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
	}

	async function closeRowMenu(key: string): Promise<void> {
		rowMenu = undefined;
		await tick();
		goWithKey(key)?.focus({ preventScroll: true });
	}

	// The names in a header, as the diff's (DESIGN 8.7): each line's asked of the
	// daemon on its side, by its file's lines, and found where it is drawn.

	/** The names of each file's lines asked for, kept while the version shown is the same. */
	const namesKept = new NamesByFile();
	function lineNames(path: EscapedPath): LineNames {
		return namesKept.of({ id: report, version, path, exact: false });
	}

	type Placed = PlacedName<NameOnLine['name']>;
	/** The names found on each drawn line, once they have come. */
	const placedKept = new WeakMap<DrawnLine<EscapedPath>, readonly Placed[]>();

	/** A drawn line's names, asked for by its file's lines. */
	async function namesOf(
		line: DrawnLine<EscapedPath>
	): Promise<
		| { readonly kind: 'placed'; readonly placed: readonly Placed[] }
		| Exclude<LineNamesAnswer, { kind: 'names' }>
	> {
		const { source } = line;
		if (source === undefined) return { kind: 'placed', placed: [] };
		const known = placedKept.get(line);
		if (known !== undefined) return { kind: 'placed', placed: known };
		const asked = lineNames(source.path);
		const lines = fileLinesOf(line);
		const answers = await Promise.all(lines.map((at) => asked.of(source.side, lineNumberOf(at))));
		for (const answer of answers) if (answer.kind !== 'names') return answer;
		const placed = placedNames(line, (at) => {
			const answer = answers[lines.indexOf(at)];
			return answer?.kind === 'names' ? answer.names : undefined;
		});
		placedKept.set(line, placed);
		return { kind: 'placed', placed };
	}

	/** A name of a row, on one of its lines, as the names menu lists it. */
	interface MenuName {
		readonly line: DrawnLine<EscapedPath>;
		readonly placed: Placed;
	}

	/** The names of all a row's lines, the new header's before the old one's, each with where it is. */
	async function rowNames(
		key: string
	): Promise<
		| { readonly kind: 'found'; readonly names: readonly MenuName[] }
		| Exclude<LineNamesAnswer, { kind: 'names' }>
	> {
		const lines = [...(drawn.get(key)?.lines ?? [])].sort(
			(a, b) => Number(a.header === 'old') - Number(b.header === 'old')
		);
		const names: MenuName[] = [];
		for (const line of lines) {
			const found = await namesOf(line);
			if (found.kind !== 'placed') return found;
			for (const placed of found.placed) names.push({ line, placed });
		}
		return { kind: 'found', names };
	}

	/** What a cell of code shows: its line, and the key of the row it is of. */
	interface Cell {
		readonly line: DrawnLine<EscapedPath>;
		readonly key: string;
	}

	/** What each line of code shows, to find the names in it. */
	const cells = new WeakMap<Element, Cell>();
	function cellOf(node: HTMLElement, held: Cell) {
		cells.set(node, held);
		return {
			update(next: Cell) {
				cells.set(node, next);
			}
		};
	}

	/** What a row's chip, or a container's name, goes to: its file and target, and its key. */
	interface GoOf {
		readonly path: EscapedPath;
		readonly target: Target;
		readonly key: string;
	}

	/** The chips and containers' names, in order. */
	function goButtons(): HTMLElement[] {
		const list = document.getElementById(`${id}-rows`);
		return list === null ? [] : [...list.querySelectorAll<HTMLElement>('[data-go]')];
	}

	/** A row's chip, or a container's name, by its key. */
	function goWithKey(key: string): HTMLElement | undefined {
		return goButtons().find((each) => each.dataset['key'] === key);
	}

	/**
	 * The names menu open under a row: its key, what it is of in words, and how
	 * it reads its names, made once as it opens and reading untracked, so a redraw
	 * of the panel, as a frame that comes again redraws it, does not read them again.
	 */
	let menu = $state.raw<{ key: string; words: string; read: () => Promise<LineNamesAnswer> }>();
	let menuElement: HTMLElement | undefined = $state();
	/** The names the open menu lists, each by its place in the list, which it gives as its column. */
	let menuNames: readonly MenuName[] = [];

	async function showNames(go: HTMLElement): Promise<void> {
		const held = drawn.get(go.dataset['key'] ?? '')?.go;
		if (held === undefined) return;
		const key = held.key;
		menu = { key, words: held.target.name, read: () => untrack(() => readMenu(key)) };
		await tick();
		menuElement?.focus({ preventScroll: true });
	}

	async function readMenu(key: string): Promise<LineNamesAnswer> {
		const found = await rowNames(key);
		if (found.kind !== 'found') return found;
		menuNames = found.names;
		return {
			kind: 'names',
			names: found.names.map((each, i) => ({
				name: each.placed.name,
				column: textColumnOf(i)
			}))
		};
	}

	function closeNames(): void {
		const was = menu;
		menu = undefined;
		if (was !== undefined) goWithKey(was.key)?.focus();
	}

	/** Peeks at a name in a header, the keyboard on its row's chip to come back to. */
	function peekAt(
		at: { readonly line: DrawnLine<EscapedPath>; readonly key: string },
		name: Placed,
		others?: readonly Placed[]
	): void {
		const { source } = at.line;
		if (source === undefined) return;
		menu = undefined;
		goWithKey(at.key)?.focus({ preventScroll: true });
		leaveName();
		onpeek({
			version,
			side: source.side,
			path: source.path,
			exact: false,
			line: name.line,
			name: name.name,
			column: name.column,
			...(others === undefined
				? {}
				: {
						others: [...new Set(others.map((p) => p.name))].filter((each) => each !== name.name)
					})
		});
	}

	/** A line of code under a point, its line and code, and the column of what is drawn there. */
	function underPoint(event: MouseEvent, exact: boolean) {
		const cell = event.target instanceof Element ? event.target.closest('.code-line') : null;
		if (cell === null) return undefined;
		const held = cells.get(cell);
		const code = cell.querySelector('code.header-code');
		if (held === undefined || code === null || held.line.source === undefined) return undefined;
		return { ...held, code, column: columnAt(code, event.clientX, event.clientY, exact) };
	}

	function nameAtColumn(placed: readonly Placed[], column: number): Placed | undefined {
		return placed.find((p) => column >= p.start && column < p.start + p.name.length);
	}

	/** The name under the pointer, underlined while it is there, as in the diff. */
	let overName = $state.raw<Placed>();
	const NAME_HIGHLIGHT = 'code-name';

	function underline(range: Range | undefined): void {
		if (typeof CSS === 'undefined' || !('highlights' in CSS)) return;
		if (range === undefined) CSS.highlights.delete(NAME_HIGHLIGHT);
		else CSS.highlights.set(NAME_HIGHLIGHT, new Highlight(range));
	}

	function leaveName(): void {
		if (overName === undefined) return;
		overName = undefined;
		underline(undefined);
	}

	$effect(() => () => {
		if (overName !== undefined) underline(undefined);
	});

	let lastMove: PointerEvent | undefined;

	function hoverName(event: PointerEvent, again = false): void {
		lastMove = event;
		if (event.pointerType !== 'mouse') return;
		const under = underPoint(event, true);
		if (under === undefined || under.column === undefined) {
			leaveName();
			return;
		}
		const known = placedKept.get(under.line);
		if (known === undefined) {
			if (!again)
				void namesOf(under.line).then(() => {
					if (lastMove === event) hoverName(event, true);
				});
			leaveName();
			return;
		}
		const name = nameAtColumn(known, under.column);
		if (name === undefined) {
			leaveName();
			return;
		}
		if (overName === name) return;
		overName = name;
		underline(rangeOf(under.code, name.start, name.start + name.name.length));
	}

	/** How the last press began: a finger's tap takes the nearest name. */
	let pressedBy = '';

	/** A click on a header's code: on a name with a mouse, or anywhere on it with a finger, peeks. */
	function clickName(event: MouseEvent): void {
		if (event.detail === 0) return;
		if (event.target instanceof Element && event.target.closest('a, button') !== null) return;
		if (pressedBy !== 'touch') {
			const under = underPoint(event, true);
			const known = under === undefined ? undefined : placedKept.get(under.line);
			const name =
				under?.column === undefined || known === undefined
					? undefined
					: nameAtColumn(known, under.column);
			if (under !== undefined && name !== undefined) peekAt(under, name);
			return;
		}
		const under = underPoint(event, false);
		if (under === undefined || under.column === undefined) return;
		const column = under.column;
		void namesOf(under.line).then((found) => {
			if (found.kind !== 'placed') return;
			const near = nearestName(
				found.placed.map((p) => ({ name: p.name, column: textColumnOf(p.start) })),
				column
			);
			const name = found.placed.find((p) => p.start === near?.column);
			if (name !== undefined) peekAt(under, name, found.placed);
		});
	}

	/** What `c`, `f` and `q` do on a line. */
	function keyDoes(key: 'c' | 'f' | 'q'): 'comment' | 'flag' | 'ask' {
		switch (key) {
			case 'c':
				return 'comment';
			case 'f':
				return 'flag';
			case 'q':
				return 'ask';
		}
	}

	function onKey(event: KeyboardEvent): void {
		const go =
			event.target instanceof HTMLElement && event.target.matches('[data-go]')
				? event.target
				: undefined;
		if (go === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
		const all = goButtons();
		const at = all.indexOf(go);
		switch (event.key) {
			case 'g': {
				event.preventDefault();
				// The page's own `g` goes to the lines of the file the person is on: not here.
				event.stopPropagation();
				void showNames(go);
				return;
			}
			case 'c':
			case 'f':
			case 'q': {
				// Not on the lines of the file the person is on, as the page's own keys are elsewhere.
				event.preventDefault();
				event.stopPropagation();
				const key = go.dataset['key'] ?? '';
				const held = drawn.get(key)?.go;
				const row = drawn.get(key)?.row;
				if (held === undefined) return;
				// On a row: a comment or a flag here, on its header's lines.
				if (canComment && row !== undefined && event.key !== 'q') {
					if (event.key === 'c') commentOn(held.path, row, key);
					else void flagRow(held.path, row, key);
					return;
				}
				// As on its first changed line in the diff: an ask, or a container's lines.
				ongo(held.path, held.target.at, keyDoes(event.key));
				return;
			}
			case 'ArrowDown':
			case 'ArrowUp': {
				event.preventDefault();
				all[at + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
				return;
			}
			case 'Home':
			case 'End': {
				event.preventDefault();
				(event.key === 'Home' ? all[0] : all.at(-1))?.focus();
				return;
			}
			default:
				return;
		}
	}

	/**
	 * The one chip, or container's name, Tab stops at, as in a diff's lines
	 * (`PartLines`): the one the keyboard was last on, or the first. The arrow
	 * keys move between them; a row's own name, which does what its chip
	 * does, is no stop. Drawn again, on a phone or regrouped, the panel keeps
	 * it, found by its key, and the first only when its row is gone.
	 */
	let tabStop: HTMLElement | undefined;
	function stopAt(go: HTMLElement | undefined): void {
		if (go === undefined || go === tabStop) return;
		if (tabStop !== undefined) tabStop.tabIndex = -1;
		go.tabIndex = 0;
		tabStop = go;
	}

	function keepStop(event: FocusEvent): void {
		if (event.target instanceof HTMLElement && event.target.matches('[data-go]')) {
			stopAt(event.target);
		}
	}

	// Rows come and go as the panel opens, shows more and is drawn again: there is always a stop.
	let rowsElement: HTMLElement | undefined = $state();
	$effect(() => {
		const list = rowsElement;
		if (list === undefined) return;
		const keep = (): void => {
			if (tabStop?.isConnected === true && tabStop.tabIndex === 0) return;
			const was = tabStop?.dataset['key'];
			tabStop = undefined;
			const all = goButtons();
			for (const each of all) each.tabIndex = -1;
			stopAt((was === undefined ? undefined : all.find((b) => b.dataset['key'] === was)) ?? all[0]);
		};
		keep();
		const observer = new MutationObserver(keep);
		observer.observe(list, { childList: true, subtree: true });
		return () => {
			observer.disconnect();
		};
	});

	/** Shows every row, with the keyboard on the first that was not shown. */
	async function showAll(): Promise<void> {
		const before = laid.lines.filter((line) => line.kind === 'row').length;
		unfolded = true;
		await tick();
		document
			.getElementById(`${id}-rows`)
			?.querySelectorAll<HTMLElement>('[data-go][data-row]')
			[before]?.focus();
	}

	/** What a line of the panel draws: its header's lines, what it goes to, and its row, but for a container's. */
	interface Drawn {
		readonly lines: readonly DrawnLine<EscapedPath>[];
		readonly go: GoOf | undefined;
		readonly row?: DeclarationRowView;
	}

	/** What each line of the panel draws, by its key. */
	const drawn = $derived(
		new Map(
			laid.lines.map((each): [string, Drawn] => {
				if (each.kind === 'container') {
					const key = containerKey(each.path, each.of, each.depth);
					const holder = each.of.containers[each.depth];
					const target = containerTarget(each.path, each.of, each.depth);
					return [
						key,
						{
							lines:
								holder === undefined
									? []
									: [drawContainer(holder, compact, each.of.side, each.path)],
							go: target === undefined ? undefined : { path: each.path, target, key }
						}
					];
				}
				const key = rowKey(each.path, each.row);
				return [
					key,
					{
						lines: drawRow(each.row, each.path, compact),
						go: { path: each.path, target: rowTarget(each.path, each.row), key },
						row: each.row
					}
				];
			})
		)
	);
</script>

{#snippet code(
	line: DrawnLine<EscapedPath>,
	path: EscapedPath,
	row: DeclarationRowView,
	depth: number | undefined,
	target: Target | undefined,
	key: string,
	pair: boolean
)}
	<div
		class="code-line"
		class:removed={pair && line.kind === 'removed'}
		class:added={pair && line.kind === 'added'}
		use:cellOf={{ line, key }}
	>
		{#if pair}<span class="sign" aria-hidden="true">
				{line.kind === 'removed' ? '−' : '+'}
			</span>{/if}<HeaderCode
			class={depth !== undefined || line.source === undefined ? 'muted' : ''}
			pieces={piecesOf(line, path, row, depth)}
			marks={line.kind === 'removed' ? 'removed' : 'added'}
			link={line.own === undefined || line.header === 'old' || target === undefined
				? undefined
				: {
						start: line.own.start,
						length: line.own.length,
						target: `${id}-rows`,
						label:
							depth === undefined
								? `Go to the lines of ${target.name}`
								: `${target.said}. Go to its lines`,
						title: 'Go to its lines',
						onclick: (event: MouseEvent) => {
							event.preventDefault();
							ongo(path, target.at);
						}
					}}
			go={depth === undefined ? undefined : key}
		/>
	</div>
{/snippet}

{#snippet namesRow(key: string)}
	{#if menu?.key === key}
		{@const shown = menu}
		<li class="under">
			<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
			<div
				class="line-menu"
				data-line-menu
				role="group"
				tabindex="-1"
				aria-label="Names in the header of {shown.words}: choose one to see where it is defined"
				bind:this={menuElement}
				onkeydown={(event) => {
					if (event.key === 'Escape') {
						event.preventDefault();
						event.stopPropagation();
						closeNames();
					}
				}}
			>
				<span class="muted">Names in the header of {shown.words}</span>
				<NamesMenu
					read={shown.read}
					onpick={(name: NameOnLine) => {
						const picked = menuNames[name.column];
						if (picked !== undefined) peekAt({ line: picked.line, key: shown.key }, picked.placed);
					}}
				/>
				<button type="button" class="small quiet tool" onclick={closeNames}> Cancel </button>
			</div>
		</li>
	{/if}
{/snippet}

{#snippet rowMenuOf(path: EscapedPath, row: DeclarationRowView, key: string, target: Target)}
	{#if rowMenu === key && canComment}
		{@const words = `${row.kind} ${row.name}`}
		<li class="under">
			<!-- Escape anywhere in the menu puts it away: one listener for its buttons. -->
			<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
			<div
				class="line-menu"
				data-line-menu
				role="group"
				tabindex="-1"
				id="{id}-row-menu"
				aria-label="{words}: comment, flag or ask"
				bind:this={rowMenuElement}
				onkeydown={(event) => {
					if (event.key !== 'Escape') return;
					event.preventDefault();
					event.stopPropagation();
					void closeRowMenu(key);
				}}
				onfocusout={(event) => {
					const next = event.relatedTarget;
					if (next instanceof Node && event.currentTarget.contains(next)) return;
					// The window losing the focus leaves the menu as it was.
					if (next === null && !document.hasFocus()) return;
					if (rowMenu === key) rowMenu = undefined;
				}}
			>
				<span class="muted">
					On the lines of <code class="declaration-header">{shortHeader(row)}</code>
				</span>
				<LineActions
					{words}
					onraise={async (kind: 'comment' | 'flag' | 'ask') => {
						switch (kind) {
							case 'comment':
								commentOn(path, row, key);
								return;
							case 'flag':
								await flagRow(path, row, key);
								return;
							case 'ask':
								rowMenu = undefined;
								ongo(path, target.at, 'ask');
								return;
						}
					}}
				/>
				<button
					type="button"
					class="small quiet tool"
					aria-label="Show the change to {words}"
					onclick={() => {
						rowMenu = undefined;
						ongo(path, target.at);
					}}
				>
					Show the change
				</button>
				<button
					type="button"
					class="small quiet tool"
					onclick={() => {
						void closeRowMenu(key);
					}}
				>
					Cancel
				</button>
			</div>
		</li>
	{/if}
{/snippet}

{#snippet commentsOf(path: EscapedPath, row: DeclarationRowView, key: string)}
	{@const saved = savedOn(path, row)}
	<!-- Folded or hidden, the panel draws no box: its lines do, so what is typed stays in sight. -->
	{@const writing = open && commenting?.shown === true ? writingOn(key) : []}
	{#if commenting !== undefined && (saved.length > 0 || writing.length > 0)}
		{@const held = commenting}
		<li class="under comments">
			{#each saved as comment (comment.id)}
				<SavedComment
					comments={held.comments}
					{comment}
					now={held.comments.now}
					shown={version}
					open={held.open}
					panelRow={panelRowOf(key)}
					drawsBox={open && held.shown}
					showNewer={held.showNewer}
					ongone={() => {
						backToRow(key);
					}}
				/>
			{/each}
			{#each writing as each (each.key)}
				<CommentBox
					comments={held.comments}
					writing={each}
					{version}
					open={held.open}
					where="panel"
					declaration={row}
					showNewer={held.showNewer}
					onclosed={() => {
						backToRow(key);
					}}
				/>
			{/each}
		</li>
	{/if}
{/snippet}

<section
	class="declarations"
	{id}
	tabindex="-1"
	aria-label="Declarations changed in {of}"
	aria-describedby={read === undefined ? undefined : `${id}-read`}
>
	<!-- Heard as its description; hidden, so it takes no place on the page. -->
	{#if read !== undefined}
		<span id="{id}-read" hidden>{read ? 'Read' : 'Not read yet'}</span>
	{/if}
	<div class="panel" class:folded={!open}>
		<header class="file-head">
			<h3 id="{id}-heading">
				<button
					type="button"
					class="file-head-toggle quiet tool"
					aria-label="Declarations changed, {counted}"
					aria-expanded={open}
					aria-controls="{id}-rows"
					onclick={() => (toggled = !open)}
				>
					<span class="chevron" aria-hidden="true"></span>
					Declarations changed
				</button>
			</h3>
			<span class="muted order">
				in the order you will read them{#if canComment}<span class="keys-hint">
						{PRESS_HINT}
					</span><span class="touch-hint">{TAP_HINT}</span>{/if}
			</span>
			<div class="file-head-end">
				<span class="muted" aria-hidden="true">{counted}</span>
			</div>
		</header>
		<!-- The listeners are for the chips and names, and clicks on the code: one set serves them all. -->
		<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
		<ul
			id="{id}-rows"
			class="bare rows"
			hidden={!open}
			bind:this={rowsElement}
			aria-labelledby="{id}-heading"
			onkeydown={onKey}
			onfocusin={keepStop}
			onclick={clickName}
			onpointerdown={(event) => {
				pressedBy = event.pointerType;
			}}
			onpointermove={(event) => {
				hoverName(event);
			}}
			onpointerleave={leaveName}
			class:over-name={overName !== undefined}
		>
			{#each laid.lines as each, i (i)}
				{#if each.kind === 'container'}
					{@const key = containerKey(each.path, each.of, each.depth)}
					{@const line = drawn.get(key)?.lines[0]}
					{@const target = drawn.get(key)?.go?.target}
					{#if line !== undefined}
						<li class="row container" class:nested={each.depth > 0}>
							<div class="header">
								{@render code(line, each.path, each.of, each.depth, target, key, false)}
							</div>
							<span class="state"></span>
							<span class="file"></span>
						</li>
						{@render namesRow(key)}
					{/if}
				{:else}
					{@const row = each.row}
					{@const key = rowKey(each.path, row)}
					{@const target = rowTarget(each.path, row)}
					{@const pair = isPair(row)}
					{@const full = shownPath(each.path)}
					{@const parts = partsOf(row)}
					<li class="row" class:pair class:nested={each.depth > 0}>
						<div class="header">
							{#each drawn.get(key)?.lines ?? [] as line, k (k)}
								{@render code(line, each.path, row, undefined, target, key, pair)}
							{/each}
						</div>
						<span class="state">
							<!-- Gives the column the width of the widest word on a wide window, the same in every panel. -->
							<span class="chip sizer" aria-hidden="true">{WIDEST_STATE}</span>
							<button
								type="button"
								class="chip {chipOf(row)}"
								tabindex="-1"
								data-go
								data-row
								data-key={key}
								title={canComment ? 'Comment, flag or ask' : 'Go to its lines'}
								aria-label={canComment
									? `${target.said}. Comment on, flag or ask about it`
									: `${target.said}. Go to its lines`}
								aria-expanded={canComment ? rowMenu === key : undefined}
								aria-controls={canComment && rowMenu === key ? `${id}-row-menu` : undefined}
								onclick={() => {
									if (canComment) void openRowMenu(key);
									else ongo(each.path, target.at);
								}}
							>
								{parts.word}
							</button>
							<!-- Said with the chip's name, as "Renamed from x". -->
							{#if parts.from !== undefined}
								<span class="from" aria-hidden="true">{parts.from}</span>
							{/if}
						</span>
						<span class="file">
							<span class="name" title={full} aria-hidden="true">{fileNames.get(each.path)}</span>
							<span class="visually-hidden">{full}</span>
						</span>
					</li>
					{@render namesRow(key)}
					{@render rowMenuOf(each.path, row, key, target)}
					{@render commentsOf(each.path, row, key)}
				{/if}
			{/each}
		</ul>
		{#if open && laid.more > 0}
			<button type="button" class="quiet small more" onclick={showAll}>
				and {laid.more} more
			</button>
		{/if}
	</div>
</section>

<style>
	/* Among the files, drawn as one: a file's part's border, corners and gap. */
	.declarations {
		margin: var(--space-8) 0 var(--space-16);
		max-width: 100%;
		scroll-margin-top: var(--space-16);
	}

	.declarations:focus {
		outline: none;
	}

	.declarations:focus-visible .panel {
		outline: 2px solid var(--color-accent);
		outline-offset: 2px;
	}

	/* Its rows on a quiet ground, never taken for lines of a file. */
	.panel {
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		background: var(--color-subtle);
	}

	/* The rule under the heading while the rows are open, as under a file's header. */
	.panel:not(.folded) .file-head {
		border-bottom: 1px solid var(--color-border);
	}

	.folded .file-head {
		border-radius: var(--radius);
	}

	/*
	 * The headers first, taking the room; then the states in a column of their
	 * own, as wide in every panel as the widest word needs; and the files last,
	 * never more than a part of the width, wrapping past it.
	 */
	.rows {
		display: grid;
		grid-template-columns: minmax(0, 1fr) max-content fit-content(30%);
		column-gap: var(--space-12);
		margin: 0;
		padding: var(--space-8) var(--space-12);
	}

	.rows[hidden] {
		display: none;
	}

	.row,
	.under {
		grid-column: 1 / -1;
		display: grid;
		grid-template-columns: subgrid;
		align-items: start;
		padding-block: var(--space-2);
	}

	.state {
		display: flex;
		flex-direction: column;
		align-items: stretch;
	}

	/* The state is a word on a small tinted chip, filling its column, the word centred: never colour alone. */
	.chip {
		padding: 0 var(--space-8);
		color: var(--color-text);
		font-family: var(--font-body);
		line-height: var(--line-code);
		text-align: center;
		white-space: nowrap;
		cursor: pointer;
	}

	/* The widest word, on a chip unseen and no taller than nothing: the column's width. */
	.sizer {
		height: 0;
		padding-block: 0;
		border-block-width: 0;
		overflow: hidden;
		visibility: hidden;
		cursor: default;
	}

	/* What a rename or a move was from, quiet under its chip, wrapping within the column. */
	.from {
		contain: inline-size;
		margin-top: var(--space-2);
		color: var(--color-muted);
		font-size: var(--size-small);
		line-height: var(--line-code);
		text-align: center;
		overflow-wrap: anywhere;
	}

	.chip:hover {
		text-decoration: underline;
		text-decoration-color: var(--color-accent);
	}

	.chip.added {
		border-color: var(--color-added);
		background: var(--color-diff-added);
	}

	.chip.removed {
		border-color: var(--color-removed);
		background: var(--color-diff-removed);
	}

	.chip.signature {
		border-color: var(--color-attention-border);
		background: var(--color-attention-background);
	}

	.chip.moved {
		border-color: var(--color-accent);
		background: var(--color-chosen);
	}

	.header {
		min-width: 0;
	}

	/* Under what holds it: indented, with a quiet guide line. */
	.nested .header {
		padding-inline-start: var(--space-12);
		border-inline-start: 1px solid var(--color-border);
	}

	.code-line {
		font-family: var(--font-code);
		font-variant-ligatures: none;
		font-size: var(--size-code);
		line-height: var(--line-code);
		letter-spacing: var(--code-spacing);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		tab-size: 4;
	}

	/* A signature change or a rename: its old header removed over its new one added. */
	.code-line.removed {
		background: var(--color-diff-removed);
	}

	.code-line.added {
		background: var(--color-diff-added);
	}

	.sign {
		display: inline-block;
		width: 1.5ch;
		padding-inline-start: var(--space-4);
		user-select: none;
	}

	/* The file last, quiet. */
	.file {
		display: flex;
		flex-direction: column;
		align-items: flex-end;
		color: var(--color-muted);
		font-size: var(--size-small);
		line-height: var(--line-code);
		text-align: end;
		overflow-wrap: anywhere;
	}

	/* A name under the pointer, underlined (`::highlight(code-name)`), is chosen by a click. */
	.over-name :global(.code-line) {
		cursor: pointer;
	}

	.under {
		padding: 0;
	}

	.line-menu {
		grid-column: 1 / -1;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-4) var(--space-8);
		margin-block: var(--space-4);
		padding: var(--space-4) var(--space-12);
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		background: var(--color-background);
		font-size: var(--size-small);
	}

	.line-menu:focus {
		outline: none;
	}

	/* A row's comments and flags, and the box one is written in, under the whole row. */
	.under.comments {
		display: block;
	}

	/* Where the rows start, as the heading's chevron does, its padding outside. */
	.more {
		margin: calc(-1 * var(--space-4)) 0 var(--space-8) var(--space-4);
	}

	/*
	 * On a narrow window, as wide as the one where a file's part runs the page's
	 * full width (Part.svelte), edge to edge as its lines are: its ground and
	 * its rules above and below, no border at the sides and no corners, its
	 * heading and rows keeping the page's margin at both sides, as the file
	 * headers' words below it do.
	 */
	@media (max-width: 60rem) {
		.declarations {
			max-width: none;
			margin-inline: calc(-1 * var(--page-margin));
		}

		.panel,
		.folded .file-head {
			border-inline: 0;
			border-radius: 0;
		}

		.rows {
			padding-inline: var(--page-margin);
		}

		.more {
			margin-inline-start: calc(var(--page-margin) - var(--space-8));
		}
	}

	/*
	 * On a phone: the header, and under it, at the right, the state, its chip
	 * as wide as its word with what it was from after it, then the file,
	 * wrapping onto a line of their own where there is no room.
	 */
	@media (max-width: 40rem) {
		/* The count on the title's line, at its right; the words on reading it under them, small. */
		.order {
			order: 1;
			flex-basis: 100%;
			font-size: var(--size-small);
		}

		.rows {
			display: block;
		}

		.row {
			display: flex;
			flex-wrap: wrap;
			justify-content: flex-end;
			align-items: baseline;
			gap: var(--space-2) var(--space-8);
			padding-block: var(--space-4);
		}

		.state {
			flex: 0 1 auto;
			flex-direction: row;
			flex-wrap: wrap;
			justify-content: flex-end;
			align-items: baseline;
			min-width: 0;
			gap: 0 var(--space-8);
		}

		.sizer {
			display: none;
		}

		.from {
			contain: none;
			margin-top: 0;
			min-width: 0;
			text-align: start;
		}

		/* Beside the state while it has room for the file's name; on a line of its own where it has not. */
		.file {
			flex: 0 1 auto;
			min-width: 0;
		}

		.header {
			flex-basis: 100%;
		}

		.container .state,
		.container .file {
			display: none;
		}
	}
</style>
