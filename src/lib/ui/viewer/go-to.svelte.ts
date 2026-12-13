/**
 * Going from a Delve's page to what the reviewer and the agent said on its
 * lines: a comment, a flag (`F`), a thread of an earlier review (`p`), an
 * agent's note or question listed in the dock, a section's cross-reference,
 * and what a rendered Markdown block's marker names, each at its lines in the
 * version shown, with the keyboard on it. A Markdown file drawn rendered, which has no lines to go
 * to, is drawn as its source first (DESIGN 8.4). The page gives it the viewer
 * it shows, the comments, its settings and how to go to a part.
 */

import { tick } from 'svelte';
import type { CrossReferenceView, DraftCommentView, EarlierThreadView } from '#lib/api/schemas.ts';
import type { EscapedPath } from '#lib/core/path-bytes.ts';
import type { Side } from '#lib/core/side.tiny.ts';
import type { LineNumber } from '#lib/core/line-number.tiny.ts';
import type { PartIndex } from '#lib/core/part-index.tiny.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import type { Layout } from '#lib/core/settings.ts';
import { shownPath } from '#lib/core/shown-path.tiny.ts';
import { drawnSide, sideBySideRows } from '#lib/core/viewer/side-by-side.ts';
import type { BlockThing } from './block-thing.ts';
import {
	bookmarkDestination,
	bookmarkedRow,
	markedLine,
	readingLines,
	rowInView,
	isOwnChange,
	type BookmarkDestination,
	type BookmarkLine
} from './bookmark.ts';
import { Writing, type CommentPlace, type Comments } from './comments.svelte.ts';
import type { LineTarget } from './file-reading.svelte.ts';
import { revealInFooter } from './footer-scroll.ts';
import type { PageSettings } from './page-settings.svelte.ts';
import type { Viewer } from './viewer.svelte.ts';
import type { PartState } from './part-state.ts';
import { wholeHunkHidden } from './white-space-notice.ts';

/** What the page tells its going to things on lines. */
export interface GoToHow {
	/** The viewer the page shows now, if any. */
	readonly viewer: () => Viewer | undefined;
	/** A Delve's comments, kept by the tab. */
	readonly comments: (id: ReportId) => Comments;
	/** Comments that are never read, for the Delve as of a finished review. */
	readonly noComments: (id: ReportId) => Comments;
	readonly settings: PageSettings;
	/** Whether the page shows every file once, by file. */
	readonly byFile: () => boolean;
	readonly layout: () => Layout;
	/** How much of the window's top is kept by what stays there. */
	readonly stickyTop: () => number;
	/** The part the person is on, for a key. */
	readonly currentPart: () => PartIndex | undefined;
	/** Moves to a part, as the page does. */
	readonly goToPart: (
		at: PartIndex,
		open: boolean,
		how: { stillGoing: () => boolean }
	) => Promise<void>;
	/** Stops a return to a place under way. */
	readonly stopRestoring: () => void;
	/** The line the page marks as the one gone to, if any. */
	readonly lineTarget: () => LineTarget | undefined;
	readonly setLineTarget: (target: LineTarget | undefined) => void;
	readonly scrollToTop: (element: HTMLElement) => void;
	/**
	 * Opens the file reader at lines of a file the diff does not change, where
	 * a comment on them is drawn (DESIGN 8.7), as a step Back to the review
	 * returns from.
	 */
	readonly openInReader: (place: CommentPlace, what: DraftCommentView | Writing) => Promise<void>;
	/** Opens the file reader at the lines of a thread of an earlier review on a file the diff does not change. */
	readonly openThreadInReader: (
		thread: EarlierThreadView,
		at: CommentPlace['anchor']
	) => Promise<void>;
}

/** A place in reading order: the part, then the block and the row it is drawn in, in the layout shown. */
export type ReadingPlace = readonly [part: number, block: number, row: number];

export function comparePlaces(a: ReadingPlace, b: ReadingPlace): number {
	return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

/**
 * The threads `p` goes through, open ones in the order they were started; in
 * the changes since a review, those whose code changed first (DESIGN 6.5).
 * After the last gone to, the next, and after the last of them the first again,
 * which is said when there are several.
 */
export function nextOpenThread<
	T extends { readonly id: unknown; readonly status: EarlierThreadView['status'] }
>(
	threads: readonly T[],
	inSince: boolean,
	last: number | undefined
): { readonly next: T; readonly backToFirst: boolean } | undefined {
	const unresolved = threads.filter((t) => t.status !== 'resolved');
	const open = inSince
		? [
				...unresolved.filter((t) => t.status === 'changed'),
				...unresolved.filter((t) => t.status !== 'changed')
			]
		: unresolved;
	const after = open.findIndex((t) => Number(t.id) === last);
	const next = open[after + 1] ?? open[0];
	if (next === undefined) return undefined;
	return { next, backToFirst: after >= 0 && after + 1 >= open.length && open.length > 1 };
}

/**
 * Why `F` finds no flag to go to on version `version`, of the reviewer's
 * `flags`: none yet, those of this version all on lines not drawn, or all on
 * an earlier version.
 */
export function noFlagHereWords(
	flags: readonly { readonly version: number }[],
	version: number
): string {
	return flags.length === 0
		? 'No lines are flagged yet. Press f on a line to flag it.'
		: flags.some((f) => f.version === version)
			? 'Your flags are on lines the changes since do not draw. Open Draft comments to see them.'
			: 'Your flags are on lines of an earlier version. Open Draft comments to see them.';
}

/**
 * Of the flags of one part, in the order they are drawn, the first after the
 * place `from`: from the flag `on`, past it and past the flags drawn with it
 * that come before it.
 */
export function flagAfter<
	T extends { readonly flag: { readonly id: unknown }; readonly place: ReadingPlace }
>(same: readonly T[], from: ReadingPlace, on: number | undefined): T | undefined {
	const at = on === undefined ? undefined : same.find((q) => Number(q.flag.id) === on);
	return same.find((p) => {
		if (at === undefined) return comparePlaces(p.place, from) >= 0;
		return (
			comparePlaces(p.place, at.place) > 0 ||
			(comparePlaces(p.place, at.place) === 0 && Number(p.flag.id) > Number(at.flag.id))
		);
	});
}

/**
 * Where a line of the version shown is drawn: in the part of its file that
 * owns it, else where it is drawn as context, with the parts' lines loaded.
 */
export async function linesHome(
	shown: Viewer,
	files: readonly PartState[],
	line: BookmarkLine,
	going: () => boolean
): Promise<BookmarkDestination | undefined> {
	let destination: BookmarkDestination | undefined;
	for (const part of files) {
		await shown.load(part.index);
		if (!going()) return undefined;
		const found = bookmarkDestination(part, line);
		if (found !== undefined && (destination === undefined || found.priority > destination.priority))
			destination = found;
		if (isOwnChange(destination)) break;
	}
	return destination;
}

/** Each hunk's lines as drawn, by the row each is drawn in side by side. */
const SIDE_BY_SIDE_ROWS = new WeakMap<readonly unknown[], readonly number[]>();

/**
 * The row a line found in a block is drawn in, in the layout shown: side by
 * side, an added line is beside the removed line it replaces, so it can be
 * above a removed line the unified view draws before it.
 */
function drawnRow(shown: Viewer, found: BookmarkDestination, layout: Layout): number {
	const block = found.block;
	if (block.kind === 'hidden') return found.row;
	const line = block.lines[found.row];
	const drawn = shown.drawnLines(block);
	const at = drawn.findIndex((item) =>
		item.kind === 'line' ? item.line === line : item.removed === line || item.added === line
	);
	if (at < 0) return found.row;
	if (layout !== 'side-by-side') return at;
	let rows = SIDE_BY_SIDE_ROWS.get(drawn);
	if (rows === undefined) {
		rows = sideBySideRows(drawn, drawnSide);
		SIDE_BY_SIDE_ROWS.set(drawn, rows);
	}
	return rows[at] ?? at;
}

/** Where a line is drawn in a part whose lines are loaded; the earliest, of several. */
function earliestPlace(
	shown: Viewer,
	part: PartState,
	lines: readonly BookmarkLine[],
	layout: Layout
): ReadingPlace | undefined {
	let earliest: ReadingPlace | undefined;
	for (const line of lines) {
		const found = bookmarkDestination(part, line);
		if (found === undefined) continue;
		const place: ReadingPlace = [part.index, found.index, drawnRow(shown, found, layout)];
		if (earliest === undefined || comparePlaces(place, earliest) < 0) earliest = place;
	}
	return earliest;
}

/**
 * Whether a thread is open at lines going to brings into view: drawn among
 * the lines of the version shown, or in a Markdown file drawn rendered,
 * whose source going to it shows.
 */
function drawnAtLines(shown: Viewer, thread: EarlierThreadView): boolean {
	const at = thread.at;
	return at !== null && thread.status !== 'resolved' && shown.reachesAt(at);
}

export class GoTo {
	readonly #how: GoToHow;
	/** The thread of an earlier review last gone to with `p`, by id. */
	#lastThread: number | undefined;
	/** The jump to a comment's lines under way, which a later one, or another viewer, replaces. */
	#commentJump: object | undefined;
	/** The `F` press under way, which a later one, or another viewer, replaces. */
	#flagJump: object | undefined;
	/** The flag `F` last went to and could not show, so the next press goes past it. */
	#unshownFlag: { readonly id: number; readonly part: number } | undefined;

	constructor(how: GoToHow) {
		this.#how = how;
	}

	/**
	 * From a rendered block to its source (DESIGN 8.4): every Markdown file
	 * drawn as its source, and the keyboard on the number of the block's first
	 * line, where it is commented on as any line is.
	 */
	showSource = async (at: PartIndex, side: Side, line: LineNumber): Promise<void> => {
		const shown = this.#how.viewer();
		const part = shown?.parts[at];
		if (shown === undefined || part === undefined) return;
		await this.#how.settings.setMarkdownView('source');
		await this.#goToLine(
			part.part.path,
			{ side, line },
			(text) => {
				shown.announcement = text;
			},
			(element) => {
				element
					.querySelector<HTMLElement>(
						`button.pick-line[data-reading-line="${side}:${String(line)}"]`
					)
					?.focus({ preventScroll: true });
			}
		);
	};

	/**
	 * Before the page goes to lines of a file that is drawn rendered, which has
	 * no lines to go to, every Markdown file is drawn as its source, as from a
	 * block's number: a comment, a flag, a thread, a match, a bookmark or a
	 * jump from the file reader is then found at its lines (DESIGN 8.4). The
	 * caller's `stillWanted` says whether its move is still the one wanted once
	 * the file's sides are read, so a move given up meanwhile changes nothing.
	 */
	sourceForLines = async (path: EscapedPath, stillWanted: () => boolean): Promise<void> => {
		const how = this.#how;
		const shown = how.viewer();
		if (shown === undefined) return;
		// Read again after the wait, in which the person or another page may have changed them.
		const mayDraw = (): boolean =>
			how.settings.markdownView === 'rendered' &&
			shown.parts.some((p) => p.part.path === path && shown.mayDrawMarkdown(p));
		if (!mayDraw()) return;
		// Whether it is drawn rendered is known once its sides are read: one too large is its source.
		await shown.readMarkdown(path);
		if (how.viewer() !== shown || !stillWanted() || !mayDraw()) return;
		await how.settings.setMarkdownView('source');
	};

	/**
	 * Goes to a thread of an earlier review: among the lines of the version
	 * shown when it is drawn there; in the file reader, as a step Back to the
	 * review returns from, when its file is not in this version's diff
	 * (DESIGN 8.7); else to where the list above the diff draws it in full, as
	 * for one whose lines are gone.
	 */
	goToThread = async (thread: EarlierThreadView): Promise<void> => {
		const shown = this.#how.viewer();
		if (shown === undefined) return;
		this.#lastThread = Number(thread.id);
		const at = thread.at;
		if (at !== null && drawnAtLines(shown, thread)) {
			await this.goToComment({ version: shown.version, anchor: at }, { thread: Number(thread.id) });
			return;
		}
		if (at !== null && thread.status !== 'resolved' && shown.readsInReader(at)) {
			await this.#how.openThreadInReader(thread, at);
			return;
		}
		// In the dock, which is opened for it.
		const settings = this.#how.settings;
		if (!settings.settings.overallReviewOpen) settings.setOverallOpen(true);
		await tick();
		const card = document.querySelector<HTMLElement>(`[data-listed-thread="${String(thread.id)}"]`);
		if (card === null) return;
		card.focus({ preventScroll: true });
		revealInFooter(card);
	};

	/** In the changes since a review: goes to the first thread whose code changed since (DESIGN 6.5). */
	firstChangedThread = async (): Promise<void> => {
		const first = this.#how.viewer()?.threads.find((t) => t.status === 'changed');
		if (first !== undefined) await this.goToThread(first);
	};

	/**
	 * Goes from the dock to lines it lists something on, such as an agent note
	 * in a Markdown file drawn rendered, and puts the keyboard on what `focus`
	 * finds there.
	 */
	goToListedLines = async (anchor: CommentPlace['anchor'], focus: string): Promise<void> => {
		const shown = this.#how.viewer();
		if (shown === undefined) return;
		await this.#goToLine(
			anchor.path,
			{ side: anchor.side, line: anchor.last },
			(text) => {
				shown.announcement = text;
			},
			(element) => {
				element.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true });
			}
		);
	};

	/**
	 * Goes from a section's "See also" to the lines a cross-reference names,
	 * in the part that owns them (DESIGN 4.3), with the keyboard on the number
	 * of its first line where lines take it, and otherwise on the part; to the
	 * change to a file itself, to the part that holds it.
	 */
	goToReference = async (reference: CrossReferenceView): Promise<void> => {
		const shown = this.#how.viewer();
		if (shown === undefined) return;
		const lines = reference.lines;
		if (lines === null) {
			const at = shown.partOf(reference.home.group, reference.path, reference.home.step);
			if (at !== undefined) await this.#how.goToPart(at, true, { stillGoing: () => true });
			return;
		}
		await this.#goToLine(
			reference.path,
			{ side: lines.side, line: lines.first },
			(text) => {
				shown.announcement = text;
			},
			(element) => {
				element
					.querySelector<HTMLElement>(
						`button.pick-line[data-reading-line="${lines.side}:${String(lines.first)}"]`
					)
					?.focus({ preventScroll: true });
			}
		);
	};

	/**
	 * Goes from a row of Declarations changed to its first changed line in
	 * the group that lists it (DESIGN 8.7), or from what holds it to its
	 * first line, with the keyboard on its number. Says whether it arrived,
	 * not replaced meanwhile by another jump.
	 */
	goToDeclaration = async (
		path: EscapedPath,
		at: { readonly side: Side; readonly line: LineNumber }
	): Promise<boolean> => {
		const shown = this.#how.viewer();
		if (shown === undefined) return false;
		return await this.#goToLine(
			path,
			at,
			(text) => {
				shown.announcement = text;
			},
			(element) => {
				element
					.querySelector<HTMLElement>(
						`button.pick-line[data-reading-line="${at.side}:${String(at.line)}"]`
					)
					?.focus({ preventScroll: true });
			}
		);
	};

	/**
	 * Goes from a rendered Markdown block's marker to what is on its lines,
	 * in the file's source, with the keyboard on it, as the review's lists go to it.
	 */
	goToBlockThing = async (thing: BlockThing): Promise<void> => {
		switch (thing.kind) {
			case 'comment':
			case 'flag':
				await this.goToComment(thing.comment, thing.comment);
				return;
			case 'note':
				await this.goToListedLines(
					thing.note.anchor,
					`[data-agent-note="${String(thing.note.id)}"]`
				);
				return;
			case 'question':
				if (thing.request.anchor.kind !== 'lines') return;
				await this.goToListedLines(
					thing.request.anchor,
					`[data-agent-request="${String(thing.request.id)}"]`
				);
				return;
			case 'thread':
				await this.goToThread(thing.thread);
				return;
		}
	};

	/** Goes to a saved comment from the list of the draft's comments: a reply, to it in its thread. */
	goToListed = async (place: CommentPlace, what: DraftCommentView | Writing): Promise<void> => {
		const reply = what instanceof Writing || what.replyTo === null ? undefined : what;
		const thread =
			reply === undefined
				? undefined
				: this.#how.viewer()?.threads.find((t) => t.id === reply.replyTo);
		// A box under a row of Declarations changed, new or a saved comment's being changed, is
		// gone to there, and takes the keyboard.
		const shown = this.#how.viewer();
		const box =
			what instanceof Writing
				? what
				: shown === undefined
					? undefined
					: this.#how.comments(shown.id).changing(what);
		if (box?.openedIn === 'panel') {
			if (box.inPanel > 0) {
				box.focusAsked += 1;
				return;
			}
			// No panel on the screen draws its row: it is written among its lines from now on.
			box.openedIn = 'lines';
			box.panelRow = undefined;
			if (reply === undefined) {
				await this.goToComment(place, box);
				return;
			}
		}
		if (reply === undefined || thread === undefined) {
			await this.goToComment(place, what);
			return;
		}
		await this.goToThread(thread);
		document
			.querySelector<HTMLElement>(`[data-comment="${String(reply.id)}"]`)
			?.focus({ preventScroll: true });
	};

	/**
	 * Goes to the next thread of an earlier review still open among the lines,
	 * after the one last gone to, in the order they were started, back to the
	 * first after the last; says so when there is none.
	 */
	nextThread = async (): Promise<void> => {
		const shown = this.#how.viewer();
		if (shown === undefined) return;
		const turn = nextOpenThread(shown.threads, shown.since !== undefined, this.#lastThread);
		if (turn === undefined) {
			this.#how.comments(shown.id).said =
				'No comment from an earlier review is open on this version.';
			return;
		}
		if (turn.backToFirst) {
			this.#how.comments(shown.id).said = 'Back to the first comment from an earlier review.';
		}
		await this.goToThread(turn.next);
	};

	/**
	 * Goes to lines of the version shown that a comment is on, saved or being
	 * written: to the part of the file that owns them, opened, with the lines
	 * drawn, as a bookmark is returned to. A line among unchanged lines that
	 * are folded away gets a small window opened around it. The comment, or
	 * its box, then takes the keyboard.
	 */
	goToComment = async (
		place: CommentPlace,
		what: DraftCommentView | Writing | { readonly thread: number }
	): Promise<void> => {
		const shown = this.#how.viewer();
		if (shown === undefined || place.version !== shown.version) return;
		if (!('thread' in what) && !what.fileInDiff) {
			await this.#how.openInReader(place, what);
			return;
		}
		const comments = this.#how.comments(shown.id);
		// In the changes since, lines this version deletes are the earlier code's, read only: not drawn.
		if (shown.since !== undefined && place.anchor.side === 'old') {
			comments.said =
				'Those lines are ones this version deletes, which the changes since do not draw. Show the whole diff to go to them.';
			return;
		}
		await this.#goToLine(
			place.anchor.path,
			{ side: place.anchor.side, line: place.anchor.last },
			(text) => {
				comments.said = text;
			},
			(element) => {
				if (what instanceof Writing) {
					what.focusAsked += 1;
				} else if ('thread' in what) {
					element
						.querySelector<HTMLElement>(`[data-thread="${String(what.thread)}"]`)
						?.focus({ preventScroll: true });
				} else {
					element
						.querySelector<HTMLElement>(`[data-comment="${String(what.id)}"]`)
						?.focus({ preventScroll: true });
				}
			}
		);
	};

	/**
	 * Goes to a line of the version shown: to the part of the file that owns
	 * it, opened, with the line drawn, as a bookmark is returned to. A line
	 * among unchanged lines that are folded away gets a small window opened
	 * around it. Once its row is at the top, `arrived` is given the part, to
	 * put the keyboard where it belongs; what went wrong is given to `say`.
	 * Says whether it arrived, and was not replaced meanwhile by another jump.
	 */
	async #goToLine(
		path: EscapedPath,
		line: BookmarkLine,
		say: (text: string) => void,
		arrived: (element: HTMLElement) => void
	): Promise<boolean> {
		const how = this.#how;
		const shown = how.viewer();
		if (shown === undefined) return false;
		const jump = {};
		this.#commentJump = jump;
		const going = (): boolean => this.#commentJump === jump && how.viewer() === shown;
		await this.sourceForLines(path, going);
		if (!going()) return false;
		const files = shown.parts.filter((part) => part.part.path === path);
		const name = shownPath(path);
		const destination = await linesHome(shown, files, line, going);
		if (!going()) return false;
		const part = destination?.part ?? files[0];
		if (part === undefined) {
			say(`${name} is not in this version of the Delve.`);
			return false;
		}
		how.stopRestoring();
		if (destination !== undefined) {
			part.showLarge = true;
			part.measuring = true;
		}
		const target = { part, line };
		try {
			await how.goToPart(part.index, true, { stillGoing: going });
			if (destination === undefined || !going()) {
				if (going()) say(`Those lines could not be shown. This is the start of ${name}.`);
				return false;
			}
			const block = destination.block;
			if (block.kind === 'hidden') {
				await shown.openBookmarkContext(part.index, destination.index, line);
				if (!going()) return false;
			}
			if (block.kind === 'elsewhere') block.shown = true;
			if (block.kind === 'hunk' && wholeHunkHidden(shown.drawnLines(block)) !== undefined) {
				block.showWhiteSpace = true;
			}
			how.setLineTarget(target);
			await tick();
			await tick();
			if (!going()) return false;
			const element = document.getElementById(`part-${String(part.index)}`);
			const row = element === null ? null : bookmarkedRow(element, line);
			if (element === null || row === null) {
				say(`Those lines could not be shown. This is the start of ${name}.`);
				return false;
			}
			how.scrollToTop(row);
			arrived(element);
			return going();
		} finally {
			if (how.lineTarget() === target) how.setLineTarget(undefined);
			part.measuring = false;
		}
	}

	/**
	 * Where the reader is, for `F`: the line whose number the keyboard is on;
	 * the line drawn above what else in the lines has it; or else the first
	 * line of the part they are on that is on the screen; or else the start of
	 * that part. A row side by side draws a line of each side: the earlier counts.
	 */
	#readingPlace(shown: Viewer): ReadingPlace | undefined {
		const how = this.#how;
		const at = how.currentPart();
		const part = at === undefined ? undefined : shown.parts[at];
		if (part === undefined) return undefined;
		const start: ReadingPlace = [part.index, -1, -1];
		const element = document.getElementById(`part-${String(part.index)}`);
		if (element === null || part.lines.kind !== 'loaded') return start;
		const layout = how.layout();
		const active = document.activeElement;
		if (active !== null && element.contains(active)) {
			const own = active.closest('[data-reading-line]');
			const line = own === null ? null : markedLine(own);
			if (line !== null) return earliestPlace(shown, part, [line], layout) ?? start;
			// A comment is drawn under its last line: the row above it says which.
			let row = active.closest('tr');
			while (row !== null) {
				const lines = readingLines(row);
				if (lines.length > 0) return earliestPlace(shown, part, lines, layout) ?? start;
				row =
					row.previousElementSibling instanceof HTMLTableRowElement
						? row.previousElementSibling
						: null;
			}
		}
		const stickyTop = how.stickyTop();
		const box = element.getBoundingClientRect();
		if (box.bottom <= stickyTop || box.top >= window.innerHeight) return start;
		const header = element.querySelector('header')?.getBoundingClientRect().bottom ?? 0;
		const row = rowInView(element, Math.max(stickyTop, box.top, header), window.innerHeight);
		return row === null ? start : (earliestPlace(shown, part, readingLines(row), layout) ?? start);
	}

	/**
	 * `F`: to the next flag on the version shown, in reading order, after the
	 * place the reader is on: by the part that draws its lines, then where they
	 * are drawn in it. After the last, back to the first. A flag on an earlier
	 * version is in the list of comments, which says so. Only a file split
	 * between parts, and the parts it must compare within, have their lines loaded.
	 */
	nextFlag = async (): Promise<void> => {
		const how = this.#how;
		const shown = how.viewer();
		if (shown === undefined) return;
		// As of a finished review, today's draft is not shown, so its flags are not walked.
		const comments = shown.asOf === undefined ? how.comments(shown.id) : how.noComments(shown.id);
		if (how.byFile()) {
			shown.announcement = 'Flags are drawn at their lines. Choose By section to see them.';
			return;
		}
		const flags = (comments.saved ?? []).filter((c) => c.kind === 'flag');
		// Only flags going to brings into view: in the changes since, not in a file not shown or on
		// lines this version deletes; in a Markdown file drawn rendered, its source is shown.
		const here = flags.filter((f) => f.version === shown.version && shown.reachesAt(f.anchor));
		if (here.length === 0) {
			shown.announcement = noFlagHereWords(flags, shown.version);
			return;
		}
		const jump = {};
		this.#flagJump = jump;
		const going = (): boolean => this.#flagJump === jump && how.viewer() === shown;
		// Where the reader is, taken before any lines are loaded.
		const from = this.#readingPlace(shown);
		const focused = document.activeElement?.closest('[data-comment]')?.getAttribute('data-comment');
		// The flag last gone to and not shown counts as where the reader is only
		// while they have not put the keyboard on a line since.
		const onLine = document.activeElement?.closest('[data-reading-line]') != null;
		const unshownFlag = this.#unshownFlag;
		const unshown =
			unshownFlag !== undefined && unshownFlag.part === how.currentPart() && !onLine
				? unshownFlag.id
				: undefined;
		const on = focused == null ? unshown : Number(focused);

		// The part of each flag: its file's one part, or the one that owns its lines.
		const parted: { flag: DraftCommentView; part: PartState }[] = [];
		for (const flag of here) {
			const files = shown.parts.filter((part) => part.part.path === flag.anchor.path);
			const first = files[0];
			if (first === undefined) continue;
			if (files.length === 1) {
				parted.push({ flag, part: first });
				continue;
			}
			const line = { side: flag.anchor.side, line: flag.anchor.last };
			const home = await linesHome(shown, files, line, going);
			if (!going()) return;
			parted.push({ flag, part: home?.part ?? first });
		}

		/** The flags of one part, in the order they are drawn, with where each is. */
		type Placed = { flag: DraftCommentView; place: ReadingPlace };
		const placedIn = async (index: number): Promise<Placed[] | undefined> => {
			const inPart = parted.filter((p) => p.part.index === index);
			const part = inPart[0]?.part;
			if (part === undefined) return [];
			await shown.load(part.index);
			if (!going()) return undefined;
			const layout = how.layout();
			return inPart
				.map(({ flag }) => ({
					flag,
					// A flag whose lines are not found is at the start of its part.
					place: earliestPlace(
						shown,
						part,
						[{ side: flag.anchor.side, line: flag.anchor.last }],
						layout
					) ?? [part.index, -1, -1]
				}))
				.sort((a, b) => comparePlaces(a.place, b.place) || Number(a.flag.id) - Number(b.flag.id));
		};
		const parts = parted
			.map((p) => p.part.index)
			.filter((index, at, all) => all.indexOf(index) === at)
			.sort((a, b) => a - b);

		let target: DraftCommentView | undefined;
		if (from !== undefined) {
			const same = await placedIn(from[0]);
			if (same === undefined) return;
			target = flagAfter(same, from, on)?.flag;
			const later = parts.find((index) => index > from[0]);
			if (target === undefined && later !== undefined) {
				const next = await placedIn(later);
				if (next === undefined) return;
				target = next[0]?.flag;
			}
		}
		if (target === undefined) {
			const first = parts[0];
			if (first === undefined) return;
			const wrapped = await placedIn(first);
			if (wrapped === undefined) return;
			target = wrapped[0]?.flag;
			if (from !== undefined && parted.length > 1) comments.said = 'Back to the first flag.';
		}
		if (target === undefined) return;
		const flag = target;
		await this.goToComment(flag, flag);
		if (!going()) return;
		const shownNow = document.activeElement
			?.closest('[data-comment]')
			?.getAttribute('data-comment');
		const part = parted.find((p) => p.flag.id === flag.id)?.part.index;
		this.#unshownFlag =
			shownNow === String(flag.id) || part === undefined
				? undefined
				: { id: Number(flag.id), part };
	};
}
