<!--
	Declarations changed (DESIGN 8.7): a panel at the head of a group, listing
	the declarations it changes in the order they are read, gathered by file
	(`core/viewer/declaration-lines.ts`), as diff delver found them in the
	code. It stands among the group's files as one more of them, with a file's
	border, corners and gap, and a heading drawn as a file's header is
	(`file-head` in src/app.css), its count where a file's counts are; its rows
	keep a quietly tinted ground, never drawn as lines of a file: no gutters
	and no line numbers. Each file's rows stand under its path, given once,
	with the middle shortened if it does not fit, and a thin rule above every
	file's but the first. Each row is its header first,
	as code, coloured as in the diff, then at the right its state, on a chip
	in a column of its own, as wide in every panel as "Signature changed"
	needs on a wide window, level with the header's first line, what a rename
	or a move was from under its word. Rows next to each other in one file
	with the same state are a run (`runsOf`), tagged by one chip on its first
	row with a thin line, a bracket, from under it down to its last row; each
	later row's stretch of the line is its own control, tinted only when
	pointed at or given the keyboard. A comment, a box or a menu drawn under a
	row ends a run. A signature change or a
	rename is a small diff of its own, its old header over its new, lined up,
	the words changed marked
	(`core/viewer/declaration-diff.ts`). Rows next to each other that a
	container holds sit indented under it, muted, with a guide line. On a
	narrow window it runs the page's full width, as a file's lines do, its
	words at the page's margin, and on a phone each row is its header, whose
	parameters are shortened, but for a signature change or a rename, shown
	whole, with its state at its right, its chip as wide as its word. The
	long "Signature changed" chip sits above the code on a phone, leaving
	only a run's bracket beside it.

	The declaration's own name in its header goes to its first changed line in
	the diff; a container's own name goes to its lines; every other name in a
	header peeks at its definition, chosen with a click or a tap, as in the
	diff, the old header's looked up in the base. The state chip, or a row's
	stretch of a run's line, is the row's control, as a line's number is a
	line's, and named so: pressed, by pointer,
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
	long panel shows its first rows and "and N more". Only read panels and By file start folded. The
	heading still counts its rows.
-->
<script lang="ts">
	import ReviewSection from './ReviewSection.svelte';
	import ReviewCheck from './ReviewCheck.svelte';
	import type { Viewer } from './viewer.svelte.ts';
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
	import {
		FIRST_ROWS,
		panelLines,
		rowLimit,
		runsOf,
		type PlacedRow
	} from '#lib/core/viewer/declaration-lines.ts';
	import {
		headerLines,
		onHeaderLines,
		shortHeader
	} from '#lib/core/viewer/declaration-comments.ts';
	import type { DraftCommentView } from '#lib/api/schemas.ts';
	import { lineNumberOf, type LineNumber } from '#lib/core/line-number.tiny.ts';
	import type { EscapedPath } from '#lib/core/path-bytes.ts';
	import type { ReportId } from '#lib/core/report-id.tiny.ts';
	import type { ReviewNumber } from '#lib/core/review-number.tiny.ts';
	import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';
	import type { Side } from '#lib/core/side.tiny.ts';
	import { shownPath } from '#lib/core/shown-path.tiny.ts';
	import { tick, untrack } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { columnAt, rangeOf } from './code-column.ts';
	import HeaderCode from './HeaderCode.svelte';
	import DeclarationPath from './DeclarationPath.svelte';
	import { NamesByFile, type LineNames, type LineNamesAnswer } from './line-names.ts';
	import NamesMenu from './NamesMenu.svelte';
	import type { PeekAsk } from './peek.ts';
	import { isPlainClick, ownControlAt, textSelected } from './reader-input.ts';
	import CommentBox from './CommentBox.svelte';
	import LineActions from './LineActions.svelte';
	import SavedComment from './SavedComment.svelte';
	import type { CommentPlace, Comments, Writing } from './comments.svelte.ts';

	let {
		onfiles,
		watch,
		id,
		of,
		rows,
		colours = () => undefined,
		report,
		version,
		latestReview,
		ongo,
		onpeek,
		review,
		readOnly = false,
		ontick,
		commenting,
		onuse
	}: {
		/** The panel's id on the page, unique on it: the place a reader is taken to. */
		id: string;
		onfiles?: (() => void) | undefined;
		watch?: (node: Element) => { destroy: () => void };
		/** What it is of, for its name: a section's name or a file's path. */
		of: string;
		/** Its rows, each with its file, in the order they are read (`inReadingOrder`). */
		rows: readonly PlacedRow<DeclarationRowView, EscapedPath>[];
		/** The colours of a row's headers, by its file and place among the file's rows, once they have come. */
		colours?: (path: EscapedPath, number: number) => RowColoursView | undefined;
		/** The Delve and the version shown, whose code the names in the headers are looked up in. */
		report: ReportId;
		version: RevisionNumber;
		latestReview: ReviewNumber | null;
		/** Goes to a row's lines, or a container's, then, for `c`, `f` or `q`, does there what the key does on a line. */
		ongo: (
			path: EscapedPath,
			at: { readonly side: Side; readonly line: LineNumber },
			then?: 'comment' | 'flag' | 'ask'
		) => void;
		/** Peeks at where a name in a header is defined (DESIGN 8.7). */
		onpeek: (ask: PeekAsk) => void;
		/** Its review control, only where it is a step of reading. */
		review?: ReturnType<Viewer['panelReview']>;
		readOnly?: boolean;
		ontick?: (read: boolean) => Promise<void>;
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
	const PRESS_HINT = ' · Click a badge to comment';
	const TAP_HINT = ' · Tap a badge to comment';

	/** Whether its rows take comments now. */
	const canComment = $derived(commenting?.open === true);

	/** A phone: each row's header with its parameters shortened, its chip as wide as its word. */
	const phone = new MediaQuery('(max-width: 40rem)', false);
	const compact = $derived(phone.current);

	/** In By file there is no review step. The list starts closed. */
	let toggled = $state(false);
	const open = $derived(review?.open ?? toggled);
	let unfolded = $state(false);
	const count = $derived(rows.length);
	const canSkip = $derived(open && count >= FIRST_ROWS && onfiles !== undefined);
	/** How many rows it holds, at the heading's right, where a file's counts are. */
	const counted = $derived(`${String(count)} ${count === 1 ? 'declaration' : 'declarations'}`);
	const laid = $derived(panelLines(rows, rowLimit(count, unfolded)));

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

	/** Finishing a review ends the comparison even while these rows stay mounted. */
	function isNew(row: DeclarationRowView): boolean {
		return row.newSince !== null && row.newSince === latestReview;
	}

	function rowTarget(path: EscapedPath, row: DeclarationRowView): Target {
		const since = isNew(row) ? `, new since review ${String(row.newSince)}` : '';
		return {
			at: row.at,
			name: row.name,
			said: `${stateOf(row)}: ${row.kind} ${row.name}, in ${shownPath(path)}${since}`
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

	/** The boxes drawn under a row: folded or hidden, the panel draws none, its lines do, so what is typed stays in sight. */
	function writingUnder(key: string): readonly Writing[] {
		return open && commenting?.shown === true ? writingOn(key) : [];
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

	let selectedAtPress = false;

	/** A plain click puts the reading keys here without scrolling away from the row. */
	function placeReader(event: MouseEvent): void {
		const atPress = selectedAtPress;
		selectedAtPress = false;
		if (review === undefined || !isPlainClick(event, atPress, textSelected())) return;
		const panel = event.currentTarget;
		if (!(panel instanceof HTMLElement) || ownControlAt(event.target, panel) !== undefined) return;
		review.select();
		panel.focus({ preventScroll: true });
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
			if (under !== undefined && name !== undefined) {
				event.stopPropagation();
				peekAt(under, name);
			}
			return;
		}
		const under = underPoint(event, false);
		if (under === undefined || under.column === undefined) return;
		event.stopPropagation();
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

	/** Whether a row has something drawn under it, a comment, its box or a menu, which ends its run. */
	function drawsUnder(path: EscapedPath, row: DeclarationRowView): boolean {
		const key = rowKey(path, row);
		return (
			menu?.key === key ||
			(rowMenu === key && canComment) ||
			savedOn(path, row).length > 0 ||
			writingUnder(key).length > 0
		);
	}

	/** Each line's place in its run of rows with the same state, by the line's index. */
	const runs = $derived(runsOf(laid.lines, (line) => drawsUnder(line.path, line.row)));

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
				if (each.kind === 'file') return [`${each.path}\u0000file`, { lines: [], go: undefined }];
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
	{@const writing = writingUnder(key)}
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

<!-- The outline and Next step also select this panel with the keyboard. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_click_events_have_key_events -->
<section
	class="declarations"
	{@attach (node: Element) => watch?.(node).destroy}
	onpointerdown={() => {
		selectedAtPress = textSelected();
	}}
	onclick={placeReader}
	{id}
	tabindex="-1"
	aria-label="Declarations changed in {of}"
	aria-describedby={review === undefined ? undefined : `${id}-read`}
>
	<!-- Heard as its description; hidden, so it takes no place on the page. -->
	{#if review !== undefined}
		<span id="{id}-read" hidden>{review.read ? 'Read' : 'Not read yet'}</span>
	{/if}
	<div class="panel">
		<ReviewSection
			{id}
			{open}
			reviewed={review?.read ?? false}
			label="Declarations changed, {counted}"
			ontoggle={() => {
				if (review !== undefined) review.setOpen(!open);
				else toggled = !open;
			}}
		>
			{#snippet title()}Declarations changed{/snippet}
			{#snippet details()}<span class="muted order">
					Review order{#if canComment}<span class="keys-hint">
							{PRESS_HINT}
						</span><span class="touch-hint">{TAP_HINT}</span>{/if}
				</span>
			{/snippet}
			{#snippet controls()}
				{#if canSkip}
					<button type="button" class="small quiet" aria-label="Skip to files" onclick={onfiles}>
						{compact ? 'Files' : 'Skip to files'} <span aria-hidden="true">↓</span>
					</button>
				{/if}
				{#if !compact || !canSkip}
					<span class="muted" aria-hidden="true">
						{compact && review !== undefined ? `(${String(count)})` : counted}
					</span>
				{/if}
				{#if review !== undefined && ontick !== undefined}
					<ReviewCheck
						label="Reviewed: Declarations changed in {of}"
						busy={review.saving}
						{readOnly}
						checked={review.read}
						partial={review.partial}
						{ontick}
					/>
				{/if}{/snippet}
			{#snippet problem()}
				{#if review?.problem !== undefined}
					<p class="problem" role="alert">
						Could not save the declaration review. {review.problem}
					</p>
				{/if}
			{/snippet}<!-- The listeners are for the chips and names, and clicks on the code: one set serves them all. -->
			<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
			<ul
				id="{id}-rows"
				class="bare rows"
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
					{#if each.kind === 'file'}
						{@const path = shownPath(each.path)}
						<!-- Its path, once, where its rows start: the rows name no file of their own. -->
						<li class="file" class:first={each.first} aria-label={path}>
							<DeclarationPath {path} />
						</li>
					{:else if each.kind === 'container'}
						{@const key = containerKey(each.path, each.of, each.depth)}
						{@const line = drawn.get(key)?.lines[0]}
						{@const target = drawn.get(key)?.go?.target}
						{#if line !== undefined}
							<li class="row container" class:nested={each.depth > 0}>
								<div class="header">
									{@render code(line, each.path, each.of, each.depth, target, key, false)}
								</div>
								<span class="state"></span>
							</li>
							{@render namesRow(key)}
						{/if}
					{:else}
						{@const row = each.row}
						{@const key = rowKey(each.path, row)}
						{@const target = rowTarget(each.path, row)}
						{@const pair = isPair(row)}
						{@const parts = partsOf(row)}
						{@const run = runs[i] ?? { first: true, last: true }}
						{@const previous = laid.lines[i - 1]}
						{@const sharedOrigin =
							!run.first && previous?.kind === 'row' && partsOf(previous.row).from === parts.from}
						<li class="row" class:pair class:nested={each.depth > 0}>
							<div class="header">
								{#if isNew(row)}
									<span
										class="chip attention fresh"
										aria-hidden="true"
										title="New since review {row.newSince}"
									>
										New
									</span>
								{/if}
								{#each drawn.get(key)?.lines ?? [] as line, k (k)}
									{@render code(line, each.path, row, undefined, target, key, pair)}
								{/each}
								{#if parts.from !== undefined && !sharedOrigin}
									<span class="phone-origin" aria-hidden="true">
										{#each parts.from.split('/') as segment, index (index)}
											{#if index > 0}/<wbr />{/if}{segment}
										{/each}
									</span>
								{/if}
							</div>
							<span class="state">
								<!-- Gives the column the width of the widest word on a wide window, the same in every panel. -->
								<span class="sizer" aria-hidden="true">{WIDEST_STATE}</span>
								<button
									type="button"
									class="chip {chipOf(row)}"
									class:run={!(run.first && run.last)}
									class:run-first={run.first}
									class:run-last={run.last}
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
									<!-- Its word once for a run: unseen further on, keeping the chip's width. -->
									<span class="word" class:unseen={!run.first}>{parts.word}</span>
									<!-- Said with the chip's name, as "Renamed from x", in the row's own stretch. -->
									{#if parts.from !== undefined}
										<span class="from" aria-hidden="true">{parts.from}</span>
									{/if}
								</button>
							</span>
						</li>
						{@render namesRow(key)}
						{@render rowMenuOf(each.path, row, key, target)}
						{@render commentsOf(each.path, row, key)}
					{/if}
				{/each}
			</ul>
			{#if laid.more > 0}
				<button type="button" class="quiet small more" onclick={showAll}>
					and {laid.more} more
				</button>
			{/if}
		</ReviewSection>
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

	/*
	 * The headers first, taking the room; then the states in a column of their
	 * own, as wide in every panel as the widest word needs.
	 */
	.rows {
		display: grid;
		grid-template-columns: minmax(0, 1fr) max-content;
		column-gap: var(--space-12);
		margin: 0;
		padding: var(--space-8) var(--space-12);
	}

	/* A row's room is its header's: nothing between one row and the next, so a run's bar runs on unbroken. */
	.row,
	.under {
		grid-column: 1 / -1;
		display: grid;
		grid-template-columns: subgrid;
		align-items: start;
	}

	/* A file's name, once, where its rows start, quiet, in the code typeface; a thin rule above the next file's. */
	.file {
		grid-column: 1 / -1;
		padding-block: var(--space-4) var(--space-2);
		color: var(--color-muted);
		font-family: var(--font-code);
		font-variant-ligatures: none;
		font-size: var(--size-small);
		line-height: var(--line-code);
		min-inline-size: 0;
	}

	.file.first {
		padding-top: 0;
	}

	.file:not(.first) {
		margin-top: var(--space-4);
		border-top: 1px solid var(--color-border);
	}

	/* As tall as its row, so a run's chips meet. */
	.state {
		display: flex;
		flex-direction: column;
		align-items: stretch;
		align-self: stretch;
	}

	/*
	 * The state is a word on a small tinted chip, filling its column, the word
	 * centred, level with its header's first line: never colour alone. What a
	 * rename or a move was from is under the word, in the row's control too.
	 * Each state's tint is its chip's ground and edge.
	 */
	button.chip {
		--chip-ground: var(--color-background);
		--chip-edge: var(--color-border);
		display: flex;
		flex-direction: column;
		align-items: stretch;
		justify-content: flex-start;
		margin-top: var(--space-2);
		padding: 0;
		border: 0;
		border-radius: 0;
		background: none;
		color: var(--color-text);
		font-family: var(--font-body);
		line-height: var(--line-code);
		text-align: center;
		white-space: nowrap;
		cursor: pointer;
	}

	.chip.added {
		--chip-ground: var(--color-diff-added);
		--chip-edge: var(--color-added);
	}

	.chip.removed {
		--chip-ground: var(--color-diff-removed);
		--chip-edge: var(--color-removed);
	}

	.chip.signature {
		--chip-ground: var(--color-attention-background);
		--chip-edge: var(--color-attention-border);
	}

	.chip.moved {
		--chip-ground: var(--color-chosen);
		--chip-edge: var(--color-accent);
	}

	/* Its word on a small rounded chip, what it was from under it. */
	.word {
		padding: 0 var(--space-8);
		border: 1px solid var(--chip-edge);
		border-radius: var(--radius-round);
		background: var(--chip-ground);
	}

	/* Its focus ring rounded as its chip is. */
	.chip:not(.run) {
		border-radius: var(--radius-round);
	}

	.chip:not(.run) .from {
		margin-top: var(--space-2);
	}

	/*
	 * A run: one chip, on its first row, and from under it a thin line in the
	 * chip's colour down the column's side nearest the headers, leaving from
	 * under the chip's straight edge, a bracket, to the foot of the last row's
	 * first line, where a short foot turns towards the headers.
	 * Each row's stretch, as tall as its row, is its own control: drawn as no
	 * more than the line until pointed at or given the keyboard, when it
	 * alone takes the chip's tint. What a row was from is beside the line.
	 */
	.chip.run {
		position: relative;
		flex: 1 0 auto;
		border-radius: var(--radius);
	}

	.chip.run:not(.run-first) {
		margin-top: 0;
	}

	.chip.run::before {
		content: '';
		position: absolute;
		top: 0;
		bottom: 0;
		left: calc(var(--line-code) / 2);
		width: 1px;
		background: var(--chip-edge);
	}

	.chip.run.run-first::before {
		top: var(--line-code);
	}

	.chip.run.run-last::before {
		bottom: auto;
		height: calc(var(--space-2) + var(--line-code));
	}

	.chip.run.run-last::after {
		content: '';
		position: absolute;
		top: calc(var(--space-2) + var(--line-code) - 1px);
		left: calc(var(--line-code) / 2 - var(--space-12));
		width: var(--space-12);
		height: 1px;
		background: var(--chip-edge);
	}

	.chip.run .from {
		padding-inline-start: var(--space-16);
		text-align: start;
	}

	/* Its word unseen past a run's first row, keeping the chip's width but taking no line. */
	.word.unseen {
		height: 0;
		padding-block: 0;
		border-block-width: 0;
		overflow: hidden;
		visibility: hidden;
	}

	/* Each row's state lit alone when pointed at, and its focus ring over its neighbours'. */
	.chip:hover .word {
		text-decoration: underline;
		text-decoration-color: var(--color-accent);
	}

	.chip:hover .word,
	.chip.run:not(.run-first):hover {
		box-shadow: inset 0 0 0 1px var(--color-accent);
	}

	.chip.run:not(.run-first):hover,
	.chip.run:not(.run-first):focus-visible {
		background: var(--chip-ground);
	}

	/* Keep the raised focus ring below the sticky header. */
	.rows:has(.chip:focus-visible) {
		isolation: isolate;
	}

	.chip:focus-visible {
		z-index: 1;
	}

	.chip:not(.run):focus-visible {
		position: relative;
	}

	/* The widest word, on a chip unseen and no taller than nothing: the column's width. */
	.sizer {
		height: 0;
		margin: 0;
		padding: 0 var(--space-8);
		border-inline: 1px solid var(--color-border);
		font-size: var(--size-small);
		white-space: nowrap;
		overflow: hidden;
		visibility: hidden;
	}

	/* What a rename or a move was from, quiet under its word, wrapping within the column. */
	.phone-origin {
		display: none;
	}

	.from,
	.phone-origin {
		contain: inline-size;
		white-space: normal;
		color: var(--color-muted);
		font-size: var(--size-small);
		line-height: var(--line-code);
		text-align: center;
		overflow-wrap: anywhere;
	}

	.header {
		min-width: 0;
		padding-block: var(--space-2);
	}

	.header:has(.fresh) {
		display: grid;
		grid-template-columns: max-content minmax(0, 1fr);
		column-gap: var(--space-8);
		align-items: start;
	}

	.header > .fresh {
		grid-row: 1;
		grid-column: 1;
		line-height: calc(var(--line-code) - 2px);
	}

	.header:has(.fresh) > :not(.fresh) {
		grid-column: 2;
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

		.panel {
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
	 * On a phone: the header, and at its right, on its first line, the state,
	 * its chip as wide as its word. Give the origin the header's width so
	 * long paths don't wrap a few characters at a time under the chip.
	 */
	@media (max-width: 40rem) {
		/* The dismissible tip above the diff explains the badges once on phones. */
		.order {
			display: none;
		}

		.rows {
			display: block;
		}

		.row {
			display: flex;
			gap: var(--space-8);
		}

		.header {
			flex: 1 1 0;
		}

		/* Give the long signature chip a line above the code. Only a run
		 * needs a gutter, one narrow button wide for each row's bracket. */
		.row:has(.chip.signature) {
			position: relative;
			display: grid;
			grid-template-columns: minmax(0, 1fr);
			gap: var(--space-4);
		}

		.row:has(.chip.signature.run) {
			grid-template-columns: minmax(0, 1fr) var(--space-24);
		}

		.row:has(.chip.signature.run-first) .state {
			grid-column: 1 / -1;
			grid-row: 1;
			justify-self: end;
		}

		/* Anchor the first stretch to the whole row, keeping the button's
		 * focus ring on the chip and its hit area down the gutter. */
		.chip.signature.run.run-first {
			position: static;
		}

		.chip.signature.run::before,
		.chip.signature.run-last::after {
			left: auto;
			right: var(--space-12);
		}

		.chip.signature.run.run-first::before,
		.chip.signature.run.run-first::after {
			top: calc(var(--space-2) + var(--line-code));
		}

		.chip.signature.run.run-first::after {
			content: '';
			position: absolute;
			right: 0;
			bottom: 0;
			width: var(--space-24);
		}

		.from {
			display: none;
		}

		.phone-origin {
			display: block;
			text-align: start;
		}

		.state {
			flex: none;
		}

		.sizer {
			display: none;
		}

		.container .state {
			display: none;
		}
	}
</style>
