<!--
	One part's lines, as GitHub draws a diff: a table with the line numbers of
	both sides, a + or − beside each changed line so colour is never the only
	sign, its code, and between hunks the unchanged lines that are hidden, with
	what opens them. Of a hunk, the part's own changes are drawn with the
	unchanged lines around them, and the rest is folded into a row that says
	where its changes are, and shows them here, muted, when asked
	(`core/viewer/hunk-folds.ts`); a short run of another place's changes
	beside the part's own is drawn muted in place, its place named at the end
	of its first line. Folds next to each other, with the unchanged lines
	between them, are one row, which opens to show each as it would be on its
	own (`core/viewer/gathered-folds.ts`), and opens whenever one of them is
	opened. Lines new since the previous version say so.

	Unified, the lines are one column, as git writes them. Side by side, the old
	side is on the left and the new on the right, paired as GitHub pairs them
	(`core/viewer/side-by-side.ts`); each row is read left to right, and the
	table's column headers, "Before" and "After", say which side a cell is on;
	in the changes since, the earlier side is named by its start, "Review 1",
	and the other "Now" (`core/viewer/side-names.ts`).
-->
<script lang="ts">
	import type { SectionId } from '#lib/core/section-id.tiny.ts';
	import type { DiscussionView, PlaceView, ShownLineView } from '#lib/api/schemas.ts';
	import { groupKeyId } from '#lib/core/group-key-id.tiny.ts';
	import type { EscapedPath } from '#lib/core/path-bytes.ts';
	import { shownPath } from '#lib/core/shown-path.tiny.ts';
	import type { PartIndex } from '#lib/core/part-index.tiny.ts';
	import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';
	import type { Viewer } from './viewer.svelte.ts';
	import type { BlockState, LineColours, OpenLine } from './part-state.ts';
	import { hiddenCount, nextStep } from './viewer.svelte.ts';
	import { drawLine, type DrawnLine } from './draw-line.ts';
	import { isPutBackDrawn, wholeHunkHidden } from './white-space-notice.ts';
	import { tick } from 'svelte';
	import { SvelteMap, SvelteSet } from 'svelte/reactivity';
	import { chunksOf } from '#lib/core/viewer/chunks.ts';
	import { EXPANSION_STEP, type Direction } from '#lib/core/viewer/expansion.ts';
	import { countOf, formatCount } from '#lib/core/viewer/words.ts';
	import { blockRows, gatherFolds, type GatheredFolds } from '#lib/core/viewer/gathered-folds.ts';
	import { drawnSide, sideBySide, type SideRow } from '#lib/core/viewer/side-by-side.ts';
	import { changedWordsIn, type ChangedWords } from '#lib/core/viewer/changed-words.ts';
	import { sideNames } from '#lib/core/viewer/side-names.ts';
	import type { Quieted } from '#lib/core/viewer/white-space.ts';
	import type { Layout } from '#lib/core/settings.ts';
	import type { Mark } from '#lib/core/search/marks.ts';
	import { ROWS_PER_CHUNK } from '#lib/core/viewer/chunks.ts';
	import { GutterLines, type GutterLine, type GutterRow } from './gutter-lines.ts';
	import { isPlainClick, ownControlAt, textSelected } from './reader-input.ts';
	import type {
		AgentNoteView,
		AgentRequestView,
		DraftCommentView,
		EarlierThreadView
	} from '#lib/api/schemas.ts';
	import {
		byLastLine,
		inSelection,
		lineKey,
		selectionBetween,
		type LineSelection
	} from '#lib/core/review/comment-places.ts';
	import { describeCommentLines } from '#lib/core/review/draft-comment.ts';
	import GitHubComment from './GitHubComment.svelte';

	import CommentBox from './CommentBox.svelte';
	import LineActions from './LineActions.svelte';
	import SavedComment from './SavedComment.svelte';
	import AgentNote from './AgentNote.svelte';
	import EarlierThread from './EarlierThread.svelte';
	import AgentRequest from './AgentRequest.svelte';
	import AskBox from './AskBox.svelte';
	import AsBefore from './AsBefore.svelte';
	import type { Said } from './said.ts';
	import type { AskDraft, Comments, Writing } from './comments.svelte.ts';
	import { parseLineNumber, type LineNumber } from '#lib/core/line-number.tiny.ts';
	import { parseSide, type Side } from '#lib/core/side.tiny.ts';
	import type { PartMarks } from './search.svelte.ts';

	import { bookmarkContext, openedContext, type BookmarkLine } from './bookmark.ts';
	import { handFocusTo } from './hand-focus.ts';
	import { hasPack } from '#lib/core/code/packs.ts';
	import { languageOf } from '#lib/core/highlight/language.ts';
	import { nameAt, namesOnce, nearestName, type NameOnLine } from '#lib/core/code/names-on-line.ts';
	import { columnAt, drawnCode, rangeOf } from './code-column.ts';
	import { LineNames } from './line-names.ts';
	import NamesMenu from './NamesMenu.svelte';
	import type { PeekAsk } from './peek.ts';
	import { reveal } from './page-reveal.ts';

	let {
		bookmarkLine,
		viewer,
		at,
		blocks,
		path,
		previousVersion,
		ongo,
		onsection,
		colours,
		busy,
		layout,
		compactGutter,
		marks,
		comments,
		canComment,
		showNewer,
		canOpenLines,
		onpeek = () => {}
	}: {
		bookmarkLine?: BookmarkLine | undefined;
		viewer: Viewer;
		at: PartIndex;
		blocks: BlockState[];
		/** The colours of its lines that have come; undefined to draw them plain. */
		colours: LineColours | undefined;
		/** Whether colours are on their way: the lines say they are busy until they come. */
		busy: boolean;
		/** One column, or old and new side by side. */
		layout: Layout;
		compactGutter: boolean;
		path: EscapedPath;
		/** The version before this one, for "new since version 1"; null for a first version. */
		previousVersion: RevisionNumber | null;
		/** Goes to the part of this file in another place: another group, or another step of this one. */
		ongo: (place: PlaceView) => void;
		/** Draws the head that stands for a section, where a question about it is shown. */
		onsection: (section: SectionId) => Promise<void>;
		/** A search's matches in the part, to mark; undefined when it has none. */
		marks: PartMarks | undefined;
		/** The reviewer's comments on this Delve, saved and being written. */
		comments: Comments;
		/** Whether a comment can be started here: the Delve is open. */
		canComment: boolean;
		showNewer: () => void;
		/** Whether unchanged lines can be opened: not in a file too large to read them. */
		canOpenLines: boolean;
		/** Peeks at where a name on a line is defined (DESIGN 8.7). */
		onpeek?: (ask: PeekAsk) => void;
	} = $props();

	/**
	 * Whether the old side is the earlier code of the changes since a review
	 * (DESIGN 6.5), read only: comments are written on the current code.
	 */
	const earlierSide = $derived(viewer.since !== undefined);
	/** What each side is called: before and after, or in the changes since its start and now. */
	const names = $derived(sideNames(viewer.since));

	/** The current search match's place, when it is in this part. */
	const current = $derived(viewer.search.current?.at === at ? viewer.search.current : undefined);

	/** A line's matches, to mark on it. */
	function marksOn(line: object): readonly Mark[] | undefined {
		return marks?.lines.get(line);
	}

	/** Whether the match the person is on is on this line, so the page can scroll to it. */
	function holdsCurrent(line: object): boolean {
		return current?.place.kind === 'line' && current.place.line === line;
	}

	// The chunk of a long hunk holding the current match is drawn, wherever it is.
	$effect(() => {
		const place = current?.place;
		if (place?.kind !== 'line' || place.opened) return;
		const block = blocks[place.block];
		if (block === undefined || block.kind === 'hidden') return;
		const shown = viewer.drawnLines(block);
		const holds = (item: Drawn | undefined): boolean =>
			item !== undefined &&
			(item.kind === 'line'
				? item.line === place.line
				: item.removed === place.line || item.added === place.line);
		const row = split
			? pairedRows(shown).findIndex((pair) => holds(pair.old) || holds(pair.new))
			: shown.findIndex(holds);
		if (row < ROWS_PER_CHUNK) return;
		drawn.add(
			`${String(place.block)}:${String(Math.floor(row / ROWS_PER_CHUNK) * ROWS_PER_CHUNK)}`
		);
	});

	const hasFresh = $derived(
		blocks.some(
			(b) =>
				b.kind === 'hunk' &&
				b.lines.some((l) => l.kind !== 'context' && l.home.kind === 'here' && l.home.fresh)
		)
	);
	const hasAsBefore = $derived(
		blocks.some((b) => b.kind === 'hunk' && b.lines.some((l) => isPutBackDrawn(l)))
	);
	/** Whether the badge column is drawn: for lines new since the version before, or put back as before. */
	const hasBadge = $derived(hasFresh || hasAsBefore);
	const badgeHeading = $derived(hasFresh && hasAsBefore ? 'Mark' : hasFresh ? 'New' : 'As before');
	const split = $derived(layout === 'side-by-side');
	/** Columns of one side by side: number, the badge when any line has one, marker and code. */
	const sideColumns = $derived(hasBadge ? 4 : 3);
	const columns = $derived(split ? sideColumns * 2 : sideColumns + (compactGutter ? 0 : 1));

	/** A line drawn, or a white-space change drawn as one unchanged line (`core/viewer/white-space.ts`). */
	type Drawn = Quieted<ShownLineView>;

	/** Each hunk's rows side by side, worked out once rather than for each chunk drawn. */
	const PAIRED = new WeakMap<readonly Drawn[], readonly SideRow<Drawn>[]>();
	function pairedRows(shown: readonly Drawn[]): readonly SideRow<Drawn>[] {
		const kept = PAIRED.get(shown);
		if (kept !== undefined) return kept;
		const rows = sideBySide(shown, drawnSide);
		PAIRED.set(shown, rows);
		return rows;
	}

	/** The words each line of a hunk changed, against the line paired with it. */
	type WordsOn = (line: ShownLineView) => ChangedWords | undefined;

	/**
	 * Each hunk's changed words (`core/viewer/changed-words.ts`), its lines
	 * paired once and each pair compared when one of its lines is drawn. A hunk
	 * drawn with its white-space changes hidden is another list of lines, so
	 * the lines are kept by the list.
	 */
	const WORDS = new WeakMap<readonly Drawn[], WordsOn>();
	function wordsIn(shown: readonly Drawn[], hiding: boolean): WordsOn {
		const kept = WORDS.get(shown);
		if (kept !== undefined) return kept;
		type Quiet = Extract<Drawn, { kind: 'quiet' }>;
		const words = changedWordsIn<ShownLineView | Quiet>(
			shown.map((item) => (item.kind === 'line' ? item.line : item)),
			(line) =>
				line.kind === 'quiet' || line.kind === 'context'
					? { side: 'both' }
					: {
							side: line.kind === 'deleted' ? 'old' : 'new',
							text: line.text,
							markable: !isElsewhere(line)
						},
			hiding
		);
		WORDS.set(shown, words);
		return words;
	}

	/** The line a drawn row stands for, to say where it belongs: a white-space change's removed line. */
	function lineOf(item: Drawn): ShownLineView {
		return item.kind === 'line' ? item.line : item.removed;
	}

	/**
	 * The lines that start a run of another place's changes drawn in place, a
	 * short run beside the part's own, with that place, named once at the end
	 * of the first.
	 */
	const LABELS = new WeakMap<readonly Drawn[], ReadonlyMap<Drawn, PlaceView>>();
	function labelsOf(shown: readonly Drawn[]): ReadonlyMap<Drawn, PlaceView> {
		const kept = LABELS.get(shown);
		if (kept !== undefined) return kept;
		const labels = new SvelteMap<Drawn, PlaceView>();
		for (const [i, item] of shown.entries()) {
			const place = startsElsewhere(shown, i);
			if (place !== undefined) labels.set(item, place);
		}
		LABELS.set(shown, labels);
		return labels;
	}

	const NO_LABELS: ReadonlyMap<Drawn, PlaceView> = new Map();

	/**
	 * Where a place is, in words: another group by its name, a step of it
	 * after; in this part's own group, its step, or what follows the steps.
	 */
	function name(place: PlaceView): string {
		const own = viewer.parts[at]?.part.group;
		if (own !== undefined && groupKeyId(own) === groupKeyId(place.group)) {
			// The Tests group holds only some of its section's steps: name the section.
			const whose = own.kind === 'tests' ? viewer.sectionTitle(own.section) : 'this section';
			return place.step === null
				? `${whose}, after its steps`
				: `step ${String(place.step)} of ${whose}`;
		}
		const group = viewer.groupWithKey(place.group)?.name ?? 'another group';
		return place.step === null ? group : `${group}, step ${String(place.step)}`;
	}

	/** The address of the part a place is, or of its group. */
	function anchorOf(place: PlaceView): string {
		const part = viewer.partOf(place.group, path, place.step);
		return part === undefined
			? (viewer.groupWithKey(place.group)?.anchor ?? '')
			: `part-${String(part)}`;
	}

	/** The rows that gather folds next to each other, with the unchanged lines between them. */
	const gathered = $derived(
		gatherFolds<PlaceView, ShownLineView>(
			blocks,
			(place) => `${groupKeyId(place.group)}/${String(place.step)}`,
			(line) => line.text
		)
	);

	/** Whether a block inside a gathered row shows any of its lines. */
	function showsLines(block: BlockState): boolean {
		switch (block.kind) {
			case 'hidden':
				return block.top.length > 0 || block.bottom.length > 0 || block.bookmark.length > 0;
			case 'elsewhere':
				return block.shown;
			case 'hunk':
				return false;
		}
	}

	/**
	 * Whether a gathered row is open: the person opened it, or something opened
	 * a fold or unchanged lines inside it, such as a search match, a go-to, a
	 * bookmark or a comment, which then shows through it.
	 */
	function isOpen(row: GatheredFolds<PlaceView>): boolean {
		const first = blocks[row.first];
		if (first !== undefined && first.kind !== 'hunk' && first.gatheredOpen) return true;
		for (let b = row.first; b <= row.last; b += 1) {
			const block = blocks[b];
			if (block !== undefined && showsLines(block)) return true;
		}
		return false;
	}

	/** For each block, the index of the gathered row that holds it, if any. */
	const rowOf = $derived(blockRows(gathered, blocks.length));

	/** Whether each gathered row is open, worked out once each time something changes. */
	const rowOpen = $derived(gathered.map(isOpen));

	/** The gathered row that holds block `b`, if any, and whether it is open. */
	function rowAt(
		b: number
	): { readonly row: GatheredFolds<PlaceView>; readonly open: boolean } | undefined {
		const r = rowOf[b];
		const row = r === undefined ? undefined : gathered[r];
		return r === undefined || row === undefined ? undefined : { row, open: rowOpen[r] === true };
	}

	/**
	 * Keeps open the gathered row that holds block `b`, if any, before the
	 * person opens or folds something inside it, so folding the last thing
	 * shown in it leaves the row, and the keyboard, where they are. Only
	 * folding the row itself shuts it; what a search opened it folds again.
	 */
	function keepRowOpen(b: number): void {
		const row = rowAt(b)?.row;
		const first = row === undefined ? undefined : blocks[row.first];
		if (first !== undefined && first.kind !== 'hunk') first.gatheredOpen = true;
	}

	/** Opens a gathered row, or folds it and all it holds again. */
	function toggleGathered(row: GatheredFolds<PlaceView>, opened: boolean): void {
		const first = blocks[row.first];
		if (first === undefined || first.kind === 'hunk') return;
		if (!opened) {
			first.gatheredOpen = true;
			return;
		}
		first.gatheredOpen = false;
		for (let b = row.first; b <= row.last; b += 1) {
			const block = blocks[b];
			if (block?.kind === 'elsewhere') block.shown = false;
			if (block?.kind === 'hidden') {
				block.top = [];
				block.bottom = [];
				block.bookmark = [];
			}
		}
	}

	/**
	 * Where a gathered row is against the part's own lines, for its button's
	 * name, as "Show all" says above or below: one holding all the part is
	 * neither.
	 */
	function whereRowIs(row: GatheredFolds<PlaceView>): string {
		const top = row.first === 0;
		const end = row.last === blocks.length - 1;
		if (top && end) return '';
		return top ? ' above' : end ? ' below' : ' between';
	}

	/** What a gathered row holds that is not all changed: "40 lines here, 5 of them changed, shown in". */
	function gatheredWords(row: GatheredFolds<PlaceView>): string {
		return `${countOf(row.lines, 'line', 'lines')} here, ${formatCount(row.changed)} of them changed, shown in`;
	}

	/** How many saved comments are on unchanged lines a gathered row folds away. */
	function gatheredComments(row: GatheredFolds<PlaceView>): number {
		return blocks
			.slice(row.first, row.last + 1)
			.reduce((sum, block) => sum + (block.kind === 'hidden' ? foldedComments(block) : 0), 0);
	}

	/** A run of changes that belong to another place starts here: say where, once. */
	function startsElsewhere(items: readonly Drawn[], i: number): PlaceView | undefined {
		const item = items[i];
		if (item === undefined) return undefined;
		const line = lineOf(item);
		if (line.kind === 'context' || line.home.kind !== 'elsewhere') return undefined;
		const previous = items[i - 1];
		const before = previous === undefined ? undefined : lineOf(previous);
		if (
			before !== undefined &&
			before.kind !== 'context' &&
			before.home.kind === 'elsewhere' &&
			JSON.stringify(before.home.group) === JSON.stringify(line.home.group) &&
			before.home.step === line.home.step
		)
			return undefined;
		return { group: line.home.group, step: line.home.step };
	}

	function isFresh(line: ShownLineView): boolean {
		return line.kind !== 'context' && line.home.kind === 'here' && line.home.fresh;
	}

	/**
	 * What the badge column says of a line: new since the version before, or put
	 * back as before. On a narrow window the column is not drawn and the line's
	 * number says it instead, so its button's name always says it too.
	 */
	type LineMark = 'fresh' | 'put-back';

	function markOf(...drawn: readonly (ShownLineView | undefined)[]): LineMark | undefined {
		if (drawn.some((line) => line !== undefined && isFresh(line))) return 'fresh';
		if (drawn.some((line) => line !== undefined && isPutBackDrawn(line))) return 'put-back';
		return undefined;
	}

	function markWords(mark: LineMark | undefined): string {
		if (mark === undefined) return '';
		return mark === 'fresh'
			? `, new since version ${String(previousVersion)}`
			: ', as before: put back as it was before these changes';
	}

	/**
	 * Opens hidden lines. The button stays usable while they come, so focus never
	 * drops out of it (a press while they come does nothing more); when the lines
	 * are open and the button has gone, focus goes to what opens the rest of the
	 * same lines, or, when none are left, to the file's name.
	 */
	async function open(b: number, direction: Direction): Promise<void> {
		keepRowOpen(b);
		await viewer.openLines(at, b, direction);
		await tick();
		if (document.activeElement !== null && document.activeElement !== document.body) return;
		const rest = document.getElementById(`part-${String(at)}-block-${String(b)}`);
		const next =
			rest?.querySelector('button') ?? document.getElementById(`part-${String(at)}-toggle`);
		next?.focus();
	}

	/** The height of one row, as the styles below draw it: 1.25rem. */
	const ROW_HEIGHT = 20;

	/** The chunks of long hunks drawn so far (`chunks.ts`); the first of each always is. */
	const drawn = new SvelteSet<string>();

	/** Draws a chunk of rows once it comes near the screen. */
	function drawWhenNear(element: HTMLElement, key: string) {
		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.some((e) => e.isIntersecting)) {
					drawn.add(key);
					observer.disconnect();
				}
			},
			{ rootMargin: '1500px 0px' }
		);
		observer.observe(element);
		return {
			destroy() {
				observer.disconnect();
			}
		};
	}

	/** A line's colours: a removed line's from the old side, any other's from the new; none for muted lines. */
	function runsOf(line: ShownLineView) {
		if (colours === undefined) return undefined;
		switch (line.kind) {
			case 'context':
				return colours.new.get(line.new);
			case 'deleted':
				return line.home.kind === 'here' ? colours.old.get(line.old) : undefined;
			case 'added':
				return line.home.kind === 'here' ? colours.new.get(line.new) : undefined;
		}
	}

	function isElsewhere(line: ShownLineView): boolean {
		return line.kind !== 'context' && line.home.kind === 'elsewhere';
	}
	// ── Commenting from a line ──────────────────────────────────────────────────
	//
	// A press on + opens a focused comment with Flag and Ask alongside it.
	// Ranges and keyboard activation open the menu (DESIGN 8.1).
	// The `c` and `f` keys comment or flag at
	// once, through a `diffdelver:raise` event on the number. Dragging over numbers, or Shift
	// with a press or the arrow keys, takes a run of lines on one side. The
	// numbers are one stop for Tab in each file, and the arrow keys move among
	// them (`gutter-lines.ts`); a plain click on a line's code puts the keyboard
	// on its number. One set of listeners on the table serves every line, so a
	// line costs no more to draw than its number did.

	/** The line the keyboard is on. */
	let cursor = $state.raw<GutterLine>();
	/** Where the run of lines being taken started, on the cursor's side. */
	let from = $state<LineNumber>();
	/** The pointer dragging over the numbers. */
	let drag = $state<number>();
	/** The lines whose menu, Comment, Flag or Ask, is open under them. */
	let menu = $state.raw<LineSelection>();
	/** Whether the menu shows the names on its line instead, to peek at one's definition. */
	let menuNames = $state(false);
	/** The questions for the agent being written under lines of this file, kept by the tab. */
	const asksHere = $derived(comments.asksOn(viewer.version, path));
	let menuElement = $state<HTMLElement>();
	let buildingGutter = $state(false);
	const gutter = $derived(buildingGutter ? new GutterLines(gutterRows()) : undefined);

	function numberOn(item: Drawn | undefined, side: Side): LineNumber | undefined {
		if (item?.kind === 'quiet')
			return numberOnLine(side === 'old' ? item.removed : item.added, side);
		return numberOnLine(item?.line, side);
	}

	function numberOnLine(line: ShownLineView | undefined, side: Side): LineNumber | undefined {
		return side === 'old'
			? line?.kind === 'added'
				? undefined
				: line?.old
			: line?.kind === 'deleted'
				? undefined
				: line?.new;
	}

	/** The same code rows the table draws, with chunk positions from the line model. */
	function* gutterRows(includeElsewhere = false): Iterable<GutterRow> {
		for (const [b, block] of blocks.entries()) {
			if (block.kind === 'hidden') {
				yield* openedContext(block);
			} else if (block.kind === 'hunk' || (includeElsewhere && block.shown)) {
				const shown = viewer.drawnLines(block);
				if (block.kind === 'hunk' && wholeHunkHidden(shown) !== undefined) continue;
				const rows = split ? pairedRows(shown) : shown;
				for (const [at, row] of rows.entries()) {
					const chunk = `${String(b)}:${String(Math.floor(at / ROWS_PER_CHUNK) * ROWS_PER_CHUNK)}`;
					if ('kind' in row) yield { old: numberOn(row, 'old'), new: numberOn(row, 'new'), chunk };
					else yield { old: numberOn(row.old, 'old'), new: numberOn(row.new, 'new'), chunk };
				}
			}
		}
	}
	$effect(() => {
		const target = bookmarkLine;
		if (target === undefined) return;
		for (const row of gutterRows(true)) {
			if (row[target.side] !== target.line) continue;
			if (row.chunk !== undefined) drawn.add(row.chunk);
			break;
		}
	});

	let table: HTMLTableElement;
	/** The run of lines taken so far: more than the one line the keyboard is on. */
	const taken = $derived(
		cursor === undefined || from === undefined || (from === cursor.line && drag === undefined)
			? undefined
			: selectionBetween(cursor.side, from, cursor.line)
	);

	/** What this file has on the version shown: saved comments, and comments being written. */
	const here = $derived(comments.on(viewer.version, path));

	/** What is drawn under a line: a saved comment, one being written, the menu for the lines taken, a note, a thread, a question and its answer. */
	type Under =
		| {
				readonly kind: 'github';
				readonly key: string;
				readonly lines: LineSelection;
				readonly comment: DiscussionView['comments'][number];
		  }
		| { readonly kind: 'saved'; readonly key: string; readonly comment: DraftCommentView }
		| { readonly kind: 'writing'; readonly key: string; readonly writing: Writing }
		| { readonly kind: 'menu'; readonly key: string; readonly lines: LineSelection }
		| { readonly kind: 'note'; readonly key: string; readonly note: AgentNoteView }
		| {
				readonly kind: 'thread';
				readonly key: string;
				readonly thread: EarlierThreadView;
				readonly lines: LineSelection;
		  }
		| {
				readonly kind: 'ask';
				readonly key: string;
				readonly lines: LineSelection;
				readonly draft: AskDraft;
		  }
		| {
				readonly kind: 'request';
				readonly key: string;
				readonly request: AgentRequestView;
				readonly lines: LineSelection;
		  };
	/** The reviewer's questions for the agent on lines of this file, on the version shown. */
	const requestsHere = $derived(
		viewer.requests.flatMap((request) =>
			request.version === viewer.version &&
			request.anchor.kind === 'lines' &&
			request.anchor.path === path
				? [{ request, lines: request.anchor }]
				: []
		)
	);
	/** The section the part is read in, which the Ask box offers to ask about. */
	const section = $derived.by(() => {
		const group = viewer.parts[at]?.part.group;
		return group?.kind === 'section' || group?.kind === 'tests'
			? { id: group.section, title: viewer.sectionTitle(group.section) }
			: undefined;
	});
	/** The agent's notes on this file, drawn after the reviewer's own, unless dismissed or all hidden. */
	const notesHere = $derived(
		viewer.showNotes ? viewer.notes.filter((n) => !n.dismissed && n.anchor.path === path) : []
	);
	/** The threads of earlier reviews on this file's lines, in the version shown, drawn before the draft's own. */
	const threadsHere = $derived(
		viewer.threads.flatMap((thread) =>
			// One resolved in an earlier review is listed above the diff, not drawn here.
			thread.at !== null && thread.at.path === path && thread.status !== 'resolved'
				? [{ thread, lines: thread.at }]
				: []
		)
	);
	// Old or unanchored conversations stay in the PR dialog only.
	const posted = $derived(
		viewer.discussion?.comments.flatMap((comment): Under[] => {
			const loc = comment.location;
			if (!loc?.current || loc.path !== path || loc.side === null || loc.last === null) return [];
			return [
				{
					kind: 'github',
					key: comment.fragment,
					comment,
					lines: { side: loc.side, first: loc.first ?? loc.last, last: loc.last }
				}
			];
		}) ?? []
	);
	const under = $derived(
		byLastLine<Under>(
			[
				...posted,
				...threadsHere.map(({ thread, lines }): Under => ({
					kind: 'thread',
					key: `thread:${String(thread.id)}`,
					thread,
					lines
				})),
				...here.saved.map((comment): Under => ({
					kind: 'saved',
					key: `saved:${String(comment.id)}`,
					comment
				})),
				...here.writing.map((writing): Under => ({
					kind: 'writing',
					key: `writing:${String(writing.key)}`,
					writing
				})),
				...(menu === undefined ? [] : [{ kind: 'menu', key: 'menu', lines: menu } satisfies Under]),
				...notesHere.map((note): Under => ({ kind: 'note', key: `note:${String(note.id)}`, note })),
				...requestsHere.map(({ request, lines }): Under => ({
					kind: 'request',
					key: `request:${String(request.id)}`,
					request,
					lines
				})),
				...asksHere.map((draft): Under => ({
					kind: 'ask',
					key: `ask:${String(draft.key)}`,
					lines: draft.place.anchor,
					draft
				}))
			],
			(item) =>
				item.kind === 'saved'
					? item.comment.anchor
					: item.kind === 'writing'
						? item.writing.place.anchor
						: item.kind === 'note'
							? item.note.anchor
							: item.lines
		)
	);

	/** What is drawn under a row, by the numbers it shows; undefined, as nearly always, for nothing. */
	function underRow(
		old: LineNumber | undefined,
		now: LineNumber | undefined
	): readonly Under[] | undefined {
		if (under.size === 0) return undefined;
		// In the changes since a review, the old side is the earlier code: nothing of this version is on it.
		const before = old === undefined || earlierSide ? undefined : under.get(lineKey('old', old));
		const after = now === undefined ? undefined : under.get(lineKey('new', now));
		return before === undefined ? after : after === undefined ? before : [...before, ...after];
	}

	/**
	 * What was drawn under the lines of each fold within the part's own hunks
	 * when it was opened for it: a saved comment, a thread, a note or a question
	 * on one of its unchanged lines opens its fold once, and the reader may hide
	 * it again. One being written opens nothing: it is written where it was begun.
	 */
	const OPENED_FOR = new WeakMap<object, readonly string[]>();
	const OPENS_FOLD: ReadonlySet<Under['kind']> = new Set(['saved', 'thread', 'note', 'request']);
	$effect(() => {
		for (const block of blocks) {
			if (block.kind !== 'elsewhere' || !block.within) continue;
			const seen = OPENED_FOR.get(block) ?? [];
			const keys = block.lines.flatMap((line) =>
				line.kind === 'context'
					? (underRow(line.old, line.new) ?? []).flatMap((u) =>
							OPENS_FOLD.has(u.kind) ? [u.key] : []
						)
					: []
			);
			if (keys.some((key) => !seen.includes(key))) {
				OPENED_FOR.set(block, [...seen, ...keys]);
				block.shown = true;
			}
		}
	});

	/**
	 * How many saved comments are on unchanged lines a block still folds away:
	 * the block says so, since nothing else in the diff would.
	 */
	function foldedComments(block: Extract<BlockState, { kind: 'hidden' }>): number {
		if (here.saved.length === 0) return 0;
		const first = block.new.first + block.top.length;
		const last = block.new.last - block.bottom.length;
		const window = bookmarkContext(block);
		const offset = block.new.first - block.old.first;
		let count = 0;
		for (const { anchor } of here.saved) {
			const line = anchor.side === 'new' ? anchor.last : anchor.last + offset;
			if (line < first || line > last) continue;
			// A side's lines map onto the block only where the block has that side's numbers.
			if (anchor.side === 'old' && (anchor.last < block.old.first || anchor.last > block.old.last))
				continue;
			if (!window.some((opened) => opened.new === line)) count += 1;
		}
		return count;
	}

	/** Whether a line is among those taken, or those a comment being written is on. */
	function isMarked(side: Side, line: LineNumber): boolean {
		if (inSelection(taken, side, line) || inSelection(menu, side, line)) return true;
		for (const ask of asksHere) {
			if (inSelection(ask.place.anchor, side, line)) return true;
		}
		for (const writing of here.writing) {
			if (inSelection(writing.place.anchor, side, line)) return true;
		}
		return false;
	}

	interface Pressed extends GutterLine {
		readonly button: HTMLButtonElement;
	}

	/** The line whose number an event was on, if it was on one. */
	function lineAt(target: EventTarget | null): Pressed | undefined {
		const button = target instanceof Element ? target.closest('button.pick-line') : null;
		if (!(button instanceof HTMLButtonElement) || !table.contains(button)) return undefined;
		const [sideText = '', lineText = ''] = (button.dataset['readingLine'] ?? '').split(':');
		const side = parseSide(sideText);
		const line = parseLineNumber(Number(lineText));
		return side.ok && line.ok ? { side: side.value, line: line.value, button } : undefined;
	}

	function buttonFor(line: GutterLine): HTMLButtonElement | null {
		return table.querySelector(
			`button.pick-line[data-reading-line="${line.side}:${String(line.line)}"]`
		);
	}

	/**
	 * The one number Tab stops at: the line the keyboard was last on, or the
	 * first. Kept on the element itself and not in each line's markup, so
	 * moving it costs two elements and not every line of the file.
	 */
	let tabStop: HTMLButtonElement | undefined;
	function stopAt(button: HTMLButtonElement | null): void {
		if (button === null || button === tabStop) return;
		if (tabStop !== undefined) tabStop.tabIndex = -1;
		button.tabIndex = 0;
		tabStop = button;
	}

	// Rows come and go as lines are opened and chunks drawn: there is always a stop.
	$effect(() => {
		if (!canComment) return;
		const keep = (): void => {
			if (tabStop?.isConnected === true) return;
			tabStop = undefined;
			const kept = cursor === undefined ? null : buttonFor(cursor);
			stopAt(kept ?? table.querySelector<HTMLButtonElement>('button.pick-line'));
		};
		keep();
		const body = table.tBodies[0];
		if (body === undefined) return;
		const observer = new MutationObserver(keep);
		observer.observe(body, { childList: true });
		return () => {
			observer.disconnect();
		};
	});

	/** Moves the keyboard's line, taking the lines between when asked to and on the same side. */
	function move(next: GutterLine, extend: boolean): void {
		if (!extend || cursor?.side !== next.side || from === undefined) from = next.line;
		cursor = next;
	}

	/** The lines taken, when `line` is among them, or else `line` alone; the run taken is let go. */
	function linesFor(line: GutterLine): LineSelection {
		const alone = selectionBetween(line.side, line.line, line.line);
		const lines = inSelection(taken, line.side, line.line) ? (taken ?? alone) : alone;
		cursor = { side: line.side, line: line.line };
		from = line.line;
		return lines;
	}

	/** A single press on + starts a comment. Ranges and keyboard presses offer the menu. */
	async function compose(line: GutterLine, pointer = false): Promise<void> {
		menuNames = false;
		const lines = linesFor(line);
		if (pointer && lines.first === lines.last) {
			menu = undefined;
			comments.start({ version: viewer.version, anchor: { path, ...lines } }).showActions = true;
			return;
		}
		menu = lines;
		await tick();
		// The whole menu on the screen, clear of the bar at the foot of the page.
		if (menuElement !== undefined) reveal(menuElement);
		menuElement?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
	}

	/** Comments on the lines, flags them or asks about them, at once: from the menu, or the `c`, `f` and `q` keys. */
	function raise(lines: LineSelection, kind: 'comment' | 'flag' | 'ask'): void {
		menu = undefined;
		if (kind === 'ask') {
			comments.startAsk({ version: viewer.version, anchor: { path, ...lines } });
			return;
		}
		const place = { version: viewer.version, anchor: { path, ...lines } };
		if (kind === 'comment') {
			comments.start(place);
			return;
		}
		void comments.flag(place).then(async (flag) => {
			// Saved, the flag and the way to finish appear: the flag stays on the screen.
			await tick();
			const shown =
				flag === undefined
					? buttonFor({ side: lines.side, line: lines.last })
					: table.querySelector(`[data-comment="${String(flag.id)}"]`);
			if (shown != null) reveal(shown);
		});
	}

	/** Puts the menu away, and the keyboard back on the line it was opened from. */
	async function closeMenu(lines: LineSelection): Promise<void> {
		menu = undefined;
		menuNames = false;
		await tick();
		afterBox(lines);
	}

	// The `c` and `f` keys on a line's number ask for one of the two at once.
	$effect(() => {
		const onRaise = (event: Event): void => {
			const line = lineAt(event.target);
			const kind: unknown = event instanceof CustomEvent ? event.detail : undefined;
			if (line === undefined || (kind !== 'comment' && kind !== 'flag' && kind !== 'ask')) return;
			raise(linesFor(line), kind);
		};
		table.addEventListener('diffdelver:raise', onRaise);
		return () => {
			table.removeEventListener('diffdelver:raise', onRaise);
		};
	});

	// The `g` key on a line's number shows the names on its line.
	$effect(() => {
		const onNames = (event: Event): void => {
			const line = lineAt(event.target);
			if (line !== undefined) void showNames(line);
		};
		table.addEventListener('diffdelver:names', onNames);
		return () => {
			table.removeEventListener('diffdelver:names', onNames);
		};
	});

	// Choosing a name to see where it is defined (DESIGN 8.7): the names menu,
	// the pointer over a name, and a tap, which takes the nearest name.

	/** Whether this file's language has a pack, so its names can be chosen. */
	const explorable = $derived.by(() => {
		const language = languageOf(path);
		return language !== undefined && hasPack(language);
	});
	/** The names of this file's lines asked for, kept while the version shown is the same. */
	let namesKept: { readonly key: string; readonly names: LineNames } | undefined;
	function lineNames(): LineNames {
		const key = `${viewer.id}:${String(viewer.version)}:${path}`;
		if (namesKept?.key !== key) {
			namesKept = {
				key,
				names: new LineNames({ id: viewer.id, version: viewer.version, path, exact: false })
			};
		}
		return namesKept.names;
	}

	/** Opens the menu of the names on a line, the keyboard on its first. */
	async function showNames(line: GutterLine): Promise<void> {
		cursor = { side: line.side, line: line.line };
		from = line.line;
		menu = selectionBetween(line.side, line.line, line.line);
		menuNames = true;
		await tick();
		if (menuElement !== undefined) reveal(menuElement);
		menuElement?.focus({ preventScroll: true });
	}

	/** Peeks at a name on a line, the keyboard on the line's number to come back to. */
	function peekAt(
		side: Side,
		line: LineNumber,
		name: NameOnLine,
		others?: readonly NameOnLine[]
	): void {
		menu = undefined;
		menuNames = false;
		buttonFor({ side, line })?.focus({ preventScroll: true });
		onpeek({
			version: viewer.version,
			side,
			path,
			exact: false,
			line,
			name: name.name,
			column: name.column,
			...(others === undefined
				? {}
				: { others: namesOnce(others).flatMap((on) => (on.name === name.name ? [] : [on.name])) })
		});
	}

	/** The line a cell of code is on, and its side: the side clicked side by side, else the new one if it has it. */
	function lineOfCell(cell: Element): GutterLine | undefined {
		const row = cell.parentElement;
		if (!(row instanceof HTMLTableRowElement) || row.closest('table') !== table) return undefined;
		const numbers = [...row.querySelectorAll<HTMLElement>('[data-reading-line]')];
		let side: Side = numbers.some((n) => n.dataset['readingLine']?.startsWith('new:') === true)
			? 'new'
			: 'old';
		if (split) {
			const start = row.querySelector('td.side-start');
			side =
				start !== null &&
				(start === cell ||
					(start.compareDocumentPosition(cell) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0)
					? 'new'
					: 'old';
		}
		// The earlier code of the changes since a review is not this version's.
		if (side === 'old' && earlierSide) return undefined;
		const number = numbers.find((n) => n.dataset['readingLine']?.startsWith(`${side}:`) === true);
		const line = parseLineNumber(Number(number?.dataset['readingLine']?.split(':')[1] ?? ''));
		return line.ok ? { side, line: line.value } : undefined;
	}

	/** The name under the pointer, underlined while it is there. */
	let overName = $state.raw<{ side: Side; line: LineNumber; name: NameOnLine }>();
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

	/** A name in code under a mouse's pointer, if any; asks for the line's names the first time. */
	function nameUnder(event: PointerEvent | MouseEvent, exact: boolean) {
		const cell = event.target instanceof Element ? event.target.closest('td.code') : null;
		if (cell === null || !table.contains(cell)) return undefined;
		const line = lineOfCell(cell);
		const code = drawnCode(cell);
		if (line === undefined || code === undefined) return undefined;
		const column = columnAt(code, event.clientX, event.clientY, exact);
		return { ...line, code, column };
	}

	/** The pointer's last move, to look again once a line's names come. */
	let lastMove: PointerEvent | undefined;

	function hoverName(event: PointerEvent, again = false): void {
		lastMove = event;
		if (!explorable || event.pointerType !== 'mouse' || drag !== undefined) return;
		const under = nameUnder(event, true);
		const known = under === undefined ? undefined : lineNames().known(under.side, under.line);
		if (under !== undefined && known === undefined && !again)
			void lineNames()
				.of(under.side, under.line)
				.then(() => {
					if (lastMove === event) hoverName(event, true);
				});
		const name =
			under?.column === undefined || known?.kind !== 'names'
				? undefined
				: nameAt(known.names, under.column);
		if (under === undefined || name === undefined) {
			leaveName();
			return;
		}
		if (overName?.side === under.side && overName.line === under.line && overName.name === name)
			return;
		overName = { side: under.side, line: under.line, name };
		underline(rangeOf(under.code, name.column, name.column + name.name.length));
	}

	$effect(() => () => {
		underline(undefined);
	});

	/** How the last press began: a finger's tap takes the nearest name. */
	let pressedBy = '';

	/** A tap usually takes the nearest name. Without a gutter the line also
	 * takes a press, so only a press on the name itself peeks. */
	function clickName(event: MouseEvent, pick: Pressed | undefined): boolean {
		if (!explorable || event.detail === 0) return false;
		const touched = pressedBy === 'touch';
		if (!touched && pick === undefined) {
			// Where the click is, not where the pointer last moved: a wheel scrolls the page under it.
			const under = nameUnder(event, true);
			const known = under === undefined ? undefined : lineNames().known(under.side, under.line);
			const name =
				under?.column === undefined || known?.kind !== 'names'
					? undefined
					: nameAt(known.names, under.column);
			if (under === undefined || name === undefined) return false;
			peekAt(under.side, under.line, name);
			leaveName();
			return true;
		}
		const under = nameUnder(event, pick !== undefined);
		if (under === undefined || under.column === undefined) return false;
		const column = under.column;
		void lineNames()
			.of(under.side, under.line)
			.then((answer) => {
				if (pick !== undefined && document.activeElement !== pick.button) return;
				const names = answer.kind === 'names' ? answer.names : [];
				const name = pick === undefined ? nearestName(names, column) : nameAt(names, column);
				if (name !== undefined) peekAt(under.side, under.line, name, touched ? names : undefined);
				else if (pick !== undefined) void compose(pick);
			});
		return pick !== undefined;
	}

	async function drawAndFocus(
		line: GutterLine & { readonly chunk: string | undefined }
	): Promise<void> {
		if (line.chunk !== undefined) drawn.add(line.chunk);
		await tick();
		if (cursor === line) buttonFor(line)?.focus();
	}

	function onFocus(event: FocusEvent): void {
		const line = lineAt(event.target);
		if (line === undefined) return;
		stopAt(line.button);
		// Tab came to it, or the page put the keyboard here: this is where it is now.
		if (cursor?.side !== line.side || cursor.line !== line.line) {
			move({ side: line.side, line: line.line }, false);
		}
	}

	/**
	 * The keyboard or a press leaving the lines lets go of the lines taken, as
	 * leaving the menu puts it away, so neither holds up a regroup the reviewer
	 * is not choosing lines for. The window losing the focus keeps them, and so
	 * does moving to another line's number, the menu or a comment box being
	 * written; anything else, even in the table, such as a saved comment's Edit,
	 * lets them go.
	 */
	function onFocusOut(event: FocusEvent): void {
		const next = event.relatedTarget;
		if (
			next instanceof Element &&
			table.contains(next) &&
			(next.matches('button.pick-line') ||
				next.closest('[data-line-menu]') !== null ||
				next.closest('form') !== null)
		) {
			return;
		}
		if (next === null && !document.hasFocus()) return;
		if (cursor !== undefined && drag === undefined) from = cursor.line;
	}

	async function onKey(event: KeyboardEvent): Promise<void> {
		const line = lineAt(event.target);
		if (line === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
		const key = event.key;
		if (key === 'Escape' && taken !== undefined) {
			event.preventDefault();
			from = line.line;
			return;
		}
		if (key !== 'ArrowUp' && key !== 'ArrowDown' && key !== 'ArrowLeft' && key !== 'ArrowRight')
			return;
		event.preventDefault();
		buildingGutter = true;
		const target = gutter?.destination(line, key);
		if (target === undefined) return;
		move(target, event.shiftKey);
		await drawAndFocus(target);
	}

	/** A press with the mouse or a pen starts a drag; a touch scrolls the page, and its tap is a click. */
	function beginDrag(event: PointerEvent): void {
		pressedBy = event.pointerType;
		selectedAtPress = textSelected();
		const line = lineAt(event.target);
		if (line === undefined || event.button !== 0 || !event.isPrimary) return;
		if (event.pointerType === 'touch') return;
		event.preventDefault();
		drag = event.pointerId;
		move({ side: line.side, line: line.line }, event.shiftKey);
		line.button.focus({ preventScroll: true });
		line.button.setPointerCapture(event.pointerId);
	}

	function dragOver(event: PointerEvent): void {
		if (event.pointerId !== drag) return;
		const cell = document.elementFromPoint(event.clientX, event.clientY)?.closest('td.number');
		if (cell === null || cell === undefined || !table.contains(cell)) return;
		const selector =
			cell.classList.contains('compact') && cursor !== undefined
				? `button.pick-line[data-reading-line^="${cursor.side}:"]`
				: 'button.pick-line';
		const line = lineAt(cell.querySelector(selector));
		if (line !== undefined && line.side === cursor?.side && line.line !== cursor.line) {
			move({ side: line.side, line: line.line }, true);
		}
	}

	/** The click that follows a drag is the same press, already answered. */
	let dragged = false;

	/** The drag is over: the box opens for what it took. */
	function endDrag(event: PointerEvent): void {
		if (event.pointerId !== drag) return;
		drag = undefined;
		dragged = true;
		if (cursor !== undefined) void compose(cursor, true);
	}

	/** Whether text was selected when the pointer was pressed: the click then only puts it away. */
	let selectedAtPress = false;

	/**
	 * A line's number pressed in a side-by-side row, or a one-column row's own:
	 * the side clicked, else the other. The number of the new side is a
	 * one-column row's, as the arrow keys take it, unless the line was removed.
	 */
	function numberInRow(cell: HTMLTableCellElement): HTMLButtonElement | undefined {
		const row = cell.parentElement;
		if (!(row instanceof HTMLTableRowElement) || row.closest('table') !== table) return undefined;
		const numbers = [...row.querySelectorAll<HTMLButtonElement>('button.pick-line')];
		if (!split) return numbers.find((number) => number.classList.contains('main')) ?? numbers[0];
		const start = row.querySelector('td.side-start');
		const onNew =
			start !== null &&
			(start === cell ||
				(start.compareDocumentPosition(cell) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0);
		const side = onNew ? 'new:' : 'old:';
		return (
			numbers.find((number) => number.dataset['readingLine']?.startsWith(side) === true) ??
			numbers[0]
		);
	}

	/**
	 * A plain click on a line, its code or anywhere in its row, puts the
	 * keyboard on that line's number, as the arrow keys would, without moving
	 * the page: the keys then act where the reader is looking. Text being
	 * selected, and the controls among the lines, are left as they are.
	 */
	function placeKeyboard(event: MouseEvent): void {
		const atPress = selectedAtPress;
		selectedAtPress = false;
		if (!isPlainClick(event, atPress, textSelected())) return;
		if (ownControlAt(event.target, table) !== undefined) return;
		const cell = event.target instanceof Element ? event.target.closest('td') : null;
		if (cell === null || !table.contains(cell)) return;
		const button = numberInRow(cell);
		// The style that hides both columns also moves their action onto the code.
		const pick =
			cell.matches('td.code') &&
			getComputedStyle(table).getPropertyValue('--pick-on-code') === 'yes'
				? lineAt(button ?? null)
				: undefined;
		pick?.button.focus({ preventScroll: true });
		if (clickName(event, pick)) return;
		if (pick !== undefined) void compose(pick);
		else button?.focus({ preventScroll: true });
	}

	function onClick(event: MouseEvent): void {
		const line = lineAt(event.target);
		if (line === undefined) {
			placeKeyboard(event);
			return;
		}
		const answered = dragged && event.detail > 0;
		dragged = false;
		if (answered) return;
		// Enter or Space, the `c` key, a touch, or a screen reader's press.
		if (event.shiftKey) move({ side: line.side, line: line.line }, true);
		void compose(line, event.detail > 0);
	}

	/**
	 * Asks the agent about the lines, their file or their section, from the
	 * Ask box under them; once asked, the box goes and the keyboard goes to
	 * the question, wherever it is drawn.
	 */
	async function askFrom(
		draft: AskDraft,
		about: 'lines' | 'file' | 'section',
		question: string
	): Promise<Said | undefined> {
		const lines = draft.place.anchor;
		const refusal = await viewer.changeRequests({
			action: 'ask',
			about:
				about === 'section' && section !== undefined
					? { kind: 'section', section: section.id }
					: about === 'lines'
						? {
								kind: 'lines',
								path,
								side: lines.side,
								first: lines.first,
								last: lines.last
							}
						: { kind: 'file', path },
			question
		});
		if (refusal !== undefined) return comments.refused(refusal);
		comments.dropAsk(draft);
		if (about === 'section' && section !== undefined) await onsection(section.id);
		await tick();
		const asked = viewer.lastAsked;
		const shown =
			asked === undefined
				? null
				: document.querySelector(`[data-agent-request="${String(asked)}"]`);
		if (shown instanceof HTMLElement) {
			handFocusTo(shown, { preventScroll: true });
			reveal(shown);
		} else afterBox(lines);
		return undefined;
	}

	/** Where the keyboard goes when what was under a row has gone: the number it was opened from. */
	function afterBox(lines: LineSelection): void {
		if (document.activeElement !== null && document.activeElement !== document.body) return;
		handFocusTo(buttonFor({ side: lines.side, line: lines.last }) ?? tabStop);
	}
</script>

{#snippet lineNumber(side: Side, line: LineNumber | undefined, main = false, mark?: LineMark)}
	{#if line !== undefined}
		{#if canComment && !(earlierSide && side === 'old')}
			{@const marked = isMarked(side, line)}
			<button
				type="button"
				class="pick-line"
				class:main
				class:marked
				tabindex="-1"
				data-reading-line={`${side}:${line}`}
				aria-label="Comment on, flag or ask about line {line}, {names[side].inSentence}{markWords(
					mark
				)}"
				aria-pressed={marked ? 'true' : undefined}
			>
				{line}
			</button>
		{:else}
			<span data-reading-line={`${side}:${line}`}>{line}</span>
		{/if}
	{/if}
{/snippet}

{#snippet numbers(before: LineNumber | undefined, after: LineNumber | undefined, mark?: LineMark)}
	{#if compactGutter}
		<td class="number compact">
			{#if after === undefined}
				{@render lineNumber('old', before, true, mark)}
			{:else}
				{@render lineNumber('new', after, true, mark)}
				{#if before !== undefined}
					<span class="alternate">{@render lineNumber('old', before, false, mark)}</span>
				{/if}
			{/if}
		</td>
	{:else}
		<td class="number">{@render lineNumber('old', before, after === undefined, mark)}</td>
		<td class="number">{@render lineNumber('new', after, true, mark)}</td>
	{/if}
{/snippet}

{#snippet alternatives(writing: Writing)}
	{@const lines = writing.place.anchor}
	<LineActions
		words={describeCommentLines(lines)}
		active
		onraise={async (kind: 'comment' | 'flag' | 'ask') => {
			if (writing.saving) return;
			if (!writing.worthKeeping) comments.discard(writing);
			raise(lines, kind);
			if (kind === 'flag') {
				await tick();
				afterBox(lines);
			}
		}}
	/>
	{#if explorable}
		<button
			type="button"
			class="small quiet tool"
			onclick={() => {
				if (!writing.worthKeeping) comments.discard(writing);
				void showNames({ side: lines.side, line: lines.last });
			}}
		>
			Names<span class="visually-hidden"> on this line</span>
		</button>
	{/if}
{/snippet}

{#snippet underneath(old: LineNumber | undefined, now: LineNumber | undefined)}
	{@const items = underRow(old, now)}
	{#if items !== undefined}
		<tr class="under">
			<td colspan={columns}>
				{#each items as item (item.key)}
					{#if item.kind === 'github'}
						{#if viewer.discussion && viewer.summary.pullRequest}
							<GitHubComment
								comment={item.comment}
								now={viewer.discussion.now}
								address={viewer.summary.pullRequest.address}
								inline={describeCommentLines(item.lines)}
							/>
						{/if}
					{:else if item.kind === 'saved'}
						<SavedComment
							{comments}
							comment={item.comment}
							now={comments.now}
							shown={viewer.version}
							open={canComment}
							{showNewer}
							ongone={() => {
								afterBox(item.comment.anchor);
							}}
						/>
					{:else if item.kind === 'writing'}
						<CommentBox
							{comments}
							writing={item.writing}
							alternatives={canComment && item.writing.showActions ? alternatives : undefined}
							version={viewer.version}
							open={canComment}
							where="lines"
							{showNewer}
							onclosed={() => {
								afterBox(item.writing.place.anchor);
							}}
						/>
					{:else if item.kind === 'thread'}
						<EarlierThread
							thread={item.thread}
							{comments}
							shown={viewer.version}
							asOf={viewer.asOf}
							act={canComment}
							{showNewer}
						/>
					{:else if item.kind === 'note'}
						{@const note = item.note}
						<AgentNote
							{note}
							explain={viewer.firstNote === note.id}
							act={canComment}
							ondismiss={async () => {
								const refusal = await viewer.changeNotes({ action: 'dismiss', note: note.id });
								if (refusal !== undefined) return comments.refused(refusal);
								await tick();
								afterBox(note.anchor);
								return undefined;
							}}
							onpromote={async () => {
								const refusal = await viewer.changeNotes({ action: 'promote', note: note.id });
								if (refusal !== undefined) return comments.refused(refusal);
								await comments.load();
								await tick();
								afterBox(note.anchor);
								return undefined;
							}}
						/>
					{:else if item.kind === 'request'}
						<AgentRequest request={item.request} {viewer} {comments} act={canComment} />
					{:else if item.kind === 'ask'}
						{@const lines = item.lines}
						{@const draft = item.draft}
						<AskBox
							{draft}
							lines={describeCommentLines(lines)}
							section={section?.title}
							connected={viewer.agentConnected}
							onask={(about: 'lines' | 'file' | 'section', question: string) =>
								askFrom(draft, about, question)}
							onclose={async () => {
								comments.dropAsk(draft);
								await tick();
								afterBox(lines);
							}}
						/>
					{:else}
						{@const lines = item.lines}
						{@const words = describeCommentLines(lines)}
						<!-- Escape anywhere in the menu puts it away: one listener for its buttons. -->
						<!-- The menu is put away when the keyboard or a press leaves it, so it never
						     holds up a regroup the reviewer is not choosing lines for. A press on its
						     words keeps it, since the group itself then takes the focus. -->
						<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
						<div
							class="line-menu"
							role="group"
							tabindex="-1"
							aria-label={menuNames
								? `Names on ${words}: choose one to see where it is defined`
								: `${words}: comment, flag or ask`}
							data-line-menu
							bind:this={menuElement}
							onkeydown={(event) => {
								if (event.key !== 'Escape') return;
								event.preventDefault();
								event.stopPropagation();
								void closeMenu(lines);
							}}
							onfocusout={(event) => {
								const next = event.relatedTarget;
								if (next instanceof Node && event.currentTarget.contains(next)) return;
								// The window losing the focus leaves the menu as it was.
								if (next === null && !document.hasFocus()) return;
								if (menu === lines) menu = undefined;
							}}
						>
							{#if menuNames}
								<span class="muted">Names on {words}</span>
								<NamesMenu
									read={() => lineNames().of(lines.side, lines.last)}
									onpick={(name: NameOnLine) => {
										peekAt(lines.side, lines.last, name);
									}}
								/>
								<button
									type="button"
									class="small quiet tool"
									onclick={() => {
										void closeMenu(lines);
									}}
								>
									Cancel
								</button>
							{:else}
								<span class="muted">{words}</span>
								<LineActions
									{words}
									onraise={async (kind: 'comment' | 'flag' | 'ask') => {
										raise(lines, kind);
										if (kind !== 'flag') return;
										await tick();
										afterBox(lines);
									}}
								/>
								{#if explorable && lines.first === lines.last && !(earlierSide && lines.side === 'old')}
									<button
										type="button"
										class="small quiet tool"
										onclick={() => {
											// The menu keeps the keyboard as its buttons give way to the names.
											menuElement?.focus({ preventScroll: true });
											menuNames = true;
										}}
									>
										Names on this line
									</button>
								{/if}
								<button
									type="button"
									class="small quiet tool"
									onclick={() => {
										void closeMenu(lines);
									}}
								>
									Cancel
								</button>
							{/if}
						</div>
					{/if}
				{/each}
			</td>
		</tr>
	{/if}
{/snippet}

{#snippet row(line: ShownLineView, words: WordsOn, label: PlaceView | undefined)}
	<tr
		class={line.kind}
		class:elsewhere={isElsewhere(line)}
		class:fresh={isFresh(line)}
		class:put-back={isPutBackDrawn(line)}
		data-current-match={holdsCurrent(line) ? '' : undefined}
	>
		{@render numbers(
			line.kind === 'added' ? undefined : line.old,
			line.kind === 'deleted' ? undefined : line.new,
			markOf(line)
		)}
		{#if hasBadge}
			<td class="badge">
				{#if isFresh(line)}<span class="new">
						new<span class="visually-hidden"> since version {previousVersion}</span>
					</span>{:else if isPutBackDrawn(line)}<AsBefore />{/if}
			</td>
		{/if}
		<td class="marker">
			{#if line.kind === 'added'}<span aria-hidden="true">+</span><span class="visually-hidden">
					Added
				</span>{:else if line.kind === 'deleted'}<span aria-hidden="true">−</span><span
					class="visually-hidden"
				>
					Removed
				</span>{/if}
		</td>
		{@render code(
			{
				text: line.text,
				changed: line.kind !== 'context',
				runs: runsOf(line),
				marks: marksOn(line),
				words: words(line)
			},
			label
		)}
	</tr>
	{#if line.noNewlineAtEnd}
		<tr class="note">
			{@render numbers(undefined, undefined)}
			<td colspan={sideColumns - 1} class="eof">No newline at end of file</td>
		</tr>
	{/if}
	{@render underneath(
		line.kind === 'added' ? undefined : line.old,
		line.kind === 'deleted' ? undefined : line.new
	)}
{/snippet}

{#snippet quietRow(removed: ShownLineView, added: ShownLineView, label: PlaceView | undefined)}
	<!-- A change of white space only, hidden: drawn as the unchanged line it now is. -->
	<tr
		class="context quiet"
		class:elsewhere={isElsewhere(added)}
		class:fresh={isFresh(removed) || isFresh(added)}
		class:put-back={!isFresh(removed) && isPutBackDrawn(added)}
		data-current-match={holdsCurrent(added) || holdsCurrent(removed) ? '' : undefined}
	>
		{@render numbers(
			removed.kind === 'deleted' ? removed.old : undefined,
			added.kind === 'added' ? added.new : undefined,
			markOf(removed, added)
		)}
		{#if hasBadge}
			<td class="badge">
				{#if isFresh(removed) || isFresh(added)}<span class="new">
						new<span class="visually-hidden"> since version {previousVersion}</span>
					</span>{:else if isPutBackDrawn(added)}<AsBefore />{/if}
			</td>
		{/if}
		<td class="marker"><span class="visually-hidden">White space changed</span></td>
		{@render code(
			{ text: added.text, changed: false, runs: runsOf(added), marks: marksOn(added) },
			label
		)}
	</tr>
	{@render underneath(
		removed.kind === 'deleted' ? removed.old : undefined,
		added.kind === 'added' ? added.new : undefined
	)}
{/snippet}

{#snippet placeLinks(places: readonly PlaceView[])}
	{#each places as place, g (g)}{g > 0 ? ', ' : ''}<a
			href="#{anchorOf(place)}"
			aria-label="Go to {shownPath(path)} in {name(place)}"
			onclick={(event) => {
				event.preventDefault();
				ongo(place);
			}}
		>
			{name(place)}
		</a>{/each}
{/snippet}

<!-- Folds next to each other as one row: what it holds, where its changes are, and what opens it. -->
{#snippet gatheredRow(row: GatheredFolds<PlaceView>, opened: boolean)}
	{@const folded = opened ? 0 : gatheredComments(row)}
	<tr class="hidden gathered">
		<td colspan={columns}>
			<!-- What it holds wraps in a column of its own; the button keeps the end of its first line. -->
			<div class="hidden-row gathered-row">
				<span class="hidden-count">
					{#if row.changed === row.lines}
						{countOf(row.changed, 'changed line', 'changed lines')} here {row.changed === 1
							? 'is'
							: 'are'} shown in
					{:else}
						{gatheredWords(row)}
					{/if}
					{@render placeLinks(row.places)}
				</span>
				<button
					type="button"
					class="small quiet"
					aria-expanded={opened}
					aria-label="{opened ? 'Hide' : 'Show'} them here: {countOf(
						row.lines,
						'line',
						'lines'
					)}{whereRowIs(row)}"
					onclick={() => {
						toggleGathered(row, opened);
					}}
				>
					{opened ? 'Hide them here' : 'Show them here'}
				</button>
				{#if folded > 0}
					<span class="folded-comments">
						{folded === 1
							? 'One of your comments is on these lines'
							: `${String(folded)} of your comments are on these lines`}
					</span>
				{/if}
				<!-- Shut, it says the function of the part's own lines below it; open, its rows say it. -->
				{#if !opened && row.heading !== ''}
					<code class="heading" use:drawLine={{ text: row.heading, changed: false }}></code>
				{/if}
			</div>
		</td>
	</tr>
{/snippet}

{#snippet code(line: DrawnLine, label: PlaceView | undefined, cellClass = '', current = false)}
	{#if label === undefined}
		<td class="code {cellClass}" data-current-match={current ? '' : undefined} use:drawLine={line}
		></td>
	{:else}
		<!-- A short run of another place's changes: its place at the end of its first line, beside the code. -->
		<td class="code {cellClass}" data-current-match={current ? '' : undefined}>
			<span class="labelled">
				<span use:drawLine={line}></span>
				<a
					class="quiet aside run-place"
					href="#{anchorOf(label)}"
					aria-label="Go to {shownPath(path)} in {name(label)}"
					onclick={(event) => {
						event.preventDefault();
						ongo(label);
					}}
				>
					{name(label)}
				</a>
			</span>
		</td>
	{/if}
{/snippet}

{#snippet pending(key: string, rows: number)}
	<!-- Drawn when it comes near the screen; until then, the room it will take. -->
	<tr class="pending" aria-hidden="true" use:drawWhenNear={key}>
		<td colspan={columns} style:height="{rows * ROW_HEIGHT}px"></td>
	</tr>
{/snippet}

{#snippet lines(shown: readonly Drawn[], key: string, hiding: boolean, labelled: boolean)}
	{@const words = wordsIn(shown, hiding)}
	{@const labels = labelled ? labelsOf(shown) : NO_LABELS}
	{#if split}
		{@const rows = pairedRows(shown)}
		{#each chunksOf(rows.length) as chunk (chunk.first)}
			{#if chunk.first === 0 || drawn.has(`${key}:${String(chunk.first)}`)}
				{#each rows.slice(chunk.first, chunk.end) as pair, k (k)}
					{@render pairRow(pair, words, labels)}
				{/each}
			{:else}
				{@render pending(`${key}:${String(chunk.first)}`, chunk.end - chunk.first)}
			{/if}
		{/each}
	{:else}
		{#each chunksOf(shown.length) as chunk (chunk.first)}
			{#if chunk.first === 0 || drawn.has(`${key}:${String(chunk.first)}`)}
				{#each shown.slice(chunk.first, chunk.end) as item, k (k)}
					{#if item.kind === 'quiet'}
						{@render quietRow(item.removed, item.added, labels.get(item))}
					{:else}
						{@render row(item.line, words, labels.get(item))}
					{/if}
				{/each}
			{:else}
				{@render pending(`${key}:${String(chunk.first)}`, chunk.end - chunk.first)}
			{/if}
		{/each}
	{/if}
{/snippet}

{#snippet cell(
	item: Drawn | undefined,
	side: 'old' | 'new',
	words: WordsOn,
	label: PlaceView | undefined
)}
	{@const quiet = item?.kind === 'quiet'}
	{@const line =
		item === undefined
			? undefined
			: item.kind === 'line'
				? item.line
				: side === 'old'
					? item.removed
					: item.added}
	{@const kind = line === undefined ? 'empty' : quiet ? 'context' : line.kind}
	{@const mark = markOf(line)}
	{@const cellClass = `cell-${kind}${line !== undefined && isElsewhere(line) ? ' cell-elsewhere' : ''}${mark === undefined ? '' : ` cell-${mark}`}`}
	<td class="number {cellClass}" class:side-start={side === 'new'}>
		{@render lineNumber(side, numberOnLine(line, side), true, mark)}
	</td>
	{#if hasBadge}
		<td class="badge {cellClass}">
			{#if line !== undefined && isFresh(line)}<span class="new">
					new<span class="visually-hidden"> since version {previousVersion}</span>
				</span>{:else if line !== undefined && isPutBackDrawn(line)}<AsBefore />{/if}
		</td>
	{/if}
	<td class="marker {cellClass}">
		{#if quiet}<span class="visually-hidden">
				White space changed
			</span>{:else if line?.kind === 'added'}<span aria-hidden="true">+</span><span
				class="visually-hidden"
			>
				Added
			</span>{:else if line?.kind === 'deleted'}<span aria-hidden="true">−</span><span
				class="visually-hidden"
			>
				Removed
			</span>{/if}
	</td>
	{#if line === undefined}
		<td class="code {cellClass}"></td>
	{:else}
		{@render code(
			{
				text: line.text,
				changed: !quiet && line.kind !== 'context',
				runs: runsOf(line),
				marks: marksOn(line),
				words: quiet ? undefined : words(line)
			},
			label,
			cellClass,
			holdsCurrent(line)
		)}
	{/if}
{/snippet}

{#snippet pairRow(pair: SideRow<Drawn>, words: WordsOn, labels: ReadonlyMap<Drawn, PlaceView>)}
	{@const oldLine =
		pair.old === undefined
			? undefined
			: pair.old.kind === 'line'
				? pair.old.line
				: pair.old.removed}
	{@const newLine =
		pair.new === undefined ? undefined : pair.new.kind === 'line' ? pair.new.line : pair.new.added}
	{@const oldLabel = pair.old === undefined ? undefined : labels.get(pair.old)}
	{@const newLabel = pair.new === undefined ? undefined : labels.get(pair.new)}
	<tr class="pair">
		<!-- A pair of one place's changes names it once, on the new side. -->
		{@render cell(pair.old, 'old', words, newLabel === undefined ? oldLabel : undefined)}
		{@render cell(pair.new, 'new', words, newLabel)}
	</tr>
	{#if oldLine?.noNewlineAtEnd === true || newLine?.noNewlineAtEnd === true}
		<tr class="note">
			<td colspan={sideColumns} class="eof">
				{oldLine?.noNewlineAtEnd === true ? 'No newline at end of file' : ''}
			</td>
			<td colspan={sideColumns} class="eof side-start">
				{newLine?.noNewlineAtEnd === true ? 'No newline at end of file' : ''}
			</td>
		</tr>
	{/if}
	{@render underneath(numberOn(pair.old, 'old'), numberOn(pair.new, 'new'))}
{/snippet}

{#snippet opened(line: OpenLine)}
	{#if split}
		<tr class="pair opened">
			{#each ['old', 'new'] as side (side)}
				<td class="number cell-context" class:side-start={side === 'new'}>
					{@render lineNumber(
						side === 'old' ? 'old' : 'new',
						side === 'old' ? line.old : line.new,
						true
					)}
				</td>
				{#if hasBadge}<td class="badge cell-context"></td>{/if}
				<td class="marker cell-context"></td>
				<td
					class="code cell-context"
					data-current-match={side === 'new' && holdsCurrent(line) ? '' : undefined}
					use:drawLine={{
						text: line.text,
						changed: false,
						runs: colours?.new.get(line.new),
						marks: marksOn(line)
					}}
				></td>
			{/each}
		</tr>
	{:else}
		<tr class="context opened" data-current-match={holdsCurrent(line) ? '' : undefined}>
			{@render numbers(line.old, line.new)}
			{#if hasBadge}<td class="badge"></td>{/if}
			<td class="marker"></td>
			<td
				class="code"
				use:drawLine={{
					text: line.text,
					changed: false,
					runs: colours?.new.get(line.new),
					marks: marksOn(line)
				}}
			></td>
		</tr>
	{/if}
	{@render underneath(line.old, line.new)}
{/snippet}

<!-- The listeners are for the line numbers, which are buttons, and clicks on the lines: one set serves them all. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<table
	bind:this={table}
	class="lines"
	class:split
	aria-label="{split ? 'Lines side by side' : 'Lines'} of {shownPath(path)}"
	aria-busy={busy}
	data-selecting-comment={taken === undefined && menu === undefined ? undefined : ''}
	onfocusin={onFocus}
	onfocusout={onFocusOut}
	onkeydown={onKey}
	onclick={onClick}
	onpointerdown={beginDrag}
	onpointermove={(event) => {
		dragOver(event);
		hoverName(event);
	}}
	onpointerleave={leaveName}
	onlostpointercapture={endDrag}
	class:over-name={overName !== undefined}
>
	{#if split}
		<colgroup>
			{#each ['old', 'new'] as side (side)}
				<col class="number-column" />
				{#if hasBadge}<col class="badge-column" />{/if}
				<col class="marker-column" />
				<col />
			{/each}
		</colgroup>
		<thead class="visually-hidden">
			<tr>
				<th scope="col">{names.old.line}</th>
				{#if hasBadge}<th scope="col">{badgeHeading}</th>{/if}
				<th scope="col">{names.old.change}</th>
				<th scope="col">{names.old.heading}</th>
				<th scope="col">{names.new.line}</th>
				{#if hasBadge}<th scope="col">{badgeHeading}</th>{/if}
				<th scope="col">{names.new.change}</th>
				<th scope="col">{names.new.heading}</th>
			</tr>
		</thead>
	{:else}
		<colgroup>
			<col class="number-column" class:compact={compactGutter} />
			{#if !compactGutter}<col class="number-column" />{/if}
			{#if hasBadge}<col class="badge-column" />{/if}
			<col class="marker-column" />
			<col />
		</colgroup>
		<thead class="visually-hidden">
			<tr>
				{#if compactGutter}
					<th scope="col">Line</th>
				{:else}
					<th scope="col">{names.old.line}</th>
					<th scope="col">{names.new.line}</th>
				{/if}
				{#if hasBadge}<th scope="col">{badgeHeading}</th>{/if}
				<th scope="col">Change</th>
				<th scope="col">Code</th>
			</tr>
		</thead>
	{/if}
	<tbody>
		{#each blocks as block, b (b)}
			{@const gathering = rowAt(b)}
			{#if gathering !== undefined && gathering.row.first === b}{@render gatheredRow(
					gathering.row,
					gathering.open
				)}{/if}
			{#if gathering !== undefined && !gathering.open}
				<!-- Folded into the row above. -->
			{:else if block.kind === 'hidden'}
				{@const saved = bookmarkContext(block)}
				{@const left = hiddenCount(block)}
				{@const before =
					(saved[0]?.new ?? block.new.first + block.top.length + left) -
					block.new.first -
					block.top.length}
				{@const after = left - before}
				{@const isTop = b === 0}
				{@const isEnd = b === blocks.length - 1}
				{#each block.top as line (line.new)}{@render opened(line)}{/each}
				{#if before === 0}
					{#each saved as line (line.new)}{@render opened(line)}{/each}
				{/if}
				{#if left > 0}
					{@const down = nextStep(block, 'down')}
					{@const up = nextStep(block, 'up')}
					{@const next = blocks[b + 1]}
					<!-- The enclosing function of the hunk that follows, whether it starts kept or folded. -->
					{@const heading = next !== undefined && next.kind !== 'hidden' ? next.heading : ''}
					<tr class="hidden" id="part-{at}-block-{b}">
						<td colspan={columns}>
							<div class="hidden-row">
								<span class="hidden-count">
									{countOf(
										saved.length === 0 || before === 0 ? left : before,
										'unchanged line',
										'unchanged lines'
									)}
									<!-- Lines opened in the middle, around a bookmark or a comment gone to. -->
									{#if saved.length > 0}
										{before === 0 ? 'below these lines' : 'above these lines'}{/if}
								</span>
								{#if foldedComments(block) > 0}
									{@const folded = foldedComments(block)}
									<span class="folded-comments">
										{folded === 1
											? 'One of your comments is on these lines'
											: `${String(folded)} of your comments are on these lines`}
									</span>
								{/if}
								{#if canOpenLines}
									{#if !isTop && down !== undefined && left > EXPANSION_STEP}
										<button type="button" class="small quiet" onclick={() => open(b, 'down')}>
											<span aria-hidden="true">↓</span>
											{EXPANSION_STEP} more<span class="visually-hidden">
												unchanged lines: {down.first} to {down.last}
											</span>
										</button>
									{/if}
									{#if !isEnd && up !== undefined && left > EXPANSION_STEP}
										<button type="button" class="small quiet" onclick={() => open(b, 'up')}>
											<span aria-hidden="true">↑</span>
											{EXPANSION_STEP} more<span class="visually-hidden">
												unchanged lines: {up.first} to {up.last}
											</span>
										</button>
									{/if}
									<button
										type="button"
										class="small quiet"
										aria-label="Show all {countOf(left, 'unchanged line', 'unchanged lines')}{isTop
											? ' above'
											: isEnd
												? ' below'
												: ''}"
										onclick={() => open(b, 'all')}
									>
										Show all
									</button>
								{/if}
								{#if heading !== ''}
									<code class="heading" use:drawLine={{ text: heading, changed: false }}></code>
								{/if}
							</div>
							{#if block.problem !== ''}<p class="problem" role="alert">{block.problem}</p>{/if}
						</td>
					</tr>
				{/if}
				{#if before > 0}
					{#each saved as line (line.new)}{@render opened(line)}{/each}
				{/if}
				{#if before > 0 && after > 0}
					<tr class="hidden">
						<td colspan={columns}>
							<div class="hidden-row">
								{countOf(after, 'unchanged line', 'unchanged lines')} below these lines
							</div>
						</td>
					</tr>
				{/if}
				{#each block.bottom as line (line.new)}{@render opened(line)}{/each}
			{:else if block.kind === 'hunk'}
				{@const shown = viewer.drawnLines(block)}
				{@const hidden = wholeHunkHidden(shown)}
				{#if hidden !== undefined}
					<tr class="hidden white-space">
						<td colspan={columns}>
							<div class="hidden-row">
								<span class="hidden-count">
									Only white space changed here: {countOf(hidden, 'change', 'changes')} hidden
								</span>
								<button
									type="button"
									class="small quiet"
									onclick={async () => {
										block.showWhiteSpace = true;
										// The button goes with what it showed; focus stays in the part, on its name.
										await tick();
										document.getElementById(`part-${String(at)}-toggle`)?.focus();
									}}
								>
									Show them<span class="visually-hidden">
										: {countOf(hidden, 'white-space change', 'white-space changes')}
									</span>
								</button>
							</div>
						</td>
					</tr>
				{:else}
					{@render lines(shown, String(b), viewer.hidesWhiteSpaceIn(block), true)}
				{/if}
			{:else}
				{@const changed = block.lines.filter((l) => l.kind !== 'context').length}
				{@const previous = blocks[b - 1]}
				<!-- A hunk that starts with a fold says its function here, unless a row of hidden lines above says it. -->
				{@const heading =
					previous?.kind === 'hidden' && hiddenCount(previous) > 0 ? '' : block.heading}
				<tr class="hidden">
					<td colspan={columns}>
						<div class="hidden-row">
							<span class="hidden-count">
								{countOf(changed, 'changed line', 'changed lines')} here {changed === 1
									? 'is'
									: 'are'} shown in {@render placeLinks(block.places)}
							</span>
							<button
								type="button"
								class="small quiet"
								aria-expanded={block.shown}
								onclick={() => {
									keepRowOpen(b);
									block.shown = !block.shown;
								}}
							>
								{block.shown ? 'Hide them here' : 'Show them here'}
							</button>
							{#if heading !== ''}
								<code class="heading" use:drawLine={{ text: heading, changed: false }}></code>
							{/if}
						</div>
					</td>
				</tr>
				{#if block.shown}{@render lines(
						viewer.drawnLines(block),
						String(b),
						viewer.hidesWhiteSpaceIn(block),
						false
					)}{/if}
			{/if}
		{/each}
	</tbody>
</table>

<style>
	table :global(tr[tabindex='-1']) {
		scroll-margin-top: var(--space-8);
	}

	/*
	 * A line's number is the button that comments on it. It looks like the
	 * number it was until the pointer or the keyboard is on its line, when a +
	 * says what pressing does, as on GitHub. A touch screen has neither, and
	 * shows no +: there the number alone is the control, beside the diff's own
	 * + and − which a second + on every line would be taken for.
	 */
	.pick-line {
		position: relative;
		display: block;
		width: 100%;
		margin: 0;
		padding: 0;
		border: 0;
		border-radius: var(--radius-small);
		background: none;
		color: inherit;
		font: inherit;
		font-weight: var(--weight-regular);
		line-height: inherit;
		text-align: right;
		cursor: pointer;
	}

	.pick-line::before {
		content: '+';
		position: absolute;
		left: -0.375rem;
		top: 0.125rem;
		width: 1rem;
		height: 1rem;
		border-radius: var(--radius-small);
		background: var(--color-accent);
		color: var(--color-background);
		font-family: var(--font-body);
		font-weight: var(--weight-semibold);
		line-height: 1rem;
		text-align: center;
		visibility: hidden;
	}

	.pick-line:hover::before,
	.pick-line:focus-visible::before,
	tr:hover .pick-line.main::before {
		visibility: visible;
	}

	.pick-line:hover {
		background: none;
	}

	.pick-line:focus-visible {
		outline-offset: 0;
	}

	/*
	 * The number the keyboard is on is marked however it got there, a bar in
	 * the ring's colour, since a browser may draw no ring for a focus that
	 * followed a press of the pointer, as a click on a line's code moves it.
	 */
	.pick-line:focus {
		box-shadow: inset 3px 0 0 var(--color-accent);
		font-weight: var(--weight-semibold);
	}

	.pick-line.marked {
		background: var(--color-chosen);
		box-shadow: 0 0 0 1px var(--color-accent);
	}

	.under td {
		border-block: 1px solid var(--color-border);
		background: var(--color-subtle);
	}

	.folded-comments {
		color: var(--color-text);
		font-weight: var(--weight-semibold);
	}

	.line-menu {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-8);
		max-width: var(--measure);
		margin: var(--space-8) var(--space-12);
		font-family: var(--font-body);
		font-size: var(--size-body);
		line-height: 1.5;
	}

	/* A press on its words gives the group the focus, only to keep it open. */
	.line-menu:focus {
		outline: none;
	}

	/* A name under the pointer, underlined (`::highlight(code-name)`), is chosen by a click. */
	.lines.over-name :global(td.code) {
		cursor: pointer;
	}

	.lines {
		width: 100%;
		font-variant-ligatures: none;
		font-feature-settings:
			'calt' 0,
			'liga' 0;
		border-collapse: collapse;
		table-layout: fixed;
		font-family: var(--font-code);
		font-size: var(--size-code);
		line-height: var(--line-code);
	}

	.number-column {
		width: 3.5rem;
	}

	.badge-column {
		width: 2.75rem;
	}

	.marker-column {
		width: 1.5rem;
	}

	td {
		padding: 0;
		vertical-align: top;
	}

	.number {
		width: 3.5rem;
		padding: 0 var(--space-8);
		text-align: right;
		color: var(--color-muted);
		user-select: none;
	}

	.number-column.compact,
	.number.compact {
		width: 2.75rem;
	}

	.number.compact {
		position: relative;
	}

	/* The after number is visible on a shared line. Arrow keys can still
	   reach its before number and show it in the same cell. */
	.alternate {
		position: absolute;
		inset: 0 var(--space-8);
		opacity: 0;
		pointer-events: none;
	}

	.alternate:focus-within,
	.alternate:has(.marked) {
		opacity: 1;
		pointer-events: auto;
	}

	.compact:has(.alternate:focus-within, .alternate .marked) > .pick-line {
		opacity: 0;
	}

	.badge {
		width: 2.5rem;
		text-align: center;
	}

	.new {
		font-family: var(--font-body);
		font-size: var(--size-small);
		padding: 0 var(--space-4);
		border: 1px solid var(--color-attention-border);
		border-radius: var(--radius-round);
		background: var(--color-attention-background);
		color: var(--color-attention);
		line-height: 1rem;
	}

	.marker {
		width: 1.5rem;
		text-align: center;
		user-select: none;
	}

	/* Only the code is drawn closer: the comments, notes and words drawn under its lines are not code. */
	.code {
		letter-spacing: var(--code-spacing);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		tab-size: 4;
		padding-right: var(--space-12);
	}

	.added {
		background: var(--color-diff-added);
	}

	.added .number,
	.added .marker {
		background: var(--color-diff-added-gutter);
		color: var(--color-text);
	}

	.deleted {
		background: var(--color-diff-removed);
	}

	.deleted .number,
	.deleted .marker {
		background: var(--color-diff-removed-gutter);
		color: var(--color-text);
	}

	.elsewhere,
	.elsewhere .number,
	.elsewhere .marker {
		background: var(--color-subtle);
		color: var(--color-muted);
	}

	/* Side by side: each cell is coloured by its own side's line. */
	td.cell-added {
		background: var(--color-diff-added);
	}

	td.cell-added.number,
	td.cell-added.marker {
		background: var(--color-diff-added-gutter);
		color: var(--color-text);
	}

	td.cell-deleted {
		background: var(--color-diff-removed);
	}

	td.cell-deleted.number,
	td.cell-deleted.marker {
		background: var(--color-diff-removed-gutter);
		color: var(--color-text);
	}

	td.cell-empty {
		background: var(--color-subtle);
	}

	td.cell-elsewhere {
		background: var(--color-subtle);
		color: var(--color-muted);
	}

	td.cell-fresh.badge {
		box-shadow: inset 3px 0 0 var(--color-attention-border);
	}

	.side-start {
		border-left: 1px solid var(--color-border);
	}

	.fresh .badge {
		box-shadow: inset 3px 0 0 var(--color-attention-border);
	}

	.note td {
		font-family: var(--font-body);
		font-size: var(--size-small);
		color: var(--color-muted);
	}

	/* The code wraps beside its place's name, which never covers it. */
	.labelled {
		display: flex;
		align-items: baseline;
		gap: var(--space-12);
	}

	.labelled > :first-child {
		flex: 1 1 auto;
		min-width: 0;
	}

	.run-place {
		flex: none;
		user-select: none;
	}

	.eof {
		font-style: italic;
	}

	.hidden td {
		background: var(--color-subtle);
		font-family: var(--font-body);
		font-size: var(--size-small);
		color: var(--color-muted);
	}

	.hidden-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-4) var(--space-12);
		padding: 0 var(--space-12);
		min-height: 1.75rem;
	}

	/*
	 * A gathered row: what it holds wraps in the first column, its button stays
	 * at the end of the first line, shut or open, and what else it says, its
	 * comments and its function, goes under them.
	 */
	.gathered-row {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		align-items: baseline;
		align-content: center;
	}

	.gathered-row > .folded-comments,
	.gathered-row > .heading {
		grid-column: 1 / -1;
	}

	.heading {
		letter-spacing: var(--code-spacing);
		font-size: var(--size-small);
		color: var(--color-text);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	.problem {
		margin: 0;
		padding: var(--space-4) var(--space-12);
	}

	/*
	 * Lines without their numbers (`lineNumbers`, DESIGN 8.2): hidden when
	 * chosen, and on a narrow window until the person chooses. The number cells
	 * and the badge's stay, with no width, so what they say is still read out,
	 * and each line's number button lies over its marker, which takes the
	 * number's place: a tap, a click or the keyboard takes it, it is marked when
	 * the line is new since the last version or put back as before, and its name
	 * still says the line's number. The marker's sign is drawn over the button,
	 * which is positioned before it, and lets a press through to it; the marker
	 * is as wide as a phone's number was to press. The same rules twice, once for the choice and once for a narrow window left automatic, and the two copies must stay the same.
	 */
	:global(:root[data-line-numbers='hidden']) .lines {
		& .number-column,
		& .number-column.compact,
		& .badge-column {
			width: 0;
		}

		& .number,
		& .number.compact,
		& .badge {
			width: 0;
			padding: 0;
		}

		& .badge {
			overflow: hidden;
		}

		& .badge > :global(*),
		& .number > span[data-reading-line] {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
			white-space: nowrap;
		}

		& .fresh .badge,
		& td.cell-fresh.badge {
			box-shadow: none;
		}

		& .marker-column,
		& .marker {
			width: 1.75rem;
		}

		/* A line is one line tall, blank or not, with no number in the flow to make it so. */
		& .marker {
			height: 1lh;
		}

		& .pick-line,
		& .alternate {
			width: 1.75rem;
		}

		/* Overflow hidden, so a long number, drawn clear, never spills over the code to catch a tap. */
		& .pick-line {
			overflow: hidden;
			color: transparent;
		}

		/* An unchanged line's marker cell has a faint ground and a hairline at its edge, all of a wrapped line's height, so the place to tap can be seen; a chosen line's button covers it. */
		& tr.context:not(.fresh, .put-back) td.marker,
		& td.cell-context.marker:not(.cell-fresh, .cell-put-back) {
			background: linear-gradient(to left, var(--color-border) 1px, var(--color-subtle) 1px);
		}

		& .pick-line::before {
			content: none;
		}

		/* Only where a pointer hovers, as a tap leaves a hover behind, and never over the focus's bar or a chosen line. */
		@media (hover: hover) {
			& .pick-line:hover:not(:focus, .marked) {
				box-shadow: inset 0 0 0 1px var(--color-accent);
			}
		}

		& .alternate {
			inset: 0 auto 0 0;
		}

		& .marker > span[aria-hidden='true'] {
			position: relative;
			pointer-events: none;
		}

		& .fresh .marker,
		& td.cell-fresh.marker {
			background: var(--color-attention-background);
			color: var(--color-attention);
			box-shadow: inset 3px 0 0 var(--color-attention-border);
		}

		& .put-back .marker,
		& td.cell-put-back.marker {
			background: var(--color-subtle);
			color: var(--color-muted);
			box-shadow: inset 3px 0 0 var(--color-muted);
		}
	}

	@media (max-width: 60rem) {
		:global(:root:not([data-line-numbers='shown'])) .lines {
			& .number-column,
			& .number-column.compact,
			& .badge-column {
				width: 0;
			}

			& .number,
			& .number.compact,
			& .badge {
				width: 0;
				padding: 0;
			}

			& .badge {
				overflow: hidden;
			}

			& .badge > :global(*),
			& .number > span[data-reading-line] {
				position: absolute;
				width: 1px;
				height: 1px;
				overflow: hidden;
				clip-path: inset(50%);
				white-space: nowrap;
			}

			& .fresh .badge,
			& td.cell-fresh.badge {
				box-shadow: none;
			}

			& .marker-column,
			& .marker {
				width: 1.75rem;
			}

			/* A line is one line tall, blank or not, with no number in the flow to make it so. */
			& .marker {
				height: 1lh;
			}

			& .pick-line,
			& .alternate {
				width: 1.75rem;
			}

			/* Overflow hidden, so a long number, drawn clear, never spills over the code to catch a tap. */
			& .pick-line {
				overflow: hidden;
				color: transparent;
			}

			/* An unchanged line's marker cell has a faint ground and a hairline at its edge, all of a wrapped line's height, so the place to tap can be seen; a chosen line's button covers it. */
			& tr.context:not(.fresh, .put-back) td.marker,
			& td.cell-context.marker:not(.cell-fresh, .cell-put-back) {
				background: linear-gradient(to left, var(--color-border) 1px, var(--color-subtle) 1px);
			}

			& .pick-line::before {
				content: none;
			}

			/* Only where a pointer hovers, as a tap leaves a hover behind, and never over the focus's bar or a chosen line. */
			@media (hover: hover) {
				& .pick-line:hover:not(:focus, .marked) {
					box-shadow: inset 0 0 0 1px var(--color-accent);
				}
			}

			& .alternate {
				inset: 0 auto 0 0;
			}

			& .marker > span[aria-hidden='true'] {
				position: relative;
				pointer-events: none;
			}

			& .fresh .marker,
			& td.cell-fresh.marker {
				background: var(--color-attention-background);
				color: var(--color-attention);
				box-shadow: inset 3px 0 0 var(--color-attention-border);
			}

			& .put-back .marker,
			& td.cell-put-back.marker {
				background: var(--color-subtle);
				color: var(--color-muted);
				box-shadow: inset 3px 0 0 var(--color-muted);
			}
		}
	}

	/*
	 * A narrow window, where the outline is put away behind Sections, gives the
	 * code as much of its width as still keeps things apart (DESIGN 8.2): narrower
	 * numbers and marks, and no badge column, which most lines leave empty. Its
	 * cells stay, with no width, so what they say is still read out, and a line
	 * new since the last version, or put back as before, is marked on its number
	 * instead, as its button's name says.
	 */
	@media (max-width: 60rem) {
		.number-column,
		.number {
			width: 2.5rem;
		}

		.number-column.compact,
		.number.compact {
			width: 2.25rem;
		}

		.number {
			padding: 0 var(--space-4);
		}

		.alternate {
			inset: 0 var(--space-4);
		}

		.marker-column,
		.marker {
			width: 1rem;
		}

		.code {
			padding-right: var(--space-4);
		}

		.badge-column,
		.badge {
			width: 0;
		}

		.badge {
			overflow: hidden;
		}

		.badge > :global(*) {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
			white-space: nowrap;
		}

		.fresh .badge,
		td.cell-fresh.badge {
			box-shadow: none;
		}

		.fresh .number,
		td.cell-fresh.number {
			background: var(--color-attention-background);
			color: var(--color-attention);
			box-shadow: inset 3px 0 0 var(--color-attention-border);
		}

		.put-back .number,
		td.cell-put-back.number {
			background: var(--color-subtle);
			color: var(--color-muted);
			/* The bar, not the number's colours, tells it from a line drawn muted from elsewhere. */
			box-shadow: inset 3px 0 0 var(--color-muted);
		}

		.problem {
			padding-inline: var(--page-margin);
		}

		.hidden-row {
			padding: 0 var(--page-margin);
		}

		/* Keep Added and Removed for screen readers, even without a visible sign. */
		:global(:root[data-narrow-diff-signs='hidden']) .lines {
			& .marker-column,
			& .marker {
				width: 0;
			}

			& .marker > span[aria-hidden='true'] {
				display: none;
			}
		}

		/* No gutter. Keep the keyboard target at the line, and draw its state on the code. */
		:global(:root[data-narrow-diff-signs='hidden']:not([data-line-numbers='shown'])) .lines {
			--pick-on-code: yes;

			& .pick-line,
			& .alternate {
				width: 1px;
				clip-path: inset(50%);
				pointer-events: none;
			}

			& tr:has(.pick-line:focus, .pick-line.marked) .code {
				outline: 1px solid var(--color-accent);
				outline-offset: -1px;
			}

			& .fresh .code,
			& td.cell-fresh.code {
				box-shadow: inset 0 -2px 0 var(--color-attention-border);
			}

			& .put-back .code,
			& td.cell-put-back.code {
				box-shadow: inset 0 -2px 0 var(--color-muted);
			}
		}
	}
</style>
