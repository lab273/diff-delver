/**
 * Reading a file of the repository from a Delve's page: the file opener, the
 * file reader the page's address opens (`file`, `side` and `version`, with
 * the `line` and `search` a search of the repository chose), Back and Forward
 * between the reader and the Delve, and jumping from the reader to the file's
 * change in the diff. A definition is peeked at over the page and opened in
 * the reader, along a trail Back to the review leaves in one press
 * (`peek.ts`). The page gives it the viewer it shows, its address and how to
 * go to a part.
 */

import { tick } from 'svelte';
import { resolve } from '$app/paths';
import { goto, invalidate } from '$app/navigation';
import { ReaderSearchSchema, type FileMatch, type ReaderSearch } from '#lib/api/schemas.ts';
import { parseEscapedPath, type EscapedPath } from '#lib/core/path-bytes.ts';
import { parseSide, type Side } from '#lib/core/side.tiny.ts';
import { parseLineNumber, type LineNumber } from '#lib/core/line-number.tiny.ts';
import { parseRevisionNumber, type RevisionNumber } from '#lib/core/revision-number.tiny.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import type { PartIndex } from '#lib/core/part-index.tiny.ts';
import { OPEN_FILE } from './bar-ids.ts';
import { bookmarkDestination, bookmarkedRow, isOwnChange, type BookmarkLine } from './bookmark.ts';
import {
	queryOf,
	readerQuery,
	shownAddress,
	withoutReader,
	type Address
} from './reader-address.ts';
import type { Viewer } from './viewer.svelte.ts';
import type { PartState } from './part-state.ts';
import type { PeekAsk, TrailStep } from './peek.ts';

/** A line the page goes to, drawn marked while it does. */
export interface LineTarget {
	readonly part: PartState;
	readonly line: BookmarkLine;
}

/** What the page tells its file reading. */
export interface FileReadingHow {
	/** The viewer the page shows now, if any. */
	readonly viewer: () => Viewer | undefined;
	/** The Delve the page is of. */
	readonly id: () => ReportId;
	/** The version the page's own address asked for, if any. */
	readonly requestedVersion: () => string | null;
	/** The page's address. */
	readonly url: () => Address;
	/** The address shown over it while the reader is open, if any. */
	readonly shallowUrl: () => Address | undefined;
	/** The state of the page's history entry. */
	readonly pageState: () => App.PageState;
	/** Whether changes that only change white space are drawn as unchanged lines. */
	readonly hideWhiteSpace: () => boolean;
	/** Moves to a part, as the page does. */
	readonly goToPart: (
		at: PartIndex,
		open: boolean,
		how: { stillGoing: () => boolean }
	) => Promise<void>;
	/** Draws a Markdown file as its source before going to its lines. */
	readonly sourceForLines: (path: EscapedPath, stillWanted: () => boolean) => Promise<void>;
	/** Stops a return to a place under way. */
	readonly stopRestoring: () => void;
	/** The line the page marks as the one gone to, if any. */
	readonly lineTarget: () => LineTarget | undefined;
	readonly setLineTarget: (target: LineTarget | undefined) => void;
	readonly scrollToTop: (element: HTMLElement) => void;
}

/** A jump from the reader to a file's change, under way. */
interface FileJump {
	readonly id: ReportId;
	readonly version: RevisionNumber;
	readonly path: EscapedPath;
	readonly side: Side;
	readonly line: LineNumber | undefined;
}

export class FileReading {
	readonly #how: FileReadingHow;
	/** Whether the file opener is open. */
	openerOpen = $state(false);
	/** What had the keyboard when a file was opened, to go back to. */
	#focus: HTMLElement | undefined;
	#jump: FileJump | undefined;
	#hadReader = false;
	/** What had the keyboard when a definition was peeked at, to go back to. */
	#peekFrom: HTMLElement | undefined;
	#hadPeek = false;

	/** The address the reader reads: the shallow one shown over the page, else the page's. */
	readonly address = $derived.by(() => this.#how.shallowUrl() ?? this.#how.url());
	readonly path = $derived(parseEscapedPath(this.address.searchParams.get('file') ?? ''));
	readonly side = $derived(parseSide(this.address.searchParams.get('side') ?? 'new'));
	readonly version = $derived.by(() =>
		parseRevisionNumber(
			Number(this.address.searchParams.get('version') ?? this.#how.viewer()?.version)
		)
	);
	/** Whether the reader is open. */
	readonly readerOpen = $derived(this.path.ok && this.side.ok && this.version.ok);
	/** The definition peeked at, if any. */
	readonly peeked = $derived.by(() => this.#how.pageState().peek);
	/** The files and lines the reader went to from the Delve. */
	readonly trail = $derived.by(() => (this.readerOpen ? (this.#how.pageState().trail ?? []) : []));
	/**
	 * How many history entries the reader is from the first of its own, and
	 * whether that is the Delve's: a reader an address opened has none of the
	 * Delve's under it.
	 */
	readonly #depth = $derived.by(() => {
		const state = this.#how.pageState();
		return state.depth ?? (state.fileOpenedFromDelve === true ? 1 : 0);
	});
	readonly #rooted = $derived.by(() => {
		const state = this.#how.pageState();
		return state.rooted ?? state.fileOpenedFromDelve === true;
	});
	/** The line the reader opens at, when a search of the repository chose one. */
	readonly line = $derived.by(() => {
		const line = parseLineNumber(Number(this.address.searchParams.get('line') ?? ''));
		return line.ok ? line.value : undefined;
	});
	/** What that search looked for, which the reader marks in its lines. */
	readonly search = $derived.by(() => {
		const read = ReaderSearchSchema.safeParse({
			search: this.address.searchParams.get('search'),
			matchCase: this.address.searchParams.get('matchCase') ?? 'false'
		});
		return read.success ? read.data : undefined;
	});

	constructor(how: FileReadingHow) {
		this.#how = how;
	}

	/** Opens the file opener, keeping what had the keyboard. */
	openOpener = (): void => {
		this.#jump = undefined;
		this.#keepFocus();
		this.openerOpen = true;
	};

	cancelOpener = async (): Promise<void> => {
		this.openerOpen = false;
		await tick();
		this.#focusAfter();
	};

	#keepFocus(): void {
		this.#focus =
			document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
	}

	#focusAfter(): void {
		const from = this.#focus;
		this.#focus = undefined;
		(from?.isConnected === true ? from : document.getElementById(OPEN_FILE))?.focus({
			preventScroll: true
		});
	}

	#openReader(query: URLSearchParams): Promise<void> {
		return goto(resolve(`/diffs/[id]?${query}`, { id: this.#how.id() }), {
			shallow: true,
			state: { fileOpenedFromDelve: true },
			persistState: true
		});
	}

	/** Opens a matching line of a search of the repository in the reader, as Open file does. */
	openSearchResult = async (
		path: EscapedPath,
		side: Side,
		line: LineNumber,
		searched: ReaderSearch
	): Promise<void> => {
		const viewer = this.#how.viewer();
		if (viewer === undefined) return;
		this.#jump = undefined;
		this.#keepFocus();
		const query = readerQuery(this.address, path, side, viewer.version);
		query.set('line', String(line));
		query.set('search', searched.search);
		query.set('matchCase', String(searched.matchCase));
		await this.#openReader(query);
	};

	/** Opens a file a rendered Markdown file links to in the file reader, as Open file does. */
	openLinkedFile = async (
		path: EscapedPath,
		side: Side,
		line: LineNumber | undefined
	): Promise<void> => {
		const viewer = this.#how.viewer();
		if (viewer === undefined) return;
		this.#jump = undefined;
		this.#keepFocus();
		const query = readerQuery(this.address, path, side, viewer.version);
		if (line !== undefined) query.set('line', String(line));
		await this.#openReader(query);
	};

	/**
	 * The comment the reader takes the keyboard to once its lines are read, as
	 * when it was opened to go to it from the draft review's list.
	 */
	focusOn = $state<string>();

	/**
	 * Opens lines of a file the diff does not change in the reader, as Open
	 * file does, for a comment on them (DESIGN 8.7): a saved one takes the
	 * keyboard once they are read, and the box of one being written once drawn.
	 */
	openAtComment = async (
		path: EscapedPath,
		line: LineNumber,
		comment: number | undefined
	): Promise<void> => {
		this.focusOn = comment === undefined ? undefined : `[data-comment="${String(comment)}"]`;
		await this.openLinkedFile(path, 'new', line);
	};

	/**
	 * Opens lines of a file the diff does not change in the reader for a
	 * thread of an earlier review on them, which takes the keyboard once they
	 * are read (DESIGN 8.7).
	 */
	openAtThread = async (path: EscapedPath, line: LineNumber, thread: number): Promise<void> => {
		this.focusOn = `[data-thread="${String(thread)}"]`;
		await this.openLinkedFile(path, 'new', line);
	};

	/** Opens the file picked in the opener. */
	pick = async (file: FileMatch): Promise<void> => {
		const viewer = this.#how.viewer();
		if (viewer === undefined) return;
		this.openerOpen = false;
		await this.#openReader(readerQuery(this.address, file.path, file.side, viewer.version));
	};

	/** Shows another file, or the other side, in the reader. */
	switchFile = async (path: EscapedPath, side: Side): Promise<void> => {
		if (!this.version.ok) return;
		const query = readerQuery(this.address, path, side, this.version.value);
		const state = this.#how.pageState();
		// The entry is the same step of the trail, now naming the file shown.
		const trail = state.trail ?? [];
		await goto(resolve(`/diffs/[id]?${query}`, { id: this.#how.id() }), {
			shallow: true,
			replace: true,
			state:
				trail.length === 0 ? state : { ...state, trail: [...trail.slice(0, -1), { path, side }] },
			persistState: true
		});
	};

	/** Peeks at where a name is defined, over the page: a history entry of its own. */
	peek = async (ask: PeekAsk): Promise<void> => {
		this.#peekFrom =
			document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
		const state = this.#how.pageState();
		const query = queryOf(this.address);
		await goto(
			resolve(query.size === 0 ? '/diffs/[id]' : `/diffs/[id]?${query}`, { id: this.#how.id() }),
			{
				shallow: true,
				state: { ...state, peek: ask },
				persistState: true
			}
		);
	};

	/** Shows another definition, or another of the line's names, in the peek. */
	peekAgain = async (ask: PeekAsk): Promise<void> => {
		const query = queryOf(this.address);
		await goto(
			resolve(query.size === 0 ? '/diffs/[id]' : `/diffs/[id]?${query}`, { id: this.#how.id() }),
			{
				shallow: true,
				replace: true,
				state: { ...this.#how.pageState(), peek: ask },
				persistState: true
			}
		);
	};

	/** Closes the peek, as Back does. */
	closePeek = (): void => {
		if (this.peeked !== undefined) history.back();
	};

	/**
	 * Opens a peeked definition, or a line that uses one, in the reader, in
	 * place of the peek: a step of the trail, which Back goes back from. A
	 * definition's step keeps its name, so the reader can find its references.
	 */
	openDefinition = async (
		path: EscapedPath,
		side: Side,
		line: LineNumber,
		name?: string
	): Promise<void> => {
		const version = this.version.ok ? this.version.value : this.#how.viewer()?.version;
		if (version === undefined) return;
		const reading = this.readerOpen;
		if (!reading) {
			this.#jump = undefined;
			this.#focus = this.#peekFrom;
		}
		// The peek's place goes to the step: nothing is left to go back to in it.
		this.#peekFrom = undefined;
		const state = this.#how.pageState();
		const step: TrailStep = { path, side, line, ...(name === undefined ? {} : { name }) };
		const query = readerQuery(this.address, path, side, version);
		query.set('line', String(line));
		await goto(resolve(`/diffs/[id]?${query}`, { id: this.#how.id() }), {
			shallow: true,
			replace: true,
			state: {
				fileOpenedFromDelve: true,
				depth: (reading ? this.#depth : 0) + 1,
				rooted: reading ? this.#rooted : true,
				trail: [...(reading ? (state.trail ?? []) : []), step]
			},
			persistState: true
		});
	};

	/**
	 * Back to the Delve from the reader, however far along the trail, in one
	 * press: back to the reader's first entry, and when an address opened it,
	 * on to the Delve from there. Closing the reader, with Escape or from the
	 * diff's side, does the same: Back is the browser's way along the trail.
	 */
	backToReview = (): Promise<void> => {
		// One at a time: the history's depth changes only once the browser has gone back.
		this.#goingBack ??= this.#goBackToReview().finally(() => {
			this.#goingBack = undefined;
		});
		return this.#goingBack;
	};

	/** The way back to the Delve under way, which a second ask joins instead of going back again. */
	#goingBack: Promise<void> | undefined;

	async #goBackToReview(): Promise<void> {
		const back = this.#depth + (this.peeked === undefined ? 0 : 1);
		if (back > 0) {
			const arrived = new Promise<undefined>((done) => {
				window.addEventListener(
					'popstate',
					() => {
						done(undefined);
					},
					{ once: true }
				);
			});
			history.go(-back);
			await arrived;
			await tick();
		}
		if (!this.#rooted && this.readerOpen) await this.#leaveReader();
	}

	/** Back along the trail to its step `at`: each step is an entry of its own. */
	backToStep = (at: number): void => {
		const back = this.trail.length - 1 - at;
		if (back > 0) history.go(-back);
	};

	/** From a peek to the change the Delve makes to a definition, back on the Delve. */
	showChange = async (path: EscapedPath, side: Side, line: LineNumber): Promise<void> => {
		const viewer = this.#how.viewer();
		const version = this.version.ok ? this.version.value : viewer?.version;
		if (viewer === undefined || version === undefined) return;
		this.#peekFrom = undefined;
		const jump: FileJump = { id: viewer.id, version, path, side, line };
		this.#jump = jump;
		await this.backToReview();
		if (this.readerOpen && this.#jump === jump) this.#jump = undefined;
	};

	/** Closes the reader, to the review: as Back to the review does. */
	close = (): Promise<void> => this.backToReview();

	/** Leaves the reader an address opened, which has no entry of the Delve's to go back to. */
	#leaveReader = async (): Promise<void> => {
		const query = withoutReader(this.address);
		await goto(
			resolve(query.size === 0 ? '/diffs/[id]' : `/diffs/[id]?${query}`, { id: this.#how.id() }),
			{
				shallow: true,
				replace: true
			}
		);
	};

	/** From the reader to the file's change in the diff, at `line` when given. */
	jumpFromFile = async (path: EscapedPath, side: Side, line?: LineNumber): Promise<void> => {
		const viewer = this.#how.viewer();
		if (!this.version.ok || viewer === undefined || this.#jump !== undefined) return;
		const version = this.version.value;
		const jump: FileJump = { id: viewer.id, version, path, side, line };
		this.#jump = jump;
		if (
			version === viewer.version &&
			this.#how.requestedVersion() === null &&
			!this.#how.url().searchParams.has('file')
		) {
			await this.backToReview();
			// Still in the reader, nothing is left to jump: the next Show in diff may.
			if (this.readerOpen && this.#jump === jump) this.#jump = undefined;
			return;
		}

		// Forward can restore the pinned page that opened the reader, even
		// after the preceding history entry was replaced with the latest Delve.
		// Navigate to the pinned diff so it still shows this version on reload.
		const query = withoutReader(this.address);
		query.set('version', String(version));
		await goto(resolve(`/diffs/[id]?${query}`, { id: viewer.id }), { reset: false });
	};

	/**
	 * Run in an effect, which it makes depend on whether the reader is open:
	 * once it closes, the keyboard goes back to what had it, or the page goes
	 * to the change the reader jumped to.
	 */
	watch(): void {
		const open = this.readerOpen;
		const peek = this.peeked !== undefined;
		if (!peek && this.#hadPeek && open === this.#hadReader) {
			// Closed over the same page: the keyboard goes back where it was.
			const from = this.#peekFrom;
			this.#peekFrom = undefined;
			const jump = this.#jump;
			void tick().then(async () => {
				if (jump !== undefined && !open && this.#jump === jump) {
					try {
						await this.#showFileChange(jump);
					} finally {
						if (this.#jump === jump) this.#jump = undefined;
					}
				} else if (from?.isConnected === true) from.focus({ preventScroll: true });
			});
		}
		this.#hadPeek = peek;
		if (open && !this.#hadReader) this.#jump = undefined;
		if (!open && this.#hadReader) {
			const jump = this.#jump;
			void tick().then(async () => {
				const address = shownAddress();
				const stillHere = (): boolean => !this.openerOpen && window.location.href === address.href;
				if (address.searchParams.has('file') || !stillHere()) return;
				if (jump === undefined) {
					// A shallow Back can reuse data from the reader's original page
					// even when that earlier history entry now asks for another version.
					if (this.#how.requestedVersion() !== address.searchParams.get('version')) {
						await invalidate('app:diff', true);
						if (!stillHere()) return;
					}
					this.#focusAfter();
				} else if (this.#jump === jump) {
					try {
						await this.#showFileChange(jump);
					} finally {
						if (this.#jump === jump) this.#jump = undefined;
					}
				}
			});
		}
		this.#hadReader = open;
	}

	async #showFileChange(jump: FileJump): Promise<void> {
		const how = this.#how;
		const shown = how.viewer();
		if (shown?.id !== jump.id || shown.version !== jump.version) return;
		const stillGoing = (): boolean =>
			this.#jump === jump &&
			how.viewer() === shown &&
			!this.readerOpen &&
			!shownAddress().searchParams.has('file');
		if (!stillGoing()) return;
		const parts = shown.parts.filter(({ part }) => part.path === jump.path);
		const fallback = parts[0];
		if (fallback === undefined) {
			this.#focusAfter();
			return;
		}
		if (jump.line === undefined) {
			await how.goToPart(fallback.index, true, { stillGoing });
			return;
		}

		const line: BookmarkLine = { side: jump.side, line: jump.line };
		await how.sourceForLines(jump.path, stillGoing);
		if (!stillGoing()) return;
		for (const part of parts) {
			await shown.load(part.index);
			if (!stillGoing()) return;
			const destination = bookmarkDestination(part, line);
			if (
				destination === undefined ||
				!isOwnChange(destination) ||
				destination.block.kind !== 'hunk'
			)
				continue;
			const block = destination.block;
			how.stopRestoring();
			part.showLarge = true;
			part.measuring = true;
			if (how.hideWhiteSpace()) block.showWhiteSpace = true;
			const target = { part, line };
			try {
				await how.goToPart(part.index, true, { stillGoing });
				if (!stillGoing()) return;
				how.setLineTarget(target);
				await tick();
				await tick();
				if (!stillGoing()) return;
				const element = document.getElementById(`part-${part.index}`);
				const row = element === null ? null : bookmarkedRow(element, line);
				if (row !== null) {
					row.tabIndex = -1;
					row.focus({ preventScroll: true });
					how.scrollToTop(row);
				}
			} finally {
				if (how.lineTarget() === target) how.setLineTarget(undefined);
				part.measuring = false;
			}
			return;
		}
		await how.goToPart(fallback.index, true, { stillGoing });
	}
}
