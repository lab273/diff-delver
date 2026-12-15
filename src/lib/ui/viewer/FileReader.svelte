<script lang="ts">
	import type { FileReaderView, ReaderSearch } from '#lib/api/schemas.ts';
	import { marksOf, MOST_MARKS_ON_A_LONG_LINE } from '#lib/core/search/marks.ts';
	import { describeApiError } from '#lib/api/client.ts';
	import { LONGEST_LINE_TO_COLOUR } from '#lib/core/highlight/limits.ts';
	import { lineNumberOf, parseLineNumber, type LineNumber } from '#lib/core/line-number.tiny.ts';
	import type { ColourRun } from '#lib/core/highlight/colour-run.ts';
	import type { EscapedPath } from '#lib/core/path-bytes.ts';
	import type { ReportId } from '#lib/core/report-id.tiny.ts';
	import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';
	import type { Side } from '#lib/core/side.tiny.ts';
	import { FILE_PAGE_LINES } from '#lib/core/viewer/file-reader.ts';
	import { pageClient } from '#lib/ui/client.ts';
	import PathText from '#lib/ui/PathText.svelte';
	import { tick, untrack } from 'svelte';
	import { resolve } from '$app/paths';
	import { drawLine, drawPlainLine } from './draw-line.ts';
	import { hasPack } from '#lib/core/code/packs.ts';
	import { languageOf } from '#lib/core/highlight/language.ts';
	import { nameAt, namesOnce, nearestName, type NameOnLine } from '#lib/core/code/names-on-line.ts';
	import { columnAt, drawnCode, rangeOf } from './code-column.ts';
	import { LineNames } from './line-names.ts';
	import NamesMenu from './NamesMenu.svelte';
	import { stepName, type PeekAsk, type TrailStep } from './peek.ts';
	import type { DraftCommentView, EarlierThreadView } from '#lib/api/schemas.ts';
	import type { ReviewNumber } from '#lib/core/review-number.tiny.ts';
	import EarlierThread from './EarlierThread.svelte';
	import {
		byLastLine,
		inSelection,
		lineKey,
		selectionBetween,
		type LineSelection
	} from '#lib/core/review/comment-places.ts';
	import { describeCommentLines } from '#lib/core/review/draft-comment.ts';
	import type { Comments, Writing } from './comments.svelte.ts';
	import CommentBox from './CommentBox.svelte';
	import SavedComment from './SavedComment.svelte';

	let {
		id,
		version,
		path,
		side,
		line,
		search,
		colour,
		onclose,
		onswitch,
		onjump,
		trail = [],
		onback,
		onstep,
		onpeek,
		comments,
		canComment = false,
		showNewer = () => undefined,
		threads = [],
		asOf,
		focusOn,
		onfocused = () => undefined
	}: {
		id: ReportId;
		version: RevisionNumber;
		path: EscapedPath;
		side: Side;
		/** The line to open the file at and mark, as a search of the repository chooses. */
		line?: LineNumber | undefined;
		/** What that search looked for, marked wherever it is in the lines shown, and as the current match on the line marked. */
		search?: ReaderSearch | undefined;
		colour: boolean;
		onclose: () => void;
		onswitch: (path: EscapedPath, side: Side) => void;
		onjump: (path: EscapedPath, side: Side, line?: LineNumber) => void;
		/** The files and lines gone to from the Delve, this one last. */
		trail?: readonly TrailStep[];
		/** Back to the Delve, however far along the trail. */
		onback: () => void;
		/** Back along the trail to a step of it. */
		onstep: (at: number) => void;
		/** Peeks at where a name on a line is defined (DESIGN 8.7). */
		onpeek: (ask: PeekAsk) => void;
		/** The Delve's draft comments, drawn under their lines; left out, none are. */
		comments?: Comments | undefined;
		/** Whether lines can be commented on and flagged here: the Delve's current version, open. */
		canComment?: boolean;
		showNewer?: () => void;
		/** The threads of earlier reviews on the version the page shows, drawn under their lines when this is that version. */
		threads?: readonly EarlierThreadView[];
		/** The finished review the page shows the Delve as of, if any. */
		asOf?: ReviewNumber | undefined;
		/** What to put the keyboard on once the lines are read, as when the reader was opened for a comment or a thread. */
		focusOn?: string | undefined;
		/** Once the lines are read after being opened for it, whether or not it was found. */
		onfocused?: () => void;
	} = $props();

	let dialog: HTMLDialogElement | undefined = $state();
	let body: HTMLElement | undefined = $state();
	/** The first line of the page that holds `at`. */
	function pageStart(at: LineNumber | undefined): LineNumber {
		return lineNumberOf(
			at === undefined ? 1 : 1 + Math.floor((at - 1) / FILE_PAGE_LINES) * FILE_PAGE_LINES
		);
	}
	// The reader is drawn again for another line, so only the first is needed.
	let first = $state(untrack(() => pageStart(line)));
	/** The line marked, until the person pages away from it. */
	const target = $derived(line !== undefined && first === pageStart(line) ? line : undefined);
	let file = $state.raw<FileReaderView>();
	let colours = $state.raw<ReadonlyMap<LineNumber, readonly ColourRun[]>>();
	let problem = $state('');
	let loading = $state(true);
	let colouring = $state(false);
	let lineInput = $state<number>();
	const other = $derived(side === 'old' ? 'new' : 'old');

	// Choosing a name to see where it is defined (DESIGN 8.7): each line's
	// number takes the keyboard, the arrow keys moving between them, and `g`,
	// or Enter on an unchanged line, shows the names on its line; the pointer
	// underlines a name, which a click peeks at, and a tap takes the nearest.

	/** Whether this file's language has a pack, so its names can be chosen. */
	const explorable = $derived.by(() => {
		const language = languageOf(path);
		return language !== undefined && hasPack(language);
	});
	/** The definition the reader was opened at, when the trail's last step went to one. */
	const definitionShown = $derived.by(() => {
		const step = trail.at(-1);
		if (step?.name === undefined || step.line === undefined) return undefined;
		if (step.path !== path || step.side !== side) return undefined;
		return { name: step.name, line: step.line };
	});
	const lineNames = $derived(new LineNames({ id, version, path, exact: true }));
	/** The line whose names are shown under it. */
	let namesOn = $state<LineNumber>();
	/** The line number the keyboard stops at, by Tab. */
	let stop = $state<LineNumber>();
	const tabStop = $derived(stop ?? target ?? file?.lines[0]?.number);

	// Comments anywhere (DESIGN 8.7): the reader's lines are taken as the
	// diff's are, a line's number opening a menu under it, Comment and Flag, for
	// the lines taken; `c` and `f` on a number do either at once, Shift with the
	// arrow keys, or a drag over the numbers, takes a run. A file the diff does
	// not change is the same on both sides, so its comments are on its new
	// side; a file the diff changes takes them as its diff does, by the diff's
	// path, so the same comment is drawn in both. A question for the agent
	// stays on the diff's lines, and nothing here is marked reviewed.

	/** Where comments on these lines are anchored, when they can be: the path the diff names and the side. */
	const anchoring = $derived.by(
		(): { path: EscapedPath; side: Side; inDiff: boolean } | undefined => {
			if (comments === undefined || file?.kind !== 'text') return undefined;
			return file.diffPath === null
				? { path, side: 'new', inDiff: false }
				: { path: file.diffPath, side, inDiff: true };
		}
	);
	/** Whether the lines take comments and flags now. */
	const commenting = $derived(canComment && anchoring !== undefined);
	/** Where the run of lines being taken started. */
	let from = $state<LineNumber>();
	/** The pointer dragging over the numbers. */
	let dragging = $state<number>();
	/** The lines whose menu, Comment or Flag, is open under them. */
	let menu = $state.raw<LineSelection>();
	/** The lines taken so far: more than the one line the keyboard is on. */
	const taken = $derived(
		stop === undefined || from === undefined || (from === stop && dragging === undefined)
			? undefined
			: selectionBetween(anchoring?.side ?? side, from, stop)
	);
	/** The draft's comments on these lines, saved and being written. */
	const savedHere = $derived.by((): readonly DraftCommentView[] => {
		const at = anchoring;
		if (at === undefined || comments === undefined) return [];
		return (comments.saved ?? []).filter(
			(c) =>
				c.replyTo === null &&
				c.version === version &&
				c.anchor.side === at.side &&
				(c.anchor.path === path || c.anchor.path === at.path)
		);
	});
	const writingHere = $derived.by((): readonly Writing[] => {
		const at = anchoring;
		if (at === undefined || comments === undefined) return [];
		return comments.writing.filter(
			(w) =>
				w.editing === undefined &&
				w.place.version === version &&
				w.place.anchor.side === at.side &&
				w.place.anchor.path === at.path
		);
	});
	/** The threads of earlier reviews on these lines, drawn as the diff draws them: not those resolved before. */
	const threadsHere = $derived.by(
		(): readonly (EarlierThreadView & { at: NonNullable<EarlierThreadView['at']> })[] => {
			const at = anchoring;
			if (at === undefined) return [];
			return threads.flatMap((t) =>
				t.at !== null && t.status !== 'resolved' && t.at.side === at.side && t.at.path === at.path
					? [{ ...t, at: t.at }]
					: []
			);
		}
	);
	type Under =
		| { readonly kind: 'saved'; readonly key: string; readonly comment: DraftCommentView }
		| { readonly kind: 'writing'; readonly key: string; readonly writing: Writing }
		| {
				readonly kind: 'thread';
				readonly key: string;
				readonly thread: EarlierThreadView;
				readonly at: NonNullable<EarlierThreadView['at']>;
		  };
	const under = $derived(
		byLastLine<Under>(
			[
				...savedHere.map((comment): Under => ({
					kind: 'saved',
					key: `saved:${String(comment.id)}`,
					comment
				})),
				...writingHere.map((writing): Under => ({
					kind: 'writing',
					key: `writing:${String(writing.key)}`,
					writing
				})),
				...threadsHere.map((thread): Under => ({
					kind: 'thread',
					key: `thread:${String(thread.id)}`,
					thread,
					at: thread.at
				}))
			],
			(item) =>
				item.kind === 'saved'
					? item.comment.anchor
					: item.kind === 'writing'
						? item.writing.place.anchor
						: item.at
		)
	);

	/** Whether a line is among those taken, or those a comment being written is on. */
	function isMarked(line: LineNumber): boolean {
		const on = anchoring?.side ?? side;
		if (inSelection(taken, on, line) || inSelection(menu, on, line)) return true;
		return writingHere.some((w) => inSelection(w.place.anchor, on, line));
	}

	/** Moves the keyboard's line, taking the lines between when asked to. */
	function move(next: LineNumber, extend: boolean): void {
		if (!extend || from === undefined) from = next;
		stop = next;
	}

	/** The lines taken, when `line` is among them, or else `line` alone; the run taken is let go. */
	function linesFor(line: LineNumber): LineSelection {
		const on = anchoring?.side ?? side;
		const lines =
			inSelection(taken, on, line) && taken !== undefined
				? taken
				: selectionBetween(on, line, line);
		stop = line;
		from = line;
		return lines;
	}

	/** Opens the menu, Comment or Flag, under the lines taken, or this line alone. */
	async function compose(line: LineNumber): Promise<void> {
		namesOn = undefined;
		menu = linesFor(line);
		await tick();
		const element = body?.querySelector<HTMLElement>('[data-comment-menu]');
		element?.scrollIntoView({ block: 'nearest' });
		element?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
	}

	/** Comments on the lines, or flags them, at once: from the menu, or the `c` and `f` keys. */
	function raise(lines: LineSelection, kind: 'comment' | 'flag'): void {
		const at = anchoring;
		if (comments === undefined || at === undefined) return;
		menu = undefined;
		const place = {
			version,
			anchor: { path: at.path, side: at.side, first: lines.first, last: lines.last }
		};
		if (kind === 'comment') {
			comments.start(place, at.inDiff);
			return;
		}
		void comments.flag(place).then(async () => {
			await tick();
			numberButton(lines.last)?.focus({ preventScroll: true });
		});
	}

	/** Puts the menu away, and the keyboard back on the line it was opened from. */
	async function closeMenu(lines: LineSelection): Promise<void> {
		menu = undefined;
		await tick();
		numberButton(lines.last)?.focus({ preventScroll: true });
	}

	/** After a box under lines has gone, the keyboard goes back to their last number. */
	function afterBox(lines: LineSelection): void {
		if (document.activeElement !== null && document.activeElement !== document.body) return;
		numberButton(lines.last)?.focus({ preventScroll: true });
	}

	/** The line whose number an event is on, if any. */
	function numberAt(target: EventTarget | null): LineNumber | undefined {
		const button = target instanceof Element ? target.closest('button.gutter') : null;
		if (!(button instanceof HTMLElement) || body?.contains(button) !== true) return undefined;
		const line = parseLineNumber(Number(button.dataset['line'] ?? ''));
		return line.ok ? line.value : undefined;
	}

	/** A press with the mouse or a pen on a number starts a drag; a touch scrolls, and its tap is a click. */
	function beginDrag(event: PointerEvent): void {
		if (!commenting || event.pointerType === 'touch' || event.button !== 0 || !event.isPrimary)
			return;
		const line = numberAt(event.target);
		const button = line === undefined ? null : numberButton(line);
		if (line === undefined || button === null) return;
		event.preventDefault();
		dragging = event.pointerId;
		move(line, event.shiftKey);
		button.focus({ preventScroll: true });
		button.setPointerCapture(event.pointerId);
	}

	function dragOver(event: PointerEvent): void {
		if (event.pointerId !== dragging) return;
		const line = numberAt(document.elementFromPoint(event.clientX, event.clientY));
		if (line !== undefined && line !== stop) move(line, true);
	}

	/** The click that follows a drag is the same press, already answered. */
	let dragged = false;

	function endDrag(event: PointerEvent): void {
		if (event.pointerId !== dragging) return;
		dragging = undefined;
		dragged = true;
		if (stop !== undefined) void compose(stop);
	}

	function pressNumber(event: MouseEvent, line: LineNumber): void {
		const answered = dragged && event.detail > 0;
		dragged = false;
		if (answered) return;
		if (event.shiftKey) move(line, true);
		void compose(line);
	}

	function numberButton(line: LineNumber): HTMLButtonElement | null {
		return body?.querySelector(`button.gutter[data-line="${String(line)}"]`) ?? null;
	}

	function peek(line: LineNumber, name: NameOnLine, others?: readonly NameOnLine[]): void {
		namesOn = undefined;
		stop = line;
		numberButton(line)?.focus({ preventScroll: true });
		onpeek({
			version,
			side,
			path,
			exact: true,
			line,
			name: name.name,
			column: name.column,
			...(others === undefined
				? {}
				: { others: namesOnce(others).flatMap((on) => (on.name === name.name ? [] : [on.name])) })
		});
	}

	async function showNames(line: LineNumber): Promise<void> {
		menu = undefined;
		namesOn = line;
		await tick();
		body?.querySelector<HTMLElement>('[data-line-menu]')?.focus({ preventScroll: true });
	}

	async function closeNames(): Promise<void> {
		const line = namesOn;
		namesOn = undefined;
		await tick();
		if (line !== undefined) numberButton(line)?.focus({ preventScroll: true });
	}

	function onNumberKey(event: KeyboardEvent, line: LineNumber): void {
		if (event.altKey || event.ctrlKey || event.metaKey) return;
		if (commenting && (event.key === 'c' || event.key === 'f')) {
			event.preventDefault();
			raise(linesFor(line), event.key === 'c' ? 'comment' : 'flag');
			return;
		}
		if (commenting && event.key === 'Escape' && taken !== undefined) {
			// Lets go of the lines taken; the reader stays open.
			event.preventDefault();
			from = line;
			return;
		}
		if (explorable && event.key === 'g') {
			event.preventDefault();
			void showNames(line);
			return;
		}
		if (!explorable && !commenting) return;
		if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
		event.preventDefault();
		const lines = file?.kind === 'text' ? file.lines : [];
		const at = lines.findIndex((l) => l.number === line);
		const next = lines[at + (event.key === 'ArrowUp' ? -1 : 1)];
		if (next === undefined) return;
		move(next.number, commenting && event.shiftKey);
		void tick().then(() => numberButton(next.number)?.focus());
	}

	/** The name under the pointer, underlined while it is there. */
	let overName = $state.raw<{ line: LineNumber; name: NameOnLine }>();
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
		underline(undefined);
	});

	function codeUnder(event: MouseEvent, exact: boolean) {
		const code = event.target instanceof Element ? event.target.closest('code.reader-code') : null;
		const row = code?.closest<HTMLElement>('.reader-row');
		const line = parseLineNumber(Number(row?.dataset['line'] ?? ''));
		const drawn = code === null ? undefined : drawnCode(code);
		if (!line.ok || drawn === undefined) return undefined;
		return {
			line: line.value,
			code: drawn,
			column: columnAt(drawn, event.clientX, event.clientY, exact)
		};
	}

	/** The pointer's last move, to look again once a line's names come. */
	let lastMove: PointerEvent | undefined;

	function hoverName(event: PointerEvent, again = false): void {
		lastMove = event;
		if (!explorable || event.pointerType !== 'mouse') return;
		const under = codeUnder(event, true);
		const known = under === undefined ? undefined : lineNames.known(side, under.line);
		if (under !== undefined && known === undefined && !again)
			void lineNames.of(side, under.line).then(() => {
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
		if (overName?.line === under.line && overName.name === name) return;
		overName = { line: under.line, name };
		underline(rangeOf(under.code, name.column, name.column + name.name.length));
	}

	let pressedBy = '';

	function clickName(event: MouseEvent): void {
		if (!explorable || event.detail === 0 || (window.getSelection()?.toString() ?? '') !== '')
			return;
		if (pressedBy !== 'touch') {
			// Where the click is, not where the pointer last moved: a wheel scrolls the reader under it.
			const under = codeUnder(event, true);
			const known = under === undefined ? undefined : lineNames.known(side, under.line);
			const name =
				under?.column === undefined || known?.kind !== 'names'
					? undefined
					: nameAt(known.names, under.column);
			if (under === undefined || name === undefined) return;
			leaveName();
			peek(under.line, name);
			return;
		}
		const under = codeUnder(event, false);
		if (under?.column === undefined) return;
		const column = under.column;
		void lineNames.of(side, under.line).then((answer) => {
			if (answer.kind !== 'names') return;
			const name = nearestName(answer.names, column);
			if (name !== undefined) peek(under.line, name, answer.names);
		});
	}

	$effect(() => {
		dialog?.showModal();
	});

	$effect(() => {
		const from = first;
		const last = lineNumberOf(from + FILE_PAGE_LINES - 1);
		const client = pageClient();
		const query = { version, path, side, first: from, last };
		const report = id;
		const withColour = colour;
		const request = new AbortController();
		const abandoned = (): boolean => request.signal.aborted;
		loading = true;
		problem = '';
		colours = undefined;
		colouring = false;
		void client.readFile(report, query).then(async (read) => {
			if (abandoned()) return;
			loading = false;
			if (!read.ok) {
				problem = describeApiError(read.error);
				return;
			}
			file = read.value;
			if (body !== undefined) {
				// The reader may have scrolled sideways to a match; another page starts at its left.
				body.scrollTop = 0;
				body.scrollLeft = 0;
			}
			void tick().then(() => {
				const row = body?.querySelector('[aria-current="location"]');
				row?.scrollIntoView({ block: 'center' });
				const target =
					focusOn === undefined ? null : (body?.querySelector<HTMLElement>(focusOn) ?? null);
				// Asked once: a later page of the file, or the other side, puts the keyboard on its line.
				if (focusOn !== undefined) onfocused();
				if (target !== null) {
					// Opened to go to a comment or a thread: it has the keyboard.
					target.focus({ preventScroll: true });
				} else if (
					row !== null &&
					row !== undefined &&
					document.activeElement?.closest('dialog form') == null
				)
					// Opened at a line, as at a definition: its number has the keyboard.
					row.querySelector<HTMLElement>('.gutter')?.focus({ preventScroll: true });
				if (body !== undefined) showSideways(body, row?.querySelector('mark.current'));
			});
			if (!withColour || read.value.kind !== 'text' || read.value.lines.length === 0) return;
			colouring = true;
			const spans = [{ first: from, last }];
			const result = await client.readColours(report, {
				version: query.version,
				path: query.path,
				exact: '1',
				old: query.side === 'old' ? spans : [],
				new: query.side === 'new' ? spans : []
			});
			if (abandoned()) return;
			colouring = false;
			const sideColours = result.ok ? result.value[query.side] : null;
			if (sideColours?.kind === 'coloured') {
				colours = new Map(sideColours.lines.map((line) => [line.number, line.runs]));
			}
		});
		return () => {
			request.abort();
		};
	});

	/**
	 * Scrolls the reader's lines sideways, and nothing else, so the first match
	 * on the line opened is in the middle of them when it is out of sight, as
	 * on a minified line; a jump, as the reader's other moves are.
	 */
	function showSideways(lines: HTMLElement, mark: Element | null | undefined): void {
		if (mark === null || mark === undefined) return;
		const box = lines.getBoundingClientRect();
		const found = mark.getBoundingClientRect();
		if (found.left >= box.left && found.right <= box.left + lines.clientWidth) return;
		const left = lines.scrollLeft + found.left - box.left;
		lines.scrollLeft = left - Math.max(0, (lines.clientWidth - found.width) / 2);
	}

	function pageAt(line: number): void {
		if (file === undefined || loading || line < 1 || line > file.lineCount) return;
		first = lineNumberOf(line);
	}

	function jump(event: SubmitEvent): void {
		event.preventDefault();
		if (lineInput !== undefined && Number.isSafeInteger(lineInput)) {
			pageAt(1 + Math.floor((lineInput - 1) / FILE_PAGE_LINES) * FILE_PAGE_LINES);
		}
	}

	/** Whether the reader asked to be put away, which a dialog closing by itself then leaves to finish. */
	let closing = false;

	/**
	 * The reader is put away by the page, never by closing its dialog: one
	 * that closed by itself, as a browser may let Escape do however its cancel
	 * is refused, puts the reader away too, so the page and its history agree.
	 */
	function closedByItself(): void {
		if (!closing) onclose();
	}

	function close(event: Event): void {
		event.preventDefault();
		// Escape in a comment being written, with words in it, keeps the reader and the words.
		if (document.activeElement?.closest('.reader-under form') != null) return;
		closing = true;
		onclose();
	}
</script>

<dialog
	bind:this={dialog}
	aria-labelledby="file-reader-heading"
	oncancel={close}
	onclose={closedByItself}
>
	<header>
		<h2 id="file-reader-heading" class="path"><PathText {path} /></h2>
		<div class="actions" class:split={explorable && definitionShown !== undefined}>
			<span class="standing muted">
				{#if file !== undefined && !file.diffPath}
					This file is unchanged in this diff.
				{:else}
					{side === 'old' ? 'Before the changes' : 'After the changes'}
				{/if}
			</span>
			{#if explorable && definitionShown !== undefined}
				<!-- On a phone, where the file is from and Find references share a row, and the rest go under it. -->
				<span class="row-break" aria-hidden="true"></span>
			{/if}
			<button type="button" class="quiet tool" onclick={onback}>Back to the review</button>
			{#if trail.length > 1}
				{@const previous = trail.at(-2)}
				{#if previous !== undefined}
					<button
						type="button"
						onclick={() => {
							onstep(trail.length - 2);
						}}
					>
						Back to {stepName(previous)}
					</button>
				{/if}
			{/if}
			{#if trail.length > 0}
				<nav class="trail" aria-label="Trail">
					<ol class="bare">
						{#each trail as step, at (at)}
							{#if at === trail.length - 1}
								<li aria-current="location">
									{#if trail.length > 1}<span class="count muted">{trail.length} steps:</span>{/if}
									<span class="path">{stepName(step)}</span>
								</li>
							{:else}
								<li class="earlier">
									<a
										class="path"
										href={resolve(
											`/diffs/[id]?${new URLSearchParams({
												file: step.path,
												side: step.side,
												version: String(version),
												...(step.line === undefined ? {} : { line: String(step.line) })
											})}`,
											{ id }
										)}
										onclick={(event) => {
											event.preventDefault();
											onstep(at);
										}}
									>
										{stepName(step)}
									</a>
								</li>
							{/if}
						{/each}
					</ol>
				</nav>
			{/if}
			{#if explorable && definitionShown !== undefined}
				{@const shown = definitionShown}
				<button
					type="button"
					class="quiet tool find"
					onclick={() => {
						onpeek({
							version,
							side,
							path,
							exact: true,
							line: shown.line,
							name: shown.name,
							references: { side, path, line: shown.line }
						});
					}}
				>
					Find references to {shown.name}
				</button>
			{/if}
			<!-- A file the diff does not change is the same on both sides: there is no other to show. -->
			{#if file?.otherPath && file.diffPath}
				{@const destination = file.otherPath}
				<button
					type="button"
					class="quiet tool"
					onclick={() => {
						onswitch(destination, other);
					}}
				>
					{other === 'old' ? 'Show before' : 'Show after'}
				</button>
			{/if}
			{#if file?.diffPath}
				{@const destination = file.diffPath}
				<button
					type="button"
					onclick={() => {
						onjump(destination, side);
					}}
				>
					Show in diff
				</button>
			{/if}
		</div>
		{#if explorable && definitionShown !== undefined}
			<p class="explore muted">
				Select a name to see its definition, or press <kbd>g</kbd> on a line.
			</p>
		{/if}
	</header>
	<!-- The pointer over a name underlines it, and a click peeks; the keyboard has the line numbers. -->
	<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
	<div
		class="reader-body"
		class:over-name={overName !== undefined}
		bind:this={body}
		aria-busy={loading || colouring}
		onpointerdown={(event) => {
			pressedBy = event.pointerType;
			beginDrag(event);
		}}
		onpointermove={(event) => {
			dragOver(event);
			hoverName(event);
		}}
		onpointerup={endDrag}
		onpointercancel={endDrag}
		onpointerleave={leaveName}
		onclick={clickName}
	>
		{#if loading}
			<p role="status">Opening file…</p>
		{:else if problem !== ''}
			<p role="alert">{problem}</p>
		{:else if file !== undefined}
			{#if file.kind === 'binary'}
				<p>This is a binary file. It has no text preview.</p>
			{:else if file.kind === 'large'}
				<p>This file is too large to display. The file reader can show files up to 4 MB.</p>
			{:else if file.kind === 'submodule'}
				<p>This is a submodule. Its files belong to a separate repository.</p>
			{:else}
				{#if file.kind === 'symlink'}<p>Symbolic link target</p>{/if}
				{#if file.nonUtf8}<p>
						Some bytes are outside UTF-8 and are shown by their values, such as \xE9.
					</p>{/if}
				{#if file.lineCount === 0}<p>This file is empty.</p>{/if}
				{#each file.lines as { number, text, changed } (number)}
					{@const destination = file.diffPath}
					{@const marked = commenting && isMarked(number)}
					<div
						class="reader-row"
						class:changed
						class:marked
						class:target={number === target}
						aria-current={number === target ? 'location' : undefined}
						data-line={number}
					>
						{#if commenting}
							<button
								type="button"
								class="gutter pick-line"
								class:sign={changed && destination !== null}
								data-line={number}
								tabindex={number === tabStop ? 0 : -1}
								aria-label="Comment on or flag line {number}{changed && destination !== null
									? ', changed in this Delve'
									: ''}"
								aria-pressed={marked ? 'true' : undefined}
								onclick={(event) => {
									pressNumber(event, number);
								}}
								onkeydown={(event) => {
									onNumberKey(event, number);
								}}
								onfocus={() => {
									// Put here by anything but the arrow keys, the run taken is let go.
									if (stop !== number) move(number, false);
								}}
							>
								{#if changed && destination !== null}{side === 'old' ? '−' : '+'}{/if}
								<span class="line-number">{number}</span>
							</button>
						{:else if changed && destination !== null}
							<button
								type="button"
								class="gutter"
								data-line={number}
								tabindex={explorable && number !== tabStop ? -1 : 0}
								aria-label="Show change at line {number} in the diff"
								onclick={() => {
									onjump(destination, side, number);
								}}
								onkeydown={(event) => {
									onNumberKey(event, number);
								}}
								onfocus={() => {
									stop = number;
								}}
							>
								{side === 'old' ? '−' : '+'}
								<span class="line-number">{number}</span>
							</button>
						{:else if explorable}
							<button
								type="button"
								class="gutter names-line"
								data-line={number}
								tabindex={number === tabStop ? 0 : -1}
								aria-label="Names on line {number}"
								onclick={() => void showNames(number)}
								onkeydown={(event) => {
									onNumberKey(event, number);
								}}
								onfocus={() => {
									stop = number;
								}}
							>
								<span class="line-number">{number}</span>
							</button>
						{:else}
							<span class="gutter"><span class="line-number">{number}</span></span>
						{/if}
						{#if text.length > LONGEST_LINE_TO_COLOUR}
							<!-- Plain, so one line never makes an unbounded number of spans; its marks are bounded. -->
							<code
								class="reader-code"
								use:drawPlainLine={{
									text,
									marks:
										search === undefined
											? undefined
											: marksOf(
													text,
													search.search,
													search.matchCase,
													number === target,
													MOST_MARKS_ON_A_LONG_LINE
												)
								}}
							></code>
						{:else}
							<code
								class="reader-code"
								use:drawLine={{
									text,
									changed,
									runs: colours?.get(number),
									marks:
										search === undefined
											? undefined
											: marksOf(text, search.search, search.matchCase, number === target)
								}}
							></code>
						{/if}
					</div>
					{#if menu !== undefined && menu.last === number}
						{@const lines = menu}
						{@const words = describeCommentLines(lines)}
						{@const one = lines.first === lines.last}
						<!-- Escape anywhere in the menu puts it away: one listener for its buttons. -->
						<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
						<div
							class="reader-under reader-menu"
							role="group"
							tabindex="-1"
							aria-label="{words}: comment or flag"
							data-comment-menu
							data-line-menu
							onkeydown={(event) => {
								if (event.key === 'Escape') {
									event.preventDefault();
									event.stopPropagation();
									void closeMenu(lines);
								} else if (
									(event.key === 'c' || event.key === 'f') &&
									!event.altKey &&
									!event.ctrlKey &&
									!event.metaKey
								) {
									event.preventDefault();
									raise(lines, event.key === 'c' ? 'comment' : 'flag');
								}
							}}
							onfocusout={(event) => {
								const next = event.relatedTarget;
								if (next instanceof Node && event.currentTarget.contains(next)) return;
								if (next === null && !document.hasFocus()) return;
								if (menu === lines) menu = undefined;
							}}
						>
							<span class="muted">{words}</span>
							<button
								type="button"
								class="small"
								aria-label="Comment on {words}"
								onclick={() => {
									raise(lines, 'comment');
								}}
							>
								Comment
							</button>
							<button
								type="button"
								class="small quiet tool"
								aria-label="Flag {words} to look at again"
								onclick={() => {
									raise(lines, 'flag');
								}}
							>
								Flag
							</button>
							{#if one && changed && destination !== null}
								<button
									type="button"
									class="small quiet tool"
									onclick={() => {
										menu = undefined;
										onjump(destination, side, number);
									}}
								>
									Show the change
								</button>
							{/if}
							{#if one && explorable}
								<button
									type="button"
									class="small quiet tool"
									onclick={() => void showNames(number)}
								>
									Names on this line
								</button>
							{/if}
							<button type="button" class="small quiet tool" onclick={() => void closeMenu(lines)}>
								Cancel
							</button>
						</div>
					{/if}
					{#each under.get(lineKey(anchoring?.side ?? side, number)) ?? [] as item (item.key)}
						<div class="reader-under">
							{#if item.kind === 'saved' && comments !== undefined}
								<SavedComment
									{comments}
									comment={item.comment}
									now={comments.now}
									shown={version}
									open={canComment}
									{showNewer}
									ongone={() => {
										afterBox(item.comment.anchor);
									}}
								/>
							{:else if item.kind === 'writing' && comments !== undefined}
								<CommentBox
									{comments}
									writing={item.writing}
									{version}
									open={canComment}
									where="lines"
									{showNewer}
									onclosed={() => {
										afterBox(item.writing.place.anchor);
									}}
								/>
							{:else if item.kind === 'thread' && comments !== undefined}
								<EarlierThread
									thread={item.thread}
									{comments}
									shown={version}
									{asOf}
									act={canComment}
									{showNewer}
								/>
							{/if}
						</div>
					{/each}
					{#if namesOn === number}
						<!-- Escape puts it away, and the keyboard back on the line's number, not the reader. -->
						<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
						<div
							class="reader-names"
							role="group"
							tabindex="-1"
							aria-label="Names on line {number}: choose one to see where it is defined"
							data-line-menu
							onkeydown={(event) => {
								if (event.key !== 'Escape') return;
								event.preventDefault();
								event.stopPropagation();
								void closeNames();
							}}
						>
							<span class="muted">Names on line {number}</span>
							<NamesMenu
								read={() => lineNames.of(side, number)}
								onpick={(name: NameOnLine) => {
									peek(number, name);
								}}
							/>
							<button type="button" class="small quiet tool" onclick={() => void closeNames()}>
								Cancel
							</button>
						</div>
					{/if}
				{/each}
			{/if}
		{/if}
	</div>
	{#if file !== undefined && file.lineCount > FILE_PAGE_LINES}
		<footer>
			<button
				type="button"
				disabled={first === 1}
				aria-disabled={loading}
				onclick={() => {
					pageAt(first - FILE_PAGE_LINES);
				}}
			>
				Previous lines
			</button>
			<span role="status">
				Lines {first}–{Math.min(file.lineCount, first + FILE_PAGE_LINES - 1)} of {file.lineCount}
			</span>
			<button
				type="button"
				disabled={first + FILE_PAGE_LINES > file.lineCount}
				aria-disabled={loading}
				onclick={() => {
					pageAt(first + FILE_PAGE_LINES);
				}}
			>
				Next lines
			</button>
			<form onsubmit={jump}>
				<label for="reader-line">Go to line</label>
				<input
					id="reader-line"
					type="number"
					min="1"
					max={file.lineCount}
					bind:value={lineInput}
					required
				/>
				<button type="submit">Go</button>
			</form>
		</footer>
	{/if}
</dialog>

<style>
	dialog {
		width: min(80rem, calc(100% - var(--space-32)));
		padding: 0;
	}

	dialog[open] {
		display: flex;
		flex-direction: column;
	}

	header,
	footer {
		padding: var(--space-12) var(--space-16);
	}

	header {
		border-bottom: 1px solid var(--color-border);
	}

	h2 {
		margin: 0 0 var(--space-8);
		font-size: var(--size-body);
	}

	.actions,
	footer,
	form {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--space-8);
		margin: 0;
	}

	/* Where the file is from, then, on the right, what can be done. */
	.standing {
		margin-right: auto;
	}

	.row-break {
		display: none;
	}

	@media (max-width: 40rem) {
		.actions {
			justify-content: flex-end;
		}

		.standing {
			flex-basis: 100%;
		}

		/* With Find references, it shares the first row, over a row of no height and half the gaps. */
		.split {
			row-gap: var(--space-4);
		}

		.split .standing {
			flex: 1 1 0;
			order: -3;
		}

		.find {
			order: -2;
		}

		.row-break {
			display: block;
			flex-basis: 100%;
			order: -1;
		}
	}

	.reader-body {
		overflow: auto;
		min-height: 3.25rem;
	}

	/* At the dialog's foot, its rounded corners clip the number column's background. */
	.reader-body:last-child {
		border-bottom-left-radius: var(--radius);
		border-bottom-right-radius: var(--radius);
	}

	.reader-body p {
		margin: var(--space-12) var(--space-16);
	}

	.reader-row {
		display: grid;
		grid-template-columns: 6.5ch 1fr;
		align-items: baseline;
		min-width: max-content;
		font-family: var(--font-code);
		font-size: var(--size-code);
		line-height: var(--line-code);
		font-variant-ligatures: none;
		font-feature-settings:
			'calt' 0,
			'liga' 0;
		letter-spacing: var(--code-spacing);
	}

	.reader-code {
		white-space: pre;
		tab-size: 4;
		padding-inline: var(--space-12);
	}

	/* Kept at the left, so a line scrolled sideways, as to a search's match, still says its number. */
	.gutter {
		position: sticky;
		left: 0;
		padding: 0 var(--space-8) 0 0;
		text-align: right;
		color: var(--color-muted);
		background: var(--color-background);
		font: inherit;
	}

	button.gutter {
		display: block;
		border: 0;
		border-radius: 0;
		background: var(--color-hover);
		color: var(--color-text);
	}

	button.gutter:hover {
		background: var(--color-chosen);
		text-decoration: underline;
	}

	.changed,
	.changed:not(.target) span.gutter {
		background: var(--color-subtle);
	}

	/* The line a search of the repository opened the file at, marked on its number too. */
	.target,
	.target .gutter {
		background: var(--color-chosen);
	}

	.target .gutter {
		box-shadow: inset var(--space-4) 0 0 var(--color-accent);
	}

	/*
	 * Lines without their numbers (`lineNumbers`, DESIGN 8.2), as a diff's are:
	 * each line's button keeps its place, as narrow as a phone's number was to
	 * press, with its marker, + or −, or blank on an unchanged line, and its
	 * name still says the line's number. The same rules twice, once for the choice and once for a narrow window left automatic, and the two copies must stay the same.
	 */
	:global(:root[data-line-numbers='hidden']) .reader-body {
		/* A line is one line tall, blank or not, its button the whole of it, with no number in the flow. */
		& .reader-row {
			grid-template-columns: 1.75rem 1fr;
			min-block-size: 1lh;
		}

		& .gutter {
			align-self: stretch;
			padding: 0;
			text-align: center;
		}

		/* An unchanged line's marker has a faint ground and a hairline at its edge, so the place to tap can be seen. */
		& .reader-row:not(.marked, .target) button.pick-line:not(.sign) {
			background: linear-gradient(to left, var(--color-border) 1px, var(--color-subtle) 1px);
		}

		& .line-number {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
			white-space: nowrap;
		}
	}

	@media (max-width: 60rem) {
		:global(:root:not([data-line-numbers='shown'])) .reader-body {
			/* A line is one line tall, blank or not, its button the whole of it, with no number in the flow. */
			& .reader-row {
				grid-template-columns: 1.75rem 1fr;
				min-block-size: 1lh;
			}

			& .gutter {
				align-self: stretch;
				padding: 0;
				text-align: center;
			}

			/* An unchanged line's marker has a faint ground and a hairline at its edge, so the place to tap can be seen. */
			& .reader-row:not(.marked, .target) button.pick-line:not(.sign) {
				background: linear-gradient(to left, var(--color-border) 1px, var(--color-subtle) 1px);
			}

			& .line-number {
				position: absolute;
				width: 1px;
				height: 1px;
				overflow: hidden;
				clip-path: inset(50%);
				white-space: nowrap;
			}
		}
	}

	footer {
		border-top: 1px solid var(--color-border);
	}

	.explore {
		margin: var(--space-8) 0 0;
	}

	.trail ol {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-4) var(--space-8);
		margin: 0;
	}

	.trail li + li::before {
		content: '›';
		margin-right: var(--space-8);
		color: var(--color-muted);
	}

	.trail .count {
		display: none;
	}

	/* On a phone, the trail folds to its last step and a count; Back goes along it. */
	@media (max-width: 40rem) {
		.trail .earlier {
			display: none;
		}

		.trail .count {
			display: inline;
		}

		.trail li + li::before {
			content: none;
		}
	}

	/* What is drawn under a line, a comment or the menu, stays in view as the lines scroll sideways. */
	.reader-under {
		position: sticky;
		left: 0;
		max-width: min(var(--measure), 100%);
		margin: var(--space-8) var(--space-12);
	}

	.reader-menu {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-8);
	}

	.reader-menu:focus {
		outline: none;
	}

	/* The lines taken, and those a comment being written is on. */
	.marked,
	.marked .gutter {
		background: var(--color-chosen);
	}

	button.pick-line {
		display: block;
		border: 0;
		border-radius: 0;
		background: var(--color-background);
		color: var(--color-muted);
	}

	button.pick-line.sign {
		background: var(--color-hover);
		color: var(--color-text);
	}

	button.pick-line:hover {
		color: var(--color-text);
		text-decoration: underline;
	}

	.reader-names {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-8);
		margin: var(--space-8) var(--space-12);
	}

	.reader-names:focus {
		outline: none;
	}

	.over-name .reader-code {
		cursor: pointer;
	}

	button.names-line {
		display: block;
		border: 0;
		border-radius: 0;
		background: var(--color-background);
		color: var(--color-muted);
	}

	button.names-line:hover {
		color: var(--color-text);
		text-decoration: underline;
	}

	form {
		margin-left: auto;
	}

	form input {
		width: 9ch;
	}
	@media (pointer: coarse) {
		header button,
		footer button {
			min-height: 2.75rem;
		}
	}
</style>
