<!--
	Declarations changed (DESIGN 8.7): the declarations a section, or a file,
	changes, as diff delver found them in the code, under a heading that says
	what it lists, drawn as a file's lines are in the diff
	(`core/viewer/declaration-diff.ts`): each row its header as lines of code,
	with a diff's line numbers, markers and colours, and its state as a word at
	its end; a signature change or a rename its old header removed over its new
	one added, lined up, or side by side on one row; a container not itself
	listed muted above what it holds; and each file's rows under a bar with its
	path when the block holds more than one.

	A line's number, and the declaration's own name in its header, go to its
	lines; every other name in a header peeks at its definition, chosen with a
	click, a tap or `g` on the line's number, as in the diff (`PartLines`), the
	old header's looked up in the base. The numbers take the keyboard as a
	diff's do, one stop for Tab and the arrow keys between them; `c`, `f` and
	`q` on one go to the row's first changed line and do there what they do on
	a line. A row whose lines are split between groups
	names the others as quiet links. A long list shows its first rows and "and
	N more". Open to begin with, unless `folded`, as a file's own block is,
	where the file's lines below say the same; folded, its heading still counts
	its rows.
-->
<script lang="ts">
	import type { DeclarationRowView, GroupKeyView, RowColoursView } from '#lib/api/schemas.ts';
	import { stateWords } from '#lib/core/code/declaration-words.ts';
	import { headerPieces, type HeaderPiece } from '#lib/core/code/header-colours.ts';
	import { nearestName, type NameOnLine } from '#lib/core/code/names-on-line.ts';
	import { textColumnOf } from '#lib/core/code/text-column.tiny.ts';
	import {
		drawContainer,
		drawRow,
		fileLinesOf,
		placedNames,
		type DrawnLine,
		type DrawnPair,
		type PlacedName
	} from '#lib/core/viewer/declaration-diff.ts';
	import { blockLines, rowLimit, type BlockLine } from '#lib/core/viewer/declaration-lines.ts';
	import { sideNames } from '#lib/core/viewer/side-names.ts';
	import { lineNumberOf, type LineNumber } from '#lib/core/line-number.tiny.ts';
	import type { EscapedPath } from '#lib/core/path-bytes.ts';
	import type { ReportId } from '#lib/core/report-id.tiny.ts';
	import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';
	import type { Side } from '#lib/core/side.tiny.ts';
	import { shownPath } from '#lib/core/shown-path.tiny.ts';
	import PathText from '#lib/ui/PathText.svelte';
	import { tick } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { columnAt, rangeOf } from './code-column.ts';
	import HeaderCode from './HeaderCode.svelte';
	import { NamesByFile, type LineNames, type LineNamesAnswer } from './line-names.ts';
	import NamesMenu from './NamesMenu.svelte';
	import type { PeekAsk } from './peek.ts';

	let {
		id,
		of,
		files,
		folded,
		groupName,
		colours = () => undefined,
		report,
		version,
		split = false,
		ongo,
		ongroup,
		onpeek
	}: {
		/** A name for its parts on the page, unique on it. */
		id: string;
		/** What it is of, for its name: a section's name or a file's path. */
		of: string;
		files: readonly { readonly path: EscapedPath; readonly rows: readonly DeclarationRowView[] }[];
		/** Whether it starts folded: a file's own, or a section's of one file. */
		folded: boolean;
		/** The name of another group a row is also listed in. */
		groupName: (group: GroupKeyView) => string;
		/** The colours of a row's headers, by its file and place among the file's rows, once they have come. */
		colours?: (path: EscapedPath, number: number) => RowColoursView | undefined;
		/** The Delve and the version shown, whose code the names in the headers are looked up in. */
		report: ReportId;
		version: RevisionNumber;
		/** Whether lines are drawn side by side. */
		split?: boolean;
		/** Goes to a row's lines, or a container's, then, for `c`, `f` or `q`, does there what the key does on a line. */
		ongo: (
			path: EscapedPath,
			at: { readonly side: Side; readonly line: LineNumber },
			then?: 'comment' | 'flag' | 'ask'
		) => void;
		/** Goes to another group that lists a row. */
		ongroup: (group: GroupKeyView) => void;
		/** Peeks at where a name in a header is defined (DESIGN 8.7). */
		onpeek: (ask: PeekAsk) => void;
	} = $props();

	const names = sideNames(undefined);
	const SIDES: readonly Side[] = ['old', 'new'];
	/** A phone: one line a row, and one gutter, as the diff has there. */
	const phone = new MediaQuery('(max-width: 40rem)', false);
	const compact = $derived(phone.current);
	const sideBySide = $derived(split && !compact);

	/** Opened or closed by the reader; until then, as `folded` says. */
	let toggled = $state<boolean | undefined>();
	const open = $derived(toggled ?? !folded);
	let unfolded = $state(false);
	const count = $derived(files.reduce((n, f) => n + f.rows.length, 0));
	const laid = $derived(blockLines(files, rowLimit(count, unfolded)));

	type Line = BlockLine<DeclarationRowView, EscapedPath>;

	/** The block's lines file by file: each file's path, whether its bar is drawn, and its lines. */
	const segments = $derived.by(() => {
		const out: { path: EscapedPath; named: boolean; lines: Line[] }[] = [];
		for (const line of laid.lines) {
			if (line.kind === 'file') {
				out.push({ path: line.path, named: true, lines: [] });
				continue;
			}
			let last = out.at(-1);
			if (last === undefined) {
				const path = files.find((f) => f.rows.length > 0)?.path;
				if (path === undefined) continue;
				last = { path, named: false, lines: [] };
				out.push(last);
			}
			last.lines.push(line);
		}
		return out;
	});

	function stateOf(row: DeclarationRowView): string {
		return stateWords(row.state, (path) => shownPath(path));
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

	/** The side whose number is a line's button: the new, unless it is only on the old. */
	function buttonSide(line: DrawnLine<EscapedPath>): Side {
		return line.new === undefined ? 'old' : 'new';
	}

	/** A line's number in words, with its file's name when that is not the block's. */
	function lineWords(line: DrawnLine<EscapedPath>, side: Side): string {
		const number = side === 'old' ? line.old : line.new;
		const file = line.elsewhere === undefined ? '' : ` of ${shownPath(line.elsewhere)}`;
		return `line ${String(number ?? '')}${file} ${names[side].inSentence}`;
	}

	/**
	 * What a line's number and its own name go to: a row, or a container, by
	 * where its lines are, and what its number says before where its line is.
	 */
	interface Target {
		readonly at: { readonly side: Side; readonly line: LineNumber };
		readonly name: string;
		readonly said: (line: DrawnLine<EscapedPath>) => string;
		/** Its row's place among its file's rows, and which of the row's lines it is: the same however it is drawn. */
		readonly row: number;
		readonly of: string;
	}

	/** Where a target's row is, the same however the block is drawn. */
	function rowPlace(path: EscapedPath, target: Target): string {
		return `${path}\u0000${String(target.row)}`;
	}

	/** A row's: its state, and its name on the line, the old one on a rename's old header. */
	function rowTarget(row: DeclarationRowView): Target {
		return {
			at: row.at,
			row: row.number,
			of: 'row',
			name: row.name,
			said: (line) =>
				`${stateOf(row)}: ${line.header === 'old' && row.state.kind === 'renamed' ? row.state.from : row.name}`
		};
	}

	/** A container's, on its row's side, its first line: none where it is not on that side. */
	function containerTarget(row: DeclarationRowView, depth: number): Target | undefined {
		const holder = row.containers[depth];
		const line = holder?.[row.side];
		if (holder === undefined || line === undefined || line === null) return undefined;
		return {
			at: { side: row.side, line },
			row: row.number,
			of: `holder ${String(depth)}`,
			name: holder.name,
			said: () => `${holder.kind} ${holder.name}`
		};
	}

	/**
	 * What a line's number says to a screen reader, short, as a diff's line
	 * number is: the row's state and its name on that line, or a container's
	 * kind and name, and where the line is. The code beside it is read as it
	 * is, and its marker, unlike the diff's, says nothing, since the state
	 * says it.
	 */
	function numberLabel(line: DrawnLine<EscapedPath>, target: Target, side: Side): string {
		return `${target.said(line)}, ${lineWords(line, side)}. Go to its lines`;
	}

	/** The key a container's line's names menu is kept by. */
	function containerKey(path: EscapedPath, row: DeclarationRowView, depth: number): string {
		return `${path}\u0000${String(row.number)}\u0000holder${String(depth)}`;
	}

	/** The key a line's names menu is kept by, the same across a redraw. */
	function keyOf(path: EscapedPath, row: DeclarationRowView, k: number): string {
		return `${path}\u0000${String(row.number)}\u0000${String(k)}`;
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

	/** What the names menu shows of a line: its names, each at where it is drawn. */
	async function menuNames(line: DrawnLine<EscapedPath>): Promise<LineNamesAnswer> {
		const found = await namesOf(line);
		if (found.kind !== 'placed') return found;
		return {
			kind: 'names',
			names: found.placed.map((p) => ({ name: p.name, column: textColumnOf(p.start) }))
		};
	}

	/** What a cell of code shows: its line, and its number's key and side. */
	interface Cell {
		readonly line: DrawnLine<EscapedPath>;
		readonly key: string;
		readonly side: Side;
	}

	/** What each cell of code shows, to find the names in it. */
	const cells = new WeakMap<Element, Cell>();
	function cellOf(node: HTMLElement, held: Cell) {
		cells.set(node, held);
		return {
			update(next: Cell) {
				cells.set(node, next);
			}
		};
	}

	/** A line's number by its key and side, which its names come back to. */
	function buttonOf(key: string, side: Side): HTMLButtonElement | undefined {
		return numberButtons().find(
			(button) => button.dataset['key'] === key && button.dataset['side'] === side
		);
	}

	/** What a line's number is of: its line, and its file and what it goes to there. */
	interface NumberOf {
		readonly line: DrawnLine<EscapedPath>;
		readonly path: EscapedPath;
		readonly target: Target;
	}

	/** What each line's number is of, for the keys on it. */
	const numbers = new WeakMap<Element, NumberOf>();
	function numberOf(node: HTMLElement, held: NumberOf) {
		numbers.set(node, held);
		return {
			update(next: NumberOf) {
				numbers.set(node, next);
			}
		};
	}

	/** The names menu open under a line: its key and side, the line and its number. */
	let menu = $state.raw<{
		key: string;
		side: Side;
		line: DrawnLine<EscapedPath>;
		/** Its number in words. */
		words: string;
	}>();
	let menuElement: HTMLElement | undefined = $state();

	async function showNames(button: HTMLButtonElement): Promise<void> {
		const held = numbers.get(button);
		const key = button.dataset['key'];
		const side = button.dataset['side'];
		if (held === undefined || key === undefined || (side !== 'old' && side !== 'new')) return;
		menu = { key, side, line: held.line, words: lineWords(held.line, side) };
		await tick();
		menuElement?.focus({ preventScroll: true });
	}

	function closeNames(): void {
		const was = menu;
		menu = undefined;
		if (was !== undefined) buttonOf(was.key, was.side)?.focus();
	}

	/** Peeks at a name in a header, the keyboard on its line's number to come back to. */
	function peekAt(
		at: { readonly line: DrawnLine<EscapedPath>; readonly key: string; readonly side: Side },
		name: Placed,
		others?: readonly Placed[]
	): void {
		const { source } = at.line;
		if (source === undefined) return;
		menu = undefined;
		buttonOf(at.key, at.side)?.focus({ preventScroll: true });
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

	/** A cell of code under a point, its line and code, and the column of what is drawn there. */
	function underPoint(event: MouseEvent, exact: boolean) {
		const cell = event.target instanceof Element ? event.target.closest('td.code') : null;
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

	// The keyboard: the numbers in order, as a diff's are.

	function numberButtons(): HTMLButtonElement[] {
		const rows = document.getElementById(`${id}-rows`);
		return rows === null ? [] : [...rows.querySelectorAll<HTMLButtonElement>('button.line-go')];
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
		const button =
			event.target instanceof HTMLButtonElement && event.target.matches('button.line-go')
				? event.target
				: undefined;
		if (button === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
		const all = numberButtons();
		const at = all.indexOf(button);
		const side = button.dataset['side'];
		const next = (step: 1 | -1): HTMLButtonElement | undefined => {
			for (let i = at + step; i >= 0 && i < all.length; i += step) {
				const each = all[i];
				if (!sideBySide || each?.dataset['side'] === side) return each;
			}
			return all[at + step];
		};
		switch (event.key) {
			case 'g': {
				event.preventDefault();
				// The page's own `g` goes to the lines of the file the person is on: not here.
				event.stopPropagation();
				void showNames(button);
				return;
			}
			case 'c':
			case 'f':
			case 'q': {
				// As on the line in the diff the number goes to, a row's first changed line: not on the
				// lines of the file the person is on, as the page's own keys are elsewhere.
				event.preventDefault();
				event.stopPropagation();
				const held = numbers.get(button);
				if (held !== undefined) ongo(held.path, held.target.at, keyDoes(event.key));
				return;
			}
			case 'ArrowDown':
			case 'ArrowUp': {
				event.preventDefault();
				next(event.key === 'ArrowDown' ? 1 : -1)?.focus();
				return;
			}
			case 'ArrowLeft':
			case 'ArrowRight': {
				if (!sideBySide) return;
				event.preventDefault();
				const other = button
					.closest('tr')
					?.querySelector<HTMLButtonElement>(
						`button.line-go[data-side="${event.key === 'ArrowLeft' ? 'old' : 'new'}"]`
					);
				other?.focus();
				return;
			}
			default:
				return;
		}
	}

	/**
	 * The one number Tab stops at, as in a diff's lines (`PartLines`): the
	 * one the keyboard was last on, or the first. The arrow keys move between
	 * them; a row's own name, which does what its number does, is no stop.
	 * Drawn again, as side by side, on a phone or regrouped, the block keeps
	 * it, found by its place, or else a number of its row, and the first only
	 * when its row is gone.
	 */
	let tabStop: HTMLButtonElement | undefined;
	function stopAt(button: HTMLButtonElement | undefined): void {
		if (button === undefined || button === tabStop) return;
		if (tabStop !== undefined) tabStop.tabIndex = -1;
		button.tabIndex = 0;
		tabStop = button;
	}

	function keepStop(event: FocusEvent): void {
		if (event.target instanceof HTMLButtonElement && event.target.matches('button.line-go')) {
			stopAt(event.target);
		}
	}

	// Rows come and go as the block opens, shows more and is drawn again: there is always a stop.
	let rowsElement: HTMLElement | undefined = $state();
	$effect(() => {
		const rows = rowsElement;
		if (rows === undefined) return;
		const keep = (): void => {
			if (tabStop?.isConnected === true) return;
			const was = tabStop;
			tabStop = undefined;
			const all = numberButtons();
			const place = was?.dataset['place'];
			const row = was?.dataset['row'];
			stopAt(
				(place === undefined ? undefined : all.find((b) => b.dataset['place'] === place)) ??
					(row === undefined ? undefined : all.find((b) => b.dataset['row'] === row)) ??
					all[0]
			);
		};
		keep();
		const observer = new MutationObserver(keep);
		observer.observe(rows, { childList: true, subtree: true });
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
			?.querySelectorAll<HTMLElement>('button.line-go[data-first]')
			[before]?.focus();
	}

	function go(path: EscapedPath, target: Target): void {
		ongo(path, target.at);
	}

	/** The side a row's state ends on, side by side: the new, unless it has none. */
	function endsOn(pair: DrawnPair<EscapedPath>): Side {
		return pair.new === undefined ? 'old' : 'new';
	}
</script>

{#snippet number(
	line: DrawnLine<EscapedPath> | undefined,
	side: Side,
	path: EscapedPath,
	target: Target | undefined,
	key: string,
	first: boolean
)}
	{@const value = line === undefined ? undefined : side === 'old' ? line.old : line.new}
	{#if line !== undefined && value !== undefined}
		{#if target !== undefined && line.source !== undefined}
			<button
				type="button"
				class="line-go"
				tabindex="-1"
				data-key={key}
				data-side={side}
				data-row={rowPlace(path, target)}
				data-place={`${rowPlace(path, target)}\u0000${target.of}\u0000${side}\u0000${String(value)}`}
				use:numberOf={{ line, path, target }}
				data-first={first ? '' : undefined}
				title="Go to its lines"
				aria-label={numberLabel(line, target, side)}
				onclick={() => {
					go(path, target);
				}}
			>
				{#if line.elsewhere === undefined}{value}{/if}
			</button>
		{:else}
			<span>{value}</span>
		{/if}
	{/if}
{/snippet}

{#snippet marker(line: DrawnLine<EscapedPath> | undefined)}
	{#if line?.kind === 'added'}<span aria-hidden="true">
			+
		</span>{:else if line?.kind === 'removed'}<span aria-hidden="true">−</span>{/if}
{/snippet}

{#snippet code(
	line: DrawnLine<EscapedPath>,
	path: EscapedPath,
	row: DeclarationRowView,
	depth: number | undefined,
	target: Target | undefined
)}
	<HeaderCode
		class={line.kind === 'context' || line.source === undefined ? 'muted' : ''}
		pieces={piecesOf(line, path, row, depth)}
		marks={line.kind === 'removed' ? 'removed' : 'added'}
		link={line.own === undefined || line.header === 'old' || target === undefined
			? undefined
			: {
					start: line.own.start,
					length: line.own.length,
					target: `${id}-rows`,
					label: `Go to the lines of ${target.name}`,
					title: 'Go to its lines',
					onclick: (event: MouseEvent) => {
						event.preventDefault();
						go(path, target);
					}
				}}
	/>
{/snippet}

{#snippet ending(row: DeclarationRowView)}
	<span class="ending">
		<span class="state">{stateOf(row)}</span>
		{#if row.others.length > 0}
			<span class="others">
				{#each row.others as other, j (j)}
					<a
						class="quiet aside"
						href="#{id}-rows"
						onclick={(event) => {
							event.preventDefault();
							ongroup(other);
						}}
					>
						also in {groupName(other)}
					</a>
				{/each}
			</span>
		{/if}
	</span>
{/snippet}

{#snippet namesRow(key: string, side: Side, columns: number)}
	{#if menu?.key === key && menu.side === side}
		{@const shown = menu}
		<tr class="under">
			<td colspan={columns}>
				<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
				<div
					class="line-menu"
					data-line-menu
					role="group"
					tabindex="-1"
					aria-label="Names on {shown.words}: choose one to see where it is defined"
					bind:this={menuElement}
					onkeydown={(event) => {
						if (event.key === 'Escape') {
							event.preventDefault();
							event.stopPropagation();
							closeNames();
						}
					}}
				>
					<span class="muted">Names on {shown.words}</span>
					<NamesMenu
						read={() => menuNames(shown.line)}
						onpick={(name: NameOnLine) => {
							const placed = placedKept.get(shown.line)?.find((p) => p.start === name.column);
							if (placed !== undefined) peekAt(shown, placed);
						}}
					/>
					<button type="button" class="small quiet tool" onclick={closeNames}> Cancel </button>
				</div>
			</td>
		</tr>
	{/if}
{/snippet}

<section class="declarations" aria-label="Declarations changed in {of}">
	<h3 class="label">
		<button
			type="button"
			class="quiet small"
			aria-expanded={open}
			aria-controls="{id}-rows"
			onclick={() => (toggled = !open)}
		>
			<span class="chevron" aria-hidden="true"></span>
			Declarations changed
			<span class="muted">{count}</span>
		</button>
	</h3>
	<div id="{id}-rows" hidden={!open} bind:this={rowsElement}>
		<!-- The listeners are for the numbers, which are buttons, and clicks on the code: one set serves them all. -->
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="box card"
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
			{#each segments as segment (segment.path)}
				{@const columns = sideBySide ? 6 : compact ? 3 : 4}
				{#if segment.named}
					<div class="bar"><PathText path={segment.path} /></div>
				{/if}
				<table
					class="read-only-lines declaration-lines"
					class:split={sideBySide}
					aria-label="Declarations changed in {shownPath(segment.path)}"
				>
					{#if sideBySide}
						<colgroup>
							<col class="number-column" />
							<col class="marker-column" />
							<col />
							<col class="number-column" />
							<col class="marker-column" />
							<col />
						</colgroup>
						<thead class="visually-hidden">
							<tr>
								<th scope="col">{names.old.line}</th>
								<th scope="col">{names.old.change}</th>
								<th scope="col">{names.old.heading}</th>
								<th scope="col">{names.new.line}</th>
								<th scope="col">{names.new.change}</th>
								<th scope="col">{names.new.heading}</th>
							</tr>
						</thead>
					{:else}
						<colgroup>
							<col class="number-column" />
							{#if !compact}<col class="number-column" />{/if}
							<col class="marker-column" />
							<col />
						</colgroup>
						<thead class="visually-hidden">
							<tr>
								{#if compact}
									<th scope="col">Line</th>
								{:else}
									<th scope="col">{names.old.line}</th>
									<th scope="col">{names.new.line}</th>
								{/if}
								<th scope="col">Change</th>
								<th scope="col">Code</th>
							</tr>
						</thead>
					{/if}
					<tbody>
						{#each segment.lines as each, i (i)}
							{#if each.kind === 'context'}
								{@const holder = each.of.containers[each.depth]}
								{#if holder !== undefined}
									{@const line = drawContainer(holder, compact, each.of.side, segment.path)}
									{@const target = containerTarget(each.of, each.depth)}
									{@const key = containerKey(segment.path, each.of, each.depth)}
									{@const own = each.of.side}
									<tr class="context" data-key={key}>
										{#if sideBySide}
											{#each SIDES as side (side)}
												<td class="number" class:side-start={side === 'new'}>
													{@render number(
														line,
														side,
														segment.path,
														side === own ? target : undefined,
														key,
														false
													)}
												</td>
												<td class="marker"></td>
												{#if side === own}
													<td class="code" use:cellOf={{ line, key, side: own }}>
														{@render code(line, segment.path, each.of, each.depth, target)}
													</td>
												{:else}
													<!-- The other side's is its code alone: its names are looked up on its own side. -->
													<td class="code">
														{@render code(line, segment.path, each.of, each.depth, undefined)}
													</td>
												{/if}
											{/each}
										{:else}
											{#if compact}
												<td class="number">
													{@render number(line, own, segment.path, target, key, false)}
												</td>
											{:else}
												{#each SIDES as side (side)}
													<td class="number">
														{@render number(
															line,
															side,
															segment.path,
															side === own ? target : undefined,
															key,
															false
														)}
													</td>
												{/each}
											{/if}
											<td class="marker"></td>
											<td class="code" use:cellOf={{ line, key, side: own }}>
												{@render code(line, segment.path, each.of, each.depth, target)}
											</td>
										{/if}
									</tr>
									{@render namesRow(key, own, columns)}
								{/if}
							{:else if each.kind === 'row'}
								{@const row = each.row}
								{@const drawing = drawRow(row, segment.path, compact)}
								{@const target = rowTarget(row)}
								{#if sideBySide}
									{#each drawing.pairs as pair, k (k)}
										{@const key = keyOf(segment.path, row, k)}
										{@const last = k === drawing.pairs.length - 1}
										{@const main = endsOn(pair)}
										<tr class="pair" data-key={key}>
											{#each SIDES as side (side)}
												{@const line = side === 'old' ? pair.old : pair.new}
												{@const kind =
													line === undefined
														? 'empty'
														: line.kind === 'removed'
															? 'deleted'
															: line.kind}
												<td class="number cell-{kind}" class:side-start={side === 'new'}>
													{#if line !== undefined && (line.kind !== 'plain' || side === 'new')}
														{@render number(
															line,
															side,
															segment.path,
															target,
															key,
															k === 0 && side === main
														)}
													{:else if line !== undefined}
														<span>{line.old}</span>
													{/if}
												</td>
												<td class="marker cell-{kind}">{@render marker(line)}</td>
												{#if line === undefined}
													<td class="code cell-empty"></td>
												{:else}
													<td
														class="code cell-{kind}"
														use:cellOf={{ line, key, side: line.kind === 'plain' ? 'new' : side }}
													>
														{@render code(line, segment.path, row, undefined, target)}
														{#if last && main === side}{@render ending(row)}{/if}
													</td>
												{/if}
											{/each}
										</tr>
										{@render namesRow(key, 'old', columns)}
										{@render namesRow(key, 'new', columns)}
									{/each}
								{:else}
									{#each drawing.lines as line, k (k)}
										{@const key = keyOf(segment.path, row, k)}
										<tr
											class:added={line.kind === 'added'}
											class:deleted={line.kind === 'removed'}
											data-key={key}
										>
											{#if compact}
												<td class="number">
													{@render number(
														line,
														buttonSide(line),
														segment.path,
														target,
														key,
														k === 0
													)}
												</td>
											{:else}
												<td class="number">
													{#if line.kind === 'plain'}<span>{line.old}</span>{:else}{@render number(
															line,
															'old',
															segment.path,
															target,
															key,
															k === 0
														)}{/if}
												</td>
												<td class="number">
													{@render number(line, 'new', segment.path, target, key, k === 0)}
												</td>
											{/if}
											<td class="marker">{@render marker(line)}</td>
											<td class="code" use:cellOf={{ line, key, side: buttonSide(line) }}>
												{@render code(line, segment.path, row, undefined, target)}
												{#if k === drawing.lines.length - 1}{@render ending(row)}{/if}
											</td>
										</tr>
										{@render namesRow(key, buttonSide(line), columns)}
									{/each}
								{/if}
							{/if}
						{/each}
					</tbody>
				</table>
			{/each}
		</div>
		{#if laid.more > 0}
			<button type="button" class="quiet small more" onclick={showAll}>
				and {laid.more} more
			</button>
		{/if}
	</div>
</section>

<style>
	.declarations {
		margin-block: var(--space-8) var(--space-12);
		max-width: 100%;
	}

	h3 {
		margin: 0;
	}

	.box {
		margin-top: var(--space-4);
		overflow: hidden;
	}

	/* A file's bar, as a file's lines sit under its bar in the diff. */
	.bar {
		padding: var(--space-4) var(--space-12);
		background: var(--color-subtle);
		border-bottom: 1px solid var(--color-border);
		font-size: var(--size-small);
		font-weight: var(--weight-semibold);
		overflow-wrap: anywhere;
	}

	.bar:not(:first-child) {
		border-top: 1px solid var(--color-border);
	}

	/* A container, for context: muted, as unchanged lines are quiet. */
	.context .number,
	.context .code {
		color: var(--color-muted);
	}

	/* A line's number goes to its lines: it looks like the number until pointed at, when it is a link. */
	.line-go {
		display: block;
		width: 100%;
		margin: 0;
		padding: 0;
		border: 0;
		border-radius: var(--radius-small);
		background: none;
		color: inherit;
		font: inherit;
		line-height: inherit;
		text-align: right;
		cursor: pointer;
	}

	.line-go:hover {
		background: none;
		text-decoration: underline;
		text-decoration-color: var(--color-accent);
	}

	.line-go:focus-visible {
		outline-offset: 0;
	}

	/* The number the keyboard is on is marked however it got there, as a diff's is. */
	.line-go:focus {
		box-shadow: inset 3px 0 0 var(--color-accent);
		font-weight: var(--weight-semibold);
	}

	/* A name under the pointer, underlined (`::highlight(code-name)`), is chosen by a click. */
	.over-name :global(td.code) {
		cursor: pointer;
	}

	/* The state ends the row, in words, never colour alone. */
	.ending {
		font-family: var(--font-body);
		font-size: var(--size-small);
		letter-spacing: normal;
		white-space: normal;
	}

	.state {
		margin-inline-start: var(--space-8);
		font-weight: var(--weight-semibold);
	}

	.others .aside {
		margin-inline-start: var(--space-8);
	}

	.under td {
		border-block: 1px solid var(--color-border);
		background: var(--color-subtle);
	}

	.line-menu {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-4) var(--space-8);
		padding: var(--space-4) var(--space-12);
		font-family: var(--font-body);
		font-size: var(--size-small);
		letter-spacing: normal;
	}

	.line-menu:focus {
		outline: none;
	}

	.more {
		margin-top: var(--space-4);
	}

	/*
	 * Lines without their numbers (`lineNumbers`, DESIGN 8.2), as a diff's are
	 * (`PartLines`): the number cells stay, with no width, so they are still
	 * read out, and each number's button lies over its marker, whose sign is
	 * drawn over it and lets a press through. The same rules twice, once for the choice and once for a narrow window left automatic, and the two copies must stay the same.
	 */
	:global(:root[data-line-numbers='hidden']) .declaration-lines {
		& .number-column {
			width: 0;
		}

		& td.number {
			width: 0;
			padding: 0;
		}

		& td.number > span {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
			white-space: nowrap;
		}

		& .marker-column {
			width: 1.75rem;
		}

		/* A line is one line tall, blank or not, with no number in the flow to make it so. */
		& td.marker {
			height: 1lh;
		}

		/* Overflow hidden, so a long number, drawn clear, never spills over the code to catch a tap. */
		& .line-go {
			position: relative;
			width: 1.75rem;
			overflow: hidden;
			color: transparent;
		}

		/* An unchanged line's marker cell has a faint ground and a hairline at its edge, all of a wrapped line's height, so the place to go from can be seen. */
		& tr:not(.pair, .added, .deleted) td.marker,
		& td.cell-plain.marker,
		& td.cell-context.marker {
			background: linear-gradient(to left, var(--color-border) 1px, var(--color-subtle) 1px);
		}

		/* Only where a pointer hovers, as a tap leaves a hover behind, and never over the focus's bar. */
		@media (hover: hover) {
			& .line-go:hover:not(:focus) {
				box-shadow: inset 0 0 0 1px var(--color-accent);
			}
		}

		& td.marker > span[aria-hidden='true'] {
			position: relative;
			pointer-events: none;
		}
	}

	@media (max-width: 60rem) {
		:global(:root:not([data-line-numbers='shown'])) .declaration-lines {
			& .number-column {
				width: 0;
			}

			& td.number {
				width: 0;
				padding: 0;
			}

			& td.number > span {
				position: absolute;
				width: 1px;
				height: 1px;
				overflow: hidden;
				clip-path: inset(50%);
				white-space: nowrap;
			}

			& .marker-column {
				width: 1.75rem;
			}

			/* A line is one line tall, blank or not, with no number in the flow to make it so. */
			& td.marker {
				height: 1lh;
			}

			/* Overflow hidden, so a long number, drawn clear, never spills over the code to catch a tap. */
			& .line-go {
				position: relative;
				width: 1.75rem;
				overflow: hidden;
				color: transparent;
			}

			/* An unchanged line's marker cell has a faint ground and a hairline at its edge, all of a wrapped line's height, so the place to go from can be seen. */
			& tr:not(.pair, .added, .deleted) td.marker,
			& td.cell-plain.marker,
			& td.cell-context.marker {
				background: linear-gradient(to left, var(--color-border) 1px, var(--color-subtle) 1px);
			}

			/* Only where a pointer hovers, as a tap leaves a hover behind, and never over the focus's bar. */
			@media (hover: hover) {
				& .line-go:hover:not(:focus) {
					box-shadow: inset 0 0 0 1px var(--color-accent);
				}
			}

			& td.marker > span[aria-hidden='true'] {
				position: relative;
				pointer-events: none;
			}
		}
	}

	/* On a phone, where else a row is goes on a line of its own, so the code has the width. */
	@media (max-width: 40rem) {
		.others {
			display: block;
		}

		.others .aside:first-child {
			margin-inline-start: 0;
		}
	}
</style>
