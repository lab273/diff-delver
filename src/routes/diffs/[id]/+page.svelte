<!--
	A Delve's page (DESIGN 8.2): its bar, with what needs attention and the
	tools; what its last update brought; its outline, with how far the review
	has got and the next thing to read; and the diff itself, group by group in
	reading order (or every file once), each file's part with its lines, ticked
	as the reviewer reads. This file is where the page moves to and what its keys
	do; what it draws is in the components it names.
-->
<script lang="ts">
	import { resolve } from '$app/paths';
	import { goto, invalidate, snapshot } from '$app/navigation';
	import ReviewAccess from '#lib/ui/ReviewAccess.svelte';
	import { onDestroy, tick, untrack } from 'svelte';
	import { page as shownPage } from '$app/state';
	import {
		compareModeName,
		nextCompareMode,
		type CompareMode
	} from '#lib/core/image/compare-modes.ts';
	import {
		markdownViewName,
		otherMarkdownView,
		type MarkdownView
	} from '#lib/core/markdown/markdown-file.ts';
	import { describeApiError } from '#lib/api/client.ts';
	import type {
		ChangeCheckResponse,
		DiffPage,
		DraftCommentView,
		EarlierThreadView,
		NextSourceOffer
	} from '#lib/api/schemas.ts';
	import type { SectionId } from '#lib/core/section-id.tiny.ts';
	import { describeTimeAgo } from '#lib/core/time-ago.ts';
	import { parseEscapedPath, type EscapedPath } from '#lib/core/path-bytes.ts';
	import { parseSide, type Side } from '#lib/core/side.tiny.ts';
	import { parseLineNumber, type LineNumber } from '#lib/core/line-number.tiny.ts';
	import FileOpener from '#lib/ui/viewer/FileOpener.svelte';
	import { delveSwitcher } from '#lib/ui/delve-switcher.svelte.ts';
	import FileReader from '#lib/ui/viewer/FileReader.svelte';
	import type { ChangesSinceView, FileMatch } from '#lib/api/schemas.ts';
	import { ReaderSearchSchema, type ReaderSearch } from '#lib/api/schemas.ts';
	import { shownPath } from '#lib/core/shown-path.tiny.ts';
	import {
		parseRevisionNumber,
		previousRevisionNumber,
		type RevisionNumber
	} from '#lib/core/revision-number.tiny.ts';
	import { ChangeChecks, type Shown } from '#lib/ui/change-checks.ts';
	import { pageClient } from '#lib/ui/client.ts';
	import type { FileView, GroupKeyView } from '#lib/api/schemas.ts';
	import { countOf, describeChanges } from '#lib/core/viewer/words.ts';
	import { nextShown, previousShown } from '#lib/core/viewer/reading-order.ts';
	import { drawnSide, sideBySideRows } from '#lib/core/viewer/side-by-side.ts';
	import type { WritingPlace } from '#lib/core/viewer/reading-places.ts';
	import { PageMover, type Move } from '#lib/ui/viewer/page-mover.ts';
	import { focusHandedOn, handFocusTo } from '#lib/ui/viewer/hand-focus.ts';
	import { BarFold } from '#lib/ui/viewer/bar-fold.svelte.ts';
	import { parsePartIndex, type PartIndex } from '#lib/core/part-index.tiny.ts';
	import type { OrderStep } from '#lib/core/order-step.tiny.ts';
	import FileList from '#lib/ui/viewer/FileList.svelte';
	import Outline from '#lib/ui/viewer/Outline.svelte';
	import { OVERVIEW, ReadingLine } from '#lib/ui/viewer/reading-line.svelte.ts';
	import { collapseReviewedPart } from '#lib/ui/viewer/collapse-reviewed.ts';
	import { MediaQuery, SvelteSet } from 'svelte/reactivity';
	import { daemonWatch } from '#lib/ui/daemon-watch.svelte.ts';
	import AppHeader from '#lib/ui/AppHeader.svelte';
	import DaemonReplaced from '#lib/ui/DaemonReplaced.svelte';
	import { describeBuild } from '#lib/core/build-identity.ts';
	import { delveNotices } from '#lib/core/viewer/delve-notices.ts';
	import DelveBar from '#lib/ui/viewer/DelveBar.svelte';
	import DelveDock from '#lib/ui/viewer/DelveDock.svelte';
	import GroupHead from '#lib/ui/viewer/GroupHead.svelte';
	import DelveDetails from '#lib/ui/viewer/DelveDetails.svelte';
	import DelveNews from '#lib/ui/viewer/DelveNews.svelte';
	import DelveNotices from '#lib/ui/viewer/DelveNotices.svelte';
	import MoreMenu from '#lib/ui/viewer/MoreMenu.svelte';
	import { tailnetWatch } from '#lib/ui/tailnet-watch.svelte.ts';
	import ViewMenu from '#lib/ui/viewer/ViewMenu.svelte';
	import { DELVE_TITLE, NOTICE_WORDS, OPEN_FILE, VIEW_MENU } from '#lib/ui/viewer/bar-ids.ts';
	import { putUpdateAway, updatePutAway } from '#lib/ui/viewer/put-away.ts';
	import { focusNow, heldFocus } from '#lib/ui/viewer/regroup-focus.ts';
	import { revealInFooter } from '#lib/ui/viewer/footer-scroll.ts';
	import { Comments, Writing, type CommentPlace } from '#lib/ui/viewer/comments.svelte.ts';
	import { keptComments } from '#lib/ui/viewer/kept-comments.ts';
	import type { ReportId } from '#lib/core/report-id.tiny.ts';
	import AgentMarkdown from '#lib/ui/viewer/AgentMarkdown.svelte';
	import Part from '#lib/ui/viewer/Part.svelte';
	import type { BlockThing } from '#lib/ui/viewer/block-thing.ts';
	import TickRefused from '#lib/ui/viewer/TickRefused.svelte';
	import Shortcuts from '#lib/ui/viewer/Shortcuts.svelte';
	import {
		actsOnRepeat,
		HeldShortcut,
		isFindKey,
		shortcutOf,
		type KeyPress
	} from '#lib/ui/viewer/keys.ts';
	import SearchBar from '#lib/ui/viewer/SearchBar.svelte';
	import type { CurrentMatch, SearchScope } from '#lib/ui/viewer/search.svelte.ts';
	import {
		bookmarkDestination,
		bookmarkedRow,
		lineInView,
		markedLine,
		readingLines,
		rowInView,
		parsePlaceLeft,
		readBookmark,
		saveBookmark,
		type Bookmark,
		type PlaceLeft,
		type BookmarkDestination,
		type BookmarkLine
	} from '#lib/ui/viewer/bookmark.ts';
	import { wholeHunkHidden } from '#lib/ui/viewer/white-space-notice.ts';
	import { whenReaderMoves } from '#lib/ui/viewer/reader-input.ts';
	import { keepInPlace } from '#lib/ui/viewer/keep-in-place.ts';
	import {
		done,
		NEXT_BATCH,
		startOf,
		Viewer,
		type FrameRead,
		type GroupInfo,
		type PartState,
		type TickTarget
	} from '#lib/ui/viewer/viewer.svelte.ts';
	import {
		describeCodeFont,
		describeCodeSpacing,
		viewShowing,
		withSetting,
		type CodeFont,
		type CodeSpacing,
		type Layout,
		type SettingChange,
		type TestsShown
	} from '#lib/core/settings.ts';
	import { keepView } from '#lib/ui/viewer/page-view.ts';
	import { showCodeFont, showCodeSpacing } from '#lib/ui/code-font.ts';
	import type { SinceStart } from '#lib/core/since/since-files.ts';
	import {
		describeSince,
		describeSinceStart,
		sameSinceStart,
		sinceStartText
	} from '#lib/core/since/since-view.ts';
	import SinceHead from '#lib/ui/viewer/SinceHead.svelte';
	import { reviewUpdatedSince } from '#lib/core/since/since-choices.ts';
	import { describeUpdateAfterSince } from '#lib/core/update/update-summary.ts';
	import SinceApart from '#lib/ui/viewer/SinceApart.svelte';
	import { parseSourceSpec } from '#lib/core/sources/source-spec.ts';
	import type { PullRequestRef } from '#lib/core/github/pull-request.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	type Check =
		| { readonly kind: 'checking' }
		| ChangeCheckResponse
		| { readonly kind: 'failed'; readonly message: string };
	let check: Check = $state({ kind: 'checking' });
	let problem = $state('');
	let busy = $state(false);

	/** Wide enough for two sides of code next to each other, with the outline beside them. */
	const WIDE_ENOUGH = '(min-width: 50rem)';

	/** Once a minute while the page is in view, besides whenever the person comes back to it. */
	const LOOK_AGAIN_EVERY = 60_000;
	const REFRESH_REVIEW_EVERY = 5_000;
	const UPDATED_HEADING = 'updated-heading';

	const checks = new ChangeChecks();
	/** Why a check the page waits on ended without an answer. */
	const NO_ANSWER =
		'diff delver did not answer within a minute. This page asks again every minute while it is open, and whenever you come back to it.';

	function shown(): Shown {
		return { id: data.id, version: data.loaded.ok ? data.loaded.value.summary.version : undefined };
	}

	/**
	 * Asks whether this diff has a newer version than the page shows, and if not,
	 * whether its files have changed. Looking again in the background keeps what
	 * is shown when the answer cannot be had, rather than flickering, and is not
	 * done while a check is under way. An answer for a diff or version the page
	 * no longer shows is dropped (`change-checks.ts`).
	 */
	async function checkForChanges(quietly = false): Promise<void> {
		// As of a finished review the page shows the past: nothing is checked, GitHub included.
		if (data.requestedReview !== null) return;
		const asked = shown();
		// One the page waits on says so when no answer comes; one in the background keeps what is shown.
		const ticket = checks.start(
			asked,
			quietly,
			quietly
				? undefined
				: () => {
						if (asked.id === shown().id && asked.version === shown().version) {
							check = { kind: 'failed', message: NO_ANSWER };
						}
					}
		);
		if (ticket === undefined) return;
		const checked = await pageClient().checkForChanges(ticket.shown.id, ticket.shown.version);
		if (!checks.finish(ticket, shown())) return;
		if (checked.ok) check = checked.value;
		// In the background, a failure replaces only words that say a check failed, which may no longer be true.
		else if (!quietly || check.kind === 'failed')
			check = { kind: 'failed', message: describeApiError(checked.error) };
	}

	// Again for each diff and version this page shows: opening another one reuses the page.
	$effect(() => {
		void shown();
		check = { kind: 'checking' };
		void checkForChanges();
	});

	// Changes to the source are offered to the reader. Agent writing, sorting
	// and ticks from another page appear on the version the reader already sees.
	$effect(() => {
		const refresh = (): void => {
			if (document.visibilityState === 'visible' && !busy) void refreshReview();
		};
		const again = (): void => {
			if (document.visibilityState !== 'visible' || busy) return;
			void checkForChanges(true);
			refresh();
		};
		window.addEventListener('focus', again);
		document.addEventListener('visibilitychange', again);
		const checkTimer = setInterval(again, LOOK_AGAIN_EVERY);
		const reviewTimer = setInterval(refresh, REFRESH_REVIEW_EVERY);
		return () => {
			window.removeEventListener('focus', again);
			document.removeEventListener('visibilitychange', again);
			clearInterval(checkTimer);
			clearInterval(reviewTimer);
		};
	});

	/**
	 * Does what a notice's button asks. The buttons stay usable while it runs, so
	 * focus stays on them, and a press meanwhile does nothing. When the button has
	 * gone with its notice, focus goes to the notice that took its place, or to
	 * the Delve's title, never to nowhere.
	 */
	async function act(action: () => Promise<{ ok: boolean; message?: string }>): Promise<void> {
		if (busy) return;
		busy = true;
		problem = '';
		const done = await action();
		busy = false;
		if (!done.ok) problem = done.message ?? '';
		await tick();
		if (document.activeElement !== null && document.activeElement !== document.body) return;
		(document.getElementById(NOTICE_WORDS) ?? document.getElementById(DELVE_TITLE))?.focus();
	}

	/** Shows the version the page now has and moves focus to what the update did. */
	async function showNewVersion(): Promise<void> {
		if (readerUrl.searchParams.has('version')) {
			await goto(resolve('/diffs/[id]', { id: data.id }), {
				replace: true,
				reset: false,
				invalidate: ['app:diff']
			});
		} else {
			await invalidate('app:diff');
		}
		await tick();
		reading.forget();
		const news = document.getElementById(UPDATED_HEADING);
		(
			news ??
			document.getElementById(EVERYTHING_REVIEWED) ??
			document.getElementById(DELVE_TITLE)
		)?.focus();
	}

	async function showNewer(): Promise<void> {
		await act(async () => {
			await showNewVersion();
			return { ok: true };
		});
	}

	async function update(): Promise<void> {
		await act(async () => {
			const updated = await pageClient().updateDiff(data.id);
			if (!updated.ok) return { ok: false, message: describeApiError(updated.error) };
			switch (updated.value.kind) {
				case 'updated':
					await showNewVersion();
					return { ok: true };
				case 'unchanged':
					check = { kind: 'unchanged' };
					return { ok: true };
				case 'nothing-left':
					check = {
						kind: 'nothing-left',
						reason: updated.value.reason,
						next: updated.value.next
					};
					return { ok: true };
			}
		});
	}

	async function setOpen(open: boolean): Promise<void> {
		await act(async () => {
			const client = pageClient();
			const changed = open ? await client.reopenDiff(data.id) : await client.closeDiff(data.id);
			if (!changed.ok) return { ok: false, message: describeApiError(changed.error) };
			await invalidate('app:diff');
			await checkForChanges();
			return { ok: true };
		});
	}

	async function openNext(next: NextSourceOffer, directory: string): Promise<void> {
		await act(async () => {
			const opened = await pageClient().open({ directory, source: next.source });
			if (!opened.ok) return { ok: false, message: describeApiError(opened.error) };
			if (opened.value.kind === 'nothing') return { ok: false, message: opened.value.reason };
			await goto(resolve('/diffs/[id]', { id: opened.value.diff.id }));
			return { ok: true };
		});
	}

	/** Whether the Delve follows a GitHub pull request, so its banners speak of it and not of files. */
	function followsPullRequest(source: string): boolean {
		const spec = parseSourceSpec(source);
		return spec.ok && spec.value.kind === 'pull-request';
	}

	/** The pull request the Delve follows, if it follows one, to post its reviews to. */
	function pullRequestOf(source: string): PullRequestRef | undefined {
		const spec = parseSourceSpec(source);
		return spec.ok && spec.value.kind === 'pull-request' ? spec.value.pullRequest : undefined;
	}

	/** What the last check for changes found, or what is under way, in words; nothing where nothing is checked. */
	function checkedWords(open: boolean, pull: boolean, version: number): string {
		if (!open) return '';
		if (busy && check.kind === 'changed') {
			return pull
				? 'Updating to the pull request as it is now on GitHub…'
				: 'Updating to your files as they are now…';
		}
		switch (check.kind) {
			case 'checking':
				return pull
					? 'Checking GitHub for new commits to the pull request…'
					: 'Checking for changes in the repository…';
			case 'unchanged':
				return `No changes ${pull ? 'to the pull request' : 'in the repository'} since ${version === 1 ? 'you opened it' : 'this version was taken'}.`;
			case 'failed':
				return `Could not check for changes: ${check.message}`;
			case 'updated':
			case 'changed':
			case 'closed':
			case 'nothing-left':
				return '';
		}
	}

	/** The version whose update the person put away, so it is said once. */
	let newsPutAway = $state<number>();
	$effect(() => {
		const { version } = shown();
		newsPutAway =
			version !== undefined && updatePutAway(data.id, version) ? Number(version) : undefined;
	});

	function putNewsAway(version: RevisionNumber): void {
		putUpdateAway(data.id, version);
		newsPutAway = Number(version);
		document.getElementById(DELVE_TITLE)?.focus({ preventScroll: true });
	}

	// ── The viewer ──────────────────────────────────────────────────────────────

	// The rest of a large diff is drawn a batch a frame once the first screen is up.
	$effect(() => {
		const shown = viewer;
		if (shown === undefined) return;
		let frame = 0;
		const more = (): void => {
			if (shown.rendered >= shown.parts.length) return;
			shown.rendered = Math.min(shown.parts.length, shown.rendered + NEXT_BATCH);
			frame = requestAnimationFrame(more);
		};
		frame = requestAnimationFrame(more);
		return () => {
			cancelAnimationFrame(frame);
		};
	});

	const EVERYTHING_REVIEWED = 'everything-reviewed';
	/** Every move the page makes on its own, eased into place (`page-mover.ts`). */
	const mover = new PageMover((from, to) => {
		fold.pageMoves(from, to);
	});
	/** Whether the bar is full or drawn in to one line (`bar-fold.svelte.ts`). */
	const fold = new BarFold(() => mover.moving);
	$effect(() => fold.watch(window));
	// Reloaded, the page would be put back where the window was, in pixels, before its parts are
	// drawn: where that lands, and what the outline marks on the way, would depend on how soon they
	// came. So a reloaded Delve's page opens at its top, and then goes back to the file and line
	// the reader was on (the `snapshot` below), as Back to it from another page does.
	$effect.pre(() => {
		window.scrollTo(0, 0);
	});
	const AGENT_OVERVIEW = 'agent-overview';
	/** Where in the diff the reader is, for the outline. */
	const reading = new ReadingLine();

	/** Read from the address once, when the page opens: by file, and only what waits. */
	const startByFile = untrack(() => shownPage.url.searchParams.get('view') === 'files');
	const startOnlyWaiting = untrack(() => shownPage.url.searchParams.get('only') === 'unreviewed');

	let byFile = $state(startByFile);
	/** Whether the by-file view has been shown yet: it is made only when first asked for. */
	let fileListMade = $state(startByFile);
	let onlyWaiting = $state(startOnlyWaiting);
	/** How the person likes diffs shown, remembered by diff delver for every diff. */
	let settings = $state(untrack(() => data.settings));
	// Code in the person's typeface and letter spacing, as read with this page or chosen since, on every page of this tab.
	$effect(() => {
		showCodeFont(settings.codeFont);
		showCodeSpacing(settings.codeSpacing);
	});
	/**
	 * The view this page shows, by how it shows tests: its own, whatever another
	 * tab shows, so a version loaded again is loaded in it.
	 */
	const view = $derived(viewShowing(settings.tests));
	/**
	 * Where the changes since a review this page shows start (DESIGN 6.5), as
	 * its address says (`?since=review-1`); undefined for the whole diff. A
	 * change of it draws the same version again, as tests put apart do.
	 */
	let compare = $state<SinceStart | undefined>(
		untrack(() => (data.loaded.ok ? startOf(data.loaded.value.comparison) : undefined))
	);
	/**
	 * Why the changes since could not be shown, said in place while the whole
	 * diff is, with what the person can do about it: turn on review access,
	 * or go to the current version.
	 */
	interface SinceProblem {
		readonly text: string;
		readonly offer: 'nothing' | 'review-access' | 'current-version';
	}
	let sinceProblem = $state<SinceProblem | undefined>(
		untrack(() => (data.sinceRefused === undefined ? undefined : problemOf(data.sinceRefused)))
	);
	/** What the page says, and offers, when the changes since were refused for this reason. */
	function problemOf(refused: { readonly message: string; readonly reason: string }): SinceProblem {
		switch (refused.reason) {
			case 'BrowserSessionRequired':
				return { text: refused.message, offer: 'review-access' };
			case 'VersionOutOfDate':
				return {
					text: 'The changes since are shown only for this Delve’s current version, and this page shows an older one.',
					offer: 'current-version'
				};
			default:
				return { text: refused.message, offer: 'nothing' };
		}
	}
	/** The query of the current version's address, showing the changes since: what a page of an older one offers. */
	function currentVersionQuery(start: SinceStart | undefined): string {
		// The page's own address, which the server has too, as it draws this card.
		const url = new URL(shownPage.url.href);
		url.searchParams.delete('version');
		if (start !== undefined) url.searchParams.set('since', sinceStartText(start));
		return url.search;
	}
	$effect(() => keepView(data.id, view, compare, shownPage.url.href));
	// Loaded again, as for a new version, without the changes since they were asked for.
	$effect(() => {
		const refused = data.sinceRefused;
		const loaded = data.loaded;
		untrack(() => {
			if (refused !== undefined) {
				compare = undefined;
				sinceProblem = problemOf(refused);
				remember();
			} else if (loaded.ok && loaded.value.comparison !== null) {
				compare = startOf(loaded.value.comparison);
			}
		});
	});
	/** The viewer made last, whose search a newer version's takes over. */
	let lastViewer: Viewer | undefined;
	let refreshed = $state.raw<{ initial: DiffPage; read: FrameRead }>();
	let staleTick = $state.raw<{
		id: DiffPage['summary']['id'];
		version: DiffPage['summary']['version'];
		message: string;
		part: PartState | undefined;
		group: GroupKeyView | undefined;
	}>();
	let reviewRefresh: Promise<void> | undefined;
	/** A regroup waits for the reviewer to finish choosing lines, or typing a comment. */
	let waitingForComment = $state.raw<{
		viewer: Viewer;
		doing: 'choosing' | 'writing';
		/** What waits: tests put apart or back, or the agent's sections. */
		tests: boolean;
	}>();
	/**
	 * A return to a place under way, which reader input or another return stops:
	 * with the part and offset a regroup is keeping, which a regroup that comes
	 * before it is done keeps in turn, since the page is not settled enough yet
	 * to measure.
	 */
	let viewportRestore:
		| {
				viewer: Viewer;
				stop: () => void;
				place?: KeptPlace;
		  }
		| undefined;
	/**
	 * Where a part is to be on the screen: `top` pixels down the window, or, kept
	 * at the top (`keepAtTop`), `top` less what stays at the top then, worked out
	 * again against what stays there as the bar draws in or opens out.
	 */
	interface KeptPlace {
		readonly part: PartState;
		readonly top: number;
		readonly atTop?: boolean;
	}
	/**
	 * What the page loaded of the Delve. Kept apart from `data`, which is made
	 * anew whenever anything in it is asked for again, such as whether this
	 * browser may write comments: the viewer is made again only for a Delve
	 * loaded again, so nothing open or typed is redrawn for less.
	 */
	const loadedDelve = $derived(data.loaded);
	/** Which build is running, for the bar. */
	const build = $derived(describeBuild(data.build, data.now, data.instance));
	const viewer = $derived.by(() => {
		if (!loadedDelve.ok) return undefined;
		const initial = loadedDelve.value;
		const again = refreshed?.initial === initial ? refreshed.read : undefined;
		const made = untrack(
			() =>
				new Viewer(
					again ?? { frame: initial, sentAt: data.sentAt },
					onlyWaiting,
					settings,
					pageClient(),
					lastViewer?.search.handOver(),
					again === undefined ? undefined : lastViewer
				)
		);
		lastViewer = made;
		return made;
	});
	/**
	 * The instructions for having an agent sort this Delve (`SortWithAgent`):
	 * whether they are open, and whether an agent's first sections arrived while
	 * this page was open. They are put away by themselves when those arrive,
	 * since the page then shows what the agent is making; the button stays while
	 * anything is not sorted, and the focus goes to it if it was in the steps.
	 */
	let agentHelpOpen = $state(false);
	let agentStarted = $state(false);
	let sortedBefore: boolean | undefined;
	// Before the page is drawn again, while what had the focus is still there to ask.
	$effect.pre(() => {
		const sorted = viewer?.sorted;
		if (sorted === undefined) return;
		const arrived = sortedBefore === false && sorted;
		sortedBefore = sorted;
		if (!arrived) return;
		const within = untrack(() => agentHelpOpen)
			? document.activeElement?.closest('#agent-help-steps') != null
			: false;
		agentStarted = true;
		agentHelpOpen = false;
		if (!within) return;
		void tick().then(() => {
			const toggle = document.querySelector('[data-agent-help] button');
			if (toggle instanceof HTMLElement) toggle.focus();
		});
	});

	// Found closed, as when it was closed in another tab, the page takes away
	// what would change it: the overall review's box, a reply's, a comment's
	// Edit. Should the keyboard have been on one, it goes to the bar's first
	// notice, "This Delve is closed" unless one that ranks above it is shown,
	// rather than falling to the page. A new viewer found closed, as by a
	// regroup, is left alone: the regroup puts the keyboard back itself.
	const closed = $derived(viewer?.summary.state.kind === 'closed');
	/** The viewer the closed check last ran for, so a new one is told from a refresh. */
	let closedCheckedOn: Viewer | undefined;
	$effect.pre(() => {
		const shown = viewer;
		const replaced = shown !== closedCheckedOn;
		closedCheckedOn = shown;
		if (!closed || replaced) return;
		const held = untrack(() => document.activeElement);
		if (held === null || held === document.body) return;
		void tick().then(() => {
			const lost = document.activeElement === null || document.activeElement === document.body;
			if (lost && !held.isConnected)
				handFocusTo(document.getElementById(NOTICE_WORDS), { preventScroll: true });
		});
	});

	async function refreshReview(force = false): Promise<void> {
		if (reviewRefresh !== undefined && !force) return;
		if (reviewRefresh !== undefined) await reviewRefresh;
		reviewRefresh ??= readReview(force).finally(() => (reviewRefresh = undefined));
		await reviewRefresh;
	}

	$effect(() => {
		if (viewer?.assignmentsChanged) void refreshReview(true);
	});

	// Tests put apart, or back: the same version is drawn again in the other view,
	// once no tick is under way, whose answer is for the view it was made in.
	$effect(() => {
		if (viewer === undefined) return;
		if (viewer.view === view && sameSinceStart(viewer.since, compare)) {
			// Nothing waits any more, also when it was asked to be shown as it is again.
			untrack(() => {
				if (waitingForComment?.tests === true) waitingForComment = undefined;
			});
			return;
		}
		if (viewer.parts.some((part) => part.busy)) return;
		void refreshReview(true);
	});

	$effect(() => {
		const shown = viewer;
		return () => {
			if (viewportRestore?.viewer === shown) viewportRestore?.stop();
		};
	});

	/** What the reviewer is doing among the lines that a regroup, drawing them again, would end. */
	function inLines(): 'choosing' | 'writing' | undefined {
		if (document.querySelector('[data-selecting-comment]:not([hidden] *)') !== null) {
			return 'choosing';
		}
		return document.activeElement?.closest('article.part [data-writing-comment]') == null
			? undefined
			: 'writing';
	}

	/** What waits for the reviewer to leave the lines, in words. */
	function waitingWords(waiting: NonNullable<typeof waitingForComment>): string {
		if (!waiting.tests) {
			return waiting.doing === 'choosing'
				? 'Finish choosing lines to see the updated sections.'
				: 'The sections were updated. They show here once you leave the comment you are writing.';
		}
		if (!sameSinceStart(waiting.viewer.since, compare)) {
			const what =
				compare === undefined
					? 'the whole diff'
					: `the changes since ${describeSinceStart(compare)}`;
			return waiting.doing === 'choosing'
				? `Finish choosing lines to see ${what}.`
				: `The page shows ${what} once you leave the comment you are writing.`;
		}
		const where = settings.tests === 'apart' ? 'apart' : 'with their section';
		return waiting.doing === 'choosing'
			? `Finish choosing lines to see tests ${where}.`
			: `Tests are shown ${where} once you leave the comment you are writing.`;
	}

	async function readReview(force: boolean): Promise<void> {
		const shown = viewer;
		if (shown === undefined || !data.loaded.ok) return;
		const initial = data.loaded.value;
		// While the reviewer is in a comment or taking lines, tests stay as they are shown.
		const switching = shown.view !== view || !sameSinceStart(shown.since, compare);
		const putOff = switching ? inLines() : undefined;
		const asked = putOff === undefined ? compare : shown.since;
		const read = await shown.readRefresh(force, putOff === undefined ? view : shown.view, asked);
		if (shown.sinceRefused !== undefined && viewer === shown) {
			sinceCannot(shown, asked);
			return;
		}
		if (read === undefined || viewer !== shown) return;
		const frame = read.frame;
		const shows = (inView: typeof view, since: SinceStart | undefined): boolean =>
			frame.view === inView && sameSinceStart(startOf(frame.comparison), since);
		// Asked to be shown as they are again, meanwhile.
		if (!shows(shown.view, shown.since) && !shows(view, compare)) return;
		if (shown.sameLayout(frame)) {
			waitingForComment =
				putOff === undefined || (shown.view === view && sameSinceStart(shown.since, compare))
					? undefined
					: { viewer: shown, doing: putOff, tests: true };
			const lookFor = document.activeElement?.closest('[data-look-for]') ?? null;
			await keepingPlace(() => {
				shown.applyFrame(read);
			});
			// What to look for, removed while it had the keyboard: what is left of the section takes it.
			if (lookFor?.isConnected === false && focusLost()) {
				const anchor = lookFor.getAttribute('data-look-for') ?? '';
				const left =
					document.getElementById(`${anchor}-summary`) ??
					document.getElementById(`${anchor}-heading`);
				left?.focus({ preventScroll: true });
			}
			return;
		}
		// A same-version regroup draws every file again. It waits while the
		// reviewer is taking lines, whose numbers would be replaced under them,
		// and while they type a comment among the lines, whose box would be too.
		// The old snapshot still accepts a comment on those lines.
		const doing = inLines();
		if (doing !== undefined) {
			waitingForComment = { viewer: shown, doing, tests: switching };
			return;
		}
		waitingForComment = undefined;

		// A move under way is where the reader is going: keep that place.
		mover.settle();
		const active = document.activeElement;
		const focused = partAtElement(shown, active);
		const heading = active?.closest('section.group')?.querySelector('h2')?.id;
		const held = shows(shown.view, shown.since) ? undefined : heldFocus(shown, active);
		const keeping =
			viewportRestore?.viewer === shown ? viewportRestore.place : placeKeptAtTop(shown);
		const atTop = keeping === undefined && window.scrollY === 0;
		const anchor = atTop || keeping !== undefined ? undefined : viewportPart(shown);
		const before = keeping?.part ?? partAtElement(shown, anchor);
		const top = keeping?.top ?? anchor?.getBoundingClientRect().top;
		// The line the reader was in, so its new part is found by what it holds: a
		// regroup can move a file's lines into another part of it, as a reading order does.
		const seen =
			anchor === undefined
				? null
				: lineInView(
						anchor,
						Math.max(
							stickyTop,
							anchor.querySelector('header')?.getBoundingClientRect().bottom ?? 0
						),
						window.innerHeight
					);
		refreshed = { initial, read };
		const next = viewer;
		let anchorAt = before === undefined ? undefined : next.nearestPart(before);
		if (before !== undefined && seen !== null) {
			const files = next.parts.filter((p) => p.part.path === before.part.path);
			if (files.length > 1) {
				const home = await linesHome(next, files, seen, () => viewer === next);
				if (viewer !== next) return;
				if (home?.priority === 3) anchorAt = home.part.index;
			}
		}
		let focusAt =
			focused === undefined || focused === before ? anchorAt : next.nearestPart(focused);
		// With tests shown another way, the part that has the same box, or draws the same line.
		if (held?.kind === 'part') {
			focusAt = next.nearestPart(held.part);
			if (held.line !== null) {
				const files = next.parts.filter((p) => p.part.path === held.part.part.path);
				const home = await linesHome(next, files, held.line, () => viewer === next);
				if (viewer !== next) return;
				focusAt = home?.part.index ?? focusAt;
			}
		}
		const destination = anchorAt === undefined ? undefined : next.parts[anchorAt];
		let waitingForHeight = false;
		if (before !== undefined && destination?.part.path === before.part.path) {
			destination.open = before.open;
			destination.showLarge = before.showLarge;
			if (top !== undefined) {
				// A large part's placeholder cannot hold a deep offset at all.
				waitingForHeight = top < 0 && before.showLarge && destination.open;
				void restorePlace(next, destination, top, keeping?.atTop === true);
			}
		}
		if (anchorAt !== undefined) next.drawUpTo(anchorAt);
		if (focusAt !== undefined) next.drawUpTo(focusAt);
		await tick();
		if (viewer !== next) return;
		const anchorNow = anchorAt === undefined ? null : document.getElementById(`part-${anchorAt}`);
		if (atTop) {
			window.scrollTo(0, 0);
		} else if (anchorNow !== null && top !== undefined && !waitingForHeight) {
			// A neighbouring file gives focus somewhere to go when the old one is
			// gone. Its contents cannot stand in for the old viewport offset.
			if (destination?.part.path === before?.part.path) {
				if (keeping?.atTop === true) {
					// As the move that kept it there, so the bar draws in when this alone goes down past it.
					const below = top - scrollPadding().top;
					mover.follow(() => keptPlaceTop(anchorNow, below));
				} else {
					window.scrollBy(0, anchorNow.getBoundingClientRect().top - top);
				}
			}
		}
		if (focusLost() && (focused !== undefined || heading !== undefined || held !== undefined)) {
			const headingNow = heading === undefined ? null : document.getElementById(heading);
			const target =
				(held === undefined
					? focused === undefined
						? headingNow
						: null
					: focusNow(shown, next, held, focusAt)) ??
				(held?.kind === 'part' && held.control === 'tick'
					? null
					: focusAt === undefined
						? null
						: document.getElementById(`part-${focusAt}-toggle`)) ??
				document.getElementById(DELVE_TITLE);
			target?.focus({ preventScroll: true });
		}
		const compared = !sameSinceStart(next.since, shown.since);
		if (next.view === shown.view && !compared) return;
		// This regroup decides where the reader is: an earlier one's check, still waiting, does not.
		onScreenChecks += 1;
		if (compared) next.announcement = describeSinceShown(next);
		else {
			next.announcement = [describeTestsShown(next), notRemembered]
				.filter((w) => w !== '')
				.join(' ');
			notRemembered = '';
		}
		// The keyboard outside the diff says nothing of where the reader is: what is on the screen does.
		if (!byFile && (held === undefined || held.kind === 'outline')) {
			void forgetUnlessOnScreen(next, anchorAt);
		}
	}

	/** Counts the regroups that decide where the reader is, so a later one ends an earlier one's check. */
	let onScreenChecks = 0;

	/**
	 * Forgets where the page has the reader, so what the reading line crosses
	 * says it, unless that is on the screen once drawn again. With nothing kept
	 * on the screen, as at the top of the page, a part is looked for once the
	 * diff has settled: while it is still being laid out, a part below the
	 * screen can look to be on it. Nothing is forgotten when the reader moves
	 * to another file or another regroup that decides it comes meanwhile; one
	 * that does not, as the agent's in the same view, is followed to its viewer
	 * while it has the reader in the same file.
	 */
	async function forgetUnlessOnScreen(shown: Viewer, kept: PartIndex | undefined): Promise<void> {
		const check = onScreenChecks;
		let current = shown;
		const here = shown.here();
		if (here?.kind === 'part' && kept === undefined) {
			const path = shown.parts[here.at]?.part.path;
			let at = here.at;
			const diff = document.querySelector('main.content') ?? document.body;
			const until = await keepInPlace({
				keeping: () => {
					if (onScreenChecks !== check || viewer === undefined) return false;
					if (viewer !== current) {
						const moved = viewer.here();
						if (moved?.kind !== 'part' || viewer.parts[moved.at]?.part.path !== path) {
							return false;
						}
						current = viewer;
						at = moved.at;
					}
					const now = current.here();
					return now?.kind === 'part' && now.at === at;
				},
				place: () => false,
				waiting: () =>
					diff.querySelector('[aria-busy="true"]') !== null ||
					current.parts.some(
						(p) => p.open && p.near && (p.lines.kind === 'waiting' || p.lines.kind === 'loading')
					),
				onResize: (resized) => {
					const observer = new ResizeObserver(resized);
					observer.observe(diff);
					return () => {
						observer.disconnect();
					};
				},
				// Nothing the reader does ends the wait, as Escape closing the menu would: their
				// own scroll is the reading line's to hear, and a move to another file stops it.
				input: new EventTarget(),
				nextFrame,
				signal: pageLeft.signal
			});
			if (until === 'stopped') return;
		}
		if (!hereOnScreen(current, kept)) reading.forget();
	}

	/**
	 * Whether what the page has the reader on, a part or a summary, is on the
	 * screen. A part is, while a part is kept on the screen (`kept`), only when
	 * it is that one: a file whose lines a regroup splits has another part there,
	 * and the rest of the page is still being laid out.
	 */
	function hereOnScreen(shown: Viewer, kept: PartIndex | undefined): boolean {
		const here = shown.here();
		if (here === undefined) return false;
		if (here.kind === 'part' && kept !== undefined) return here.at === kept;
		const id =
			here.kind === 'part'
				? `part-${String(here.at)}`
				: here.kind === 'overview'
					? AGENT_OVERVIEW
					: (shown.groups[here.group]?.anchor ?? '');
		const element = document.getElementById(id);
		return element !== null && onScreen(element);
	}

	/**
	 * Where the window's scroll puts a part kept at the top `below` pixels under
	 * what stays at the top, as far as the page goes; none once it is gone.
	 */
	function keptPlaceTop(element: HTMLElement, below: number): number | undefined {
		if (!element.isConnected) return undefined;
		const bottom = document.documentElement.scrollHeight - window.innerHeight;
		const to = window.scrollY + element.getBoundingClientRect().top - (scrollPadding().top + below);
		return Math.max(0, Math.min(to, bottom));
	}

	/** How the page shows tests, in words, said once it does. */
	function describeTestsShown(shown: Viewer): string {
		if (shown.groups.some((g) => g.key.kind === 'tests')) {
			return 'Tests are shown apart, after the sections they are in.';
		}
		if (shown.view === 'tests-separate') return 'Tests come last.';
		return shown.sorted
			? 'Tests are shown with their section.'
			: 'Tests are in path order, with the other files.';
	}

	/** What the page shows once the changes since are shown, or the whole diff again, said once it does. */
	function describeSinceShown(shown: Viewer): string {
		if (shown.since === undefined) return 'The whole diff is shown.';
		const units = shown.overall.units;
		return `The changes since ${describeSinceStart(shown.since)} are shown: ${describeChanges(units)}.`;
	}

	/**
	 * The earlier version or finished review the changes since start from when
	 * asked for: the last review, else the version before. None while the
	 * Delve has no earlier version (DESIGN 6.5).
	 */
	function defaultSince(shown: Viewer): SinceStart | undefined {
		if (shown.asOf !== undefined) return undefined;
		const before = previousRevisionNumber(shown.version);
		if (before === null) return undefined;
		if (shown.latestReview !== null) return { kind: 'review', review: shown.latestReview };
		return { kind: 'version', version: before };
	}

	/**
	 * The last finished review, when the Delve was updated since it was
	 * finished: what the line under the bar speaks of (DESIGN 6.5). Only on the
	 * Delve as it is, for a browser that may read reviews.
	 */
	const reviewBefore = $derived(
		viewer === undefined || !data.canReview || viewer.asOf !== undefined
			? undefined
			: reviewUpdatedSince(viewer.sinceChoices, viewer.latestReview)
	);

	/**
	 * What the comparison since that review says of itself, for the line under
	 * the bar, asked only while the line is to be shown, and only once the
	 * lines on the screen have come and the browser is idle, so a first load
	 * never waits for a comparison and a large Delve's comparison does not
	 * compete with its first screen; the daemon keeps the comparison, so
	 * showing it after costs nothing more. `said` is null when it could not be
	 * worked out: for good when the daemon refused it, and, with `again`, until
	 * it is asked again, when no answer came.
	 */
	let sinceSaid = $state<{
		readonly key: string;
		readonly said: ChangesSinceView | null;
		readonly again: boolean;
	}>();
	/** The key whose comparison is being asked, so showing the whole diff again or a regroup meanwhile does not ask it twice. */
	let sinceAsking: string | undefined;
	const sinceSaidKey = $derived(
		viewer === undefined || reviewBefore === undefined
			? undefined
			: `${viewer.id}:${String(viewer.version)}:${String(reviewBefore.review)}`
	);
	$effect(() => {
		const key = sinceSaidKey;
		const shown = viewer;
		const review = reviewBefore;
		if (key === undefined || shown === undefined || review === undefined) return;
		if (!sinceLineWanted(shown)) return;
		// Read on every run, so the effect runs again once the lines being fetched have come.
		if (shown.parts.some((p) => p.lines.kind === 'loading')) return;
		const had = untrack(() => sinceSaid);
		if ((had?.key === key && !had.again) || sinceAsking === key) return;
		return whenIdle(() => {
			sinceAsking = key;
			void pageClient()
				.changesSince(shown.id, shown.version, { kind: 'review', review: review.review })
				.then((said) => {
					if (sinceAsking === key) sinceAsking = undefined;
					if (sinceSaidKey !== key) return;
					if (said.ok) sinceSaid = { key, said: said.value, again: false };
					else sinceSaid = { key, said: null, again: said.error.kind !== 'refused' };
				});
		});
	});

	/** Runs `work` once the browser is idle, or a moment later at most; gives back what calls it off. */
	function whenIdle(work: () => void): () => void {
		if (typeof requestIdleCallback === 'function') {
			const handle = requestIdleCallback(work, { timeout: 2000 });
			return () => {
				cancelIdleCallback(handle);
			};
		}
		const timer = setTimeout(work, 0);
		return () => {
			clearTimeout(timer);
		};
	}

	/** Whether the line under the bar would show what happened since the last review now. */
	function sinceLineWanted(shown: Viewer): boolean {
		const overall = shown.overall;
		const allDone = overall.units > 0 && overall.reviewed === overall.units;
		return shown.since === undefined && !allDone && newsPutAway !== Number(shown.version);
	}

	/** Shows the changes since `start`, or, with none, the whole diff, keeping the reader's place. */
	function setSince(start: SinceStart | undefined): void {
		sinceProblem = undefined;
		compare = start;
		remember();
	}

	/**
	 * The changes since could not be shown: the page stays on the whole diff and
	 * says why in place. When nothing changed since the last review, the changes
	 * since the version before are shown instead, if there is one.
	 */
	function sinceCannot(shown: Viewer, asked: SinceStart | undefined): void {
		const refused = shown.sinceRefused;
		shown.sinceRefused = undefined;
		if (refused === undefined || !sameSinceStart(asked, compare)) return;
		const before = previousRevisionNumber(shown.version);
		if (refused.reason === 'NothingSince' && asked?.kind === 'review' && before !== null) {
			setSince({ kind: 'version', version: before });
			sinceProblem = {
				text: `Nothing changed since review ${String(asked.review)}, so the changes since version ${String(before)} are shown.`,
				offer: 'nothing'
			};
			return;
		}
		compare = undefined;
		// Said in place, in the card, which is a live region of its own.
		sinceProblem = problemOf(refused);
		remember();
	}

	/**
	 * Puts the part the reader was in back at its offset once it, and the open
	 * parts near the screen, have their lines: until then their loading
	 * placeholders are shorter than they will be, so an offset kept against them
	 * drifts as those above fill, and the page may be too short to scroll to it
	 * until those below do. A large part's table and its chunk placeholders are
	 * laid out for it. User input and further handovers cancel the restoration
	 * without cancelling the parts' ordinary loads.
	 */
	async function restorePlace(
		shown: Viewer,
		part: PartState,
		top: number,
		atTop = false
	): Promise<void> {
		viewportRestore?.stop();
		part.measuring = true;
		const attempt = { stopped: false };
		const stop = (): void => {
			attempt.stopped = true;
			part.measuring = false;
			stopListening();
			if (viewportRestore?.stop === stop) viewportRestore = undefined;
		};
		const stopListening = whenReaderMoves(window, stop);
		viewportRestore = { viewer: shown, stop, place: { part, top, atTop } };
		// Kept at the top, it goes as far under what stays at the top as it was, however that changes.
		const below = top - scrollPadding().top;
		/**
		 * Puts the part `offset` pixels down the window, or, kept at the top, as
		 * far under what stays at the top as it was (`below`), as the move it was.
		 */
		const putBack = (destination: HTMLElement, offset: number): void => {
			if (!atTop) {
				window.scrollBy(0, destination.getBoundingClientRect().top - offset);
				return;
			}
			// Carried on as the move that kept it there, so the bar draws in once it goes down past it.
			mover.follow(() => keptPlaceTop(destination, below));
		};
		let keptForNext = false;
		try {
			const filling = (): PartState[] =>
				shown.parts.filter(
					(p) =>
						p.open &&
						!shown.isLarge(p) &&
						(p === part || p.near) &&
						(p.lines.kind === 'waiting' || p.lines.kind === 'loading')
				);
			for (let waiting = filling(); waiting.length > 0; waiting = filling()) {
				await Promise.all(waiting.map((p) => shown.load(p.index)));
				await tick();
				if (attempt.stopped || viewer !== shown) return;
			}
			if (attempt.stopped || viewer !== shown) return;
			const destination = document.getElementById(`part-${part.index}`);
			if (destination === null || !shown.shows(part.index)) return;
			const box = destination.getBoundingClientRect();
			if (box.height === 0) return;
			if (part.open && !shown.isLarge(part) && part.lines.kind !== 'loaded') {
				// Its lines were refused, most often because the sorting moved on
				// again: the regroup that follows keeps this place, which the short
				// notice in their stead cannot show.
				putBack(destination, top);
				keptForNext = true;
				return;
			}
			// The same offset, unless the part would then be above the screen; a
			// large part, or one shorter now, keeps its end in reach.
			const exact = !part.showLarge && box.height + top > 0;
			const offset = exact ? top : Math.max(top, Math.min(0, window.innerHeight - box.height));
			putBack(destination, offset);
		} finally {
			if (!keptForNext) stop();
		}
	}

	function onScreen(element: HTMLElement): boolean {
		const box = element.getBoundingClientRect();
		return box.bottom > stickyTop && box.top < window.innerHeight;
	}

	function viewportPart(shown: Viewer | undefined): HTMLElement | undefined {
		const current = shown?.current;
		const reading =
			current === undefined ? null : document.getElementById(`part-${String(current)}`);
		if (reading !== null && onScreen(reading)) return reading;
		return [...document.querySelectorAll<HTMLElement>('article.part')].find(onScreen);
	}

	function partAtElement(shown: Viewer, element: Element | null | undefined) {
		const part = element?.closest('article.part');
		if (part === null || part === undefined) return undefined;
		const index = parsePartIndex(Number(part.id.replace(/^part-/, '')));
		return index.ok ? shown.parts[index.value] : undefined;
	}

	/** Whether the window is wide enough for two sides; a narrower one shows one column, nothing lost. */
	let wide = $state(true);
	$effect(() => {
		const query = window.matchMedia(WIDE_ENOUGH);
		wide = query.matches;
		const changed = (): void => {
			wide = query.matches;
		};
		query.addEventListener('change', changed);
		return () => {
			query.removeEventListener('change', changed);
		};
	});
	/**
	 * How changed images are compared, the same on every image of the page: the
	 * person's setting, so it lasts across Delves and restarts.
	 */
	const imageMode = $derived<CompareMode>(settings.imageCompare);
	/** Whether the way images are compared is being saved; the images say they are busy meanwhile. */
	let imageModeSaving = $state(false);
	/** The way chosen while an earlier one was being saved, sent once that is answered. */
	let imageModeToSave: CompareMode | undefined;
	/** Compares every image of the page in this way at once, and has diff delver remember it. */
	function setImageMode(mode: CompareMode): void {
		settings = withSetting(settings, { name: 'image-compare', value: mode });
		if (viewer !== undefined) viewer.announcement = `Images compared: ${compareModeName(mode)}`;
		imageModeToSave = mode;
		saveImageMode();
	}
	/**
	 * Saves the way chosen last, one save at a time, so pressing `i` several
	 * times in a row leaves the last way remembered, not whichever save the
	 * daemon happened to answer last.
	 */
	function saveImageMode(): void {
		const mode = imageModeToSave;
		if (imageModeSaving || mode === undefined) return;
		imageModeToSave = undefined;
		imageModeSaving = true;
		void pageClient()
			.changeSetting({ name: 'image-compare', value: mode })
			.then((saved) => {
				imageModeSaving = false;
				const latest = imageModeToSave === undefined && settings.imageCompare === mode;
				if (!saved.ok && latest && viewer !== undefined) {
					viewer.announcement = `Images compared: ${compareModeName(mode)}. It could not be remembered for next time: ${describeApiError(saved.error)}`;
				}
				saveImageMode();
			});
	}

	/**
	 * How changed Markdown files are drawn, the same for every one on the page
	 * (DESIGN 8.4): the person's setting, saved as the way images are compared is.
	 */
	const markdownView = $derived<MarkdownView>(settings.markdownView);
	let markdownViewSaving = $state(false);
	let markdownViewToSave: MarkdownView | undefined;
	/**
	 * Draws every Markdown file of the page this way and has diff delver
	 * remember it. The keyboard, in a Markdown file whose lines or blocks go,
	 * goes to the button of the way now chosen.
	 */
	async function setMarkdownView(view: MarkdownView): Promise<void> {
		const inPart = document.activeElement?.closest<HTMLElement>('article.part') ?? null;
		settings = withSetting(settings, { name: 'markdown-view', value: view });
		if (viewer !== undefined) {
			viewer.markdownRendered = view === 'rendered';
			viewer.announcement = `Markdown drawn: ${markdownViewName(view)}`;
		}
		markdownViewToSave = view;
		saveMarkdownView();
		await tick();
		const focused = document.activeElement;
		if (
			inPart !== null &&
			(focused === null || focused === document.body || !focused.isConnected)
		) {
			inPart
				.querySelector<HTMLElement>(`[id$="-markdown-${view}"]`)
				?.focus({ preventScroll: true });
		}
	}
	function saveMarkdownView(): void {
		const view = markdownViewToSave;
		if (markdownViewSaving || view === undefined) return;
		markdownViewToSave = undefined;
		markdownViewSaving = true;
		void pageClient()
			.changeSetting({ name: 'markdown-view', value: view })
			.then((saved) => {
				markdownViewSaving = false;
				const latest = markdownViewToSave === undefined && settings.markdownView === view;
				if (!saved.ok && latest && viewer !== undefined) {
					viewer.announcement = `Markdown drawn: ${markdownViewName(view)}. It could not be remembered for next time: ${describeApiError(saved.error)}`;
				}
				saveMarkdownView();
			});
	}

	/**
	 * From a rendered block to its source (DESIGN 8.4): every Markdown file
	 * drawn as its source, and the keyboard on the number of the block's first
	 * line, where it is commented on as any line is.
	 */
	async function showSource(at: PartIndex, side: Side, line: LineNumber): Promise<void> {
		const shown = viewer;
		const part = shown?.parts[at];
		if (shown === undefined || part === undefined) return;
		await setMarkdownView('source');
		await goToLine(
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
	}

	/**
	 * Before the page goes to lines of a file that is drawn rendered, which has
	 * no lines to go to, every Markdown file is drawn as its source, as from a
	 * block's number: a comment, a flag, a thread, a match, a bookmark or a
	 * jump from the file reader is then found at its lines (DESIGN 8.4). The
	 * caller's `stillWanted` says whether its move is still the one wanted once
	 * the file's sides are read, so a move given up meanwhile changes nothing.
	 */
	async function sourceForLines(path: EscapedPath, stillWanted: () => boolean): Promise<void> {
		const shown = viewer;
		if (shown === undefined) return;
		// Read again after the wait, in which the person or another page may have changed them.
		const mayDraw = (): boolean =>
			markdownView === 'rendered' &&
			shown.parts.some((p) => p.part.path === path && shown.mayDrawMarkdown(p));
		if (!mayDraw()) return;
		// Whether it is drawn rendered is known once its sides are read: one too large is its source.
		await shown.readMarkdown(path);
		if (viewer !== shown || !stillWanted() || !mayDraw()) return;
		await setMarkdownView('source');
	}

	/** Opens a file a rendered Markdown file links to in the file reader, as Open file does. */
	async function openLinkedFile(
		path: EscapedPath,
		side: Side,
		line: LineNumber | undefined
	): Promise<void> {
		if (viewer === undefined) return;
		fileJump = undefined;
		fileFocus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
		const query = fileQuery(path, side, viewer.version);
		if (line !== undefined) query.set('line', String(line));
		await goto(resolve(`/diffs/[id]?${query}`, { id: data.id }), {
			shallow: true,
			state: { fileOpenedFromDelve: true },
			persistState: true
		});
	}

	const layout = $derived<Layout>(wide ? settings.layout : 'unified');
	const compactGutter = new MediaQuery('(max-width: 40rem)', false);
	$effect(() => {
		if (viewer !== undefined) viewer.layout = layout;
	});

	// The outline marks where the reader is: where the page or the keyboard took them, or where they scrolled.
	$effect(() => {
		const top = readingTop;
		return untrack(() => reading.start(top));
	});
	// Runs only when where the reader is changes (here()) or the viewer is made again, as
	// for a regroup or an update. A frame read again keeps the same groups (sameLayout), so
	// their ids, read untracked, cannot change, and the page's refresh never moves the
	// outline back from where the reader has scrolled since.
	$effect(() => {
		const shown = viewer;
		const here = shown?.here();
		if (shown === undefined || here === undefined) return;
		untrack(() => {
			switch (here.kind) {
				case 'overview':
					reading.goTo({ section: OVERVIEW });
					return;
				case 'summary': {
					const section = shown.groups[here.group]?.id;
					if (section !== undefined) reading.goTo({ section });
					return;
				}
				case 'part': {
					const section = shown.groupOfPart(here.at)?.id;
					if (section !== undefined) reading.goTo({ section, part: here.at });
				}
			}
		});
	});

	/**
	 * Changes how the diff is drawn without moving the reader: the part at the
	 * top of the screen (or the one they are on, when it is on the screen) stays
	 * where it was, however much taller or shorter its lines are drawn now.
	 */
	async function keepingPlace(change: () => void): Promise<void> {
		// A move under way is where the reader is going: keep that place.
		mover.settle();
		const atTop = window.scrollY === 0;
		const anchor = atTop ? undefined : viewportPart(viewer);
		const before = anchor?.getBoundingClientRect().top;
		change();
		await tick();
		if (atTop) {
			window.scrollTo(0, 0);
			return;
		}
		if (anchor === undefined || before === undefined || !anchor.isConnected) return;
		window.scrollBy(0, anchor.getBoundingClientRect().top - before);
	}

	/** Changes a setting on the page at once, and has diff delver remember it for every diff. */
	async function changeSetting(change: SettingChange, said: string): Promise<void> {
		await keepingPlace(() => {
			settings = withSetting(settings, change);
		});
		if (viewer !== undefined) {
			viewer.colouring = settings.colours;
			viewer.hideWhiteSpace = settings.hideWhiteSpace;
			viewer.showNotes = settings.agentNotes;
			viewer.announcement = said;
		}
		const saved = await pageClient().changeSetting(change);
		if (!saved.ok && viewer !== undefined) {
			viewer.announcement = `${said} It could not be remembered for next time: ${describeApiError(saved.error)}`;
		}
	}

	function setLayout(chosen: Layout): void {
		void changeSetting(
			{ name: 'layout', value: chosen },
			chosen === 'side-by-side'
				? wide
					? 'Changes are shown side by side: before on the left, after on the right.'
					: 'Changes will be shown side by side when the window is wider; it is too narrow now.'
				: 'Changes are shown in one column.'
		);
	}

	/** Why how tests are shown will not be remembered, to say once they are shown so. */
	let notRemembered = '';

	/**
	 * Puts tests apart, or with their sections, once their parts are drawn again
	 * (`readReview`), which says so then.
	 */
	function setTests(tests: TestsShown): void {
		const shown = viewer;
		if (shown?.hasTests !== true || tests === settings.tests) return;
		const change: SettingChange = { name: 'tests', value: tests };
		settings = withSetting(settings, change);
		notRemembered = '';
		// Asked before the last change was shown: they are shown so already.
		if (shown.view === viewShowing(tests)) shown.announcement = describeTestsShown(shown);
		void pageClient()
			.changeSetting(change)
			.then((saved) => {
				if (saved.ok || settings.tests !== tests || viewer === undefined) return;
				const words = `It could not be remembered for next time: ${describeApiError(saved.error)}`;
				if (viewer.view === view) viewer.announcement = `${describeTestsShown(viewer)} ${words}`;
				else notRemembered = words;
			});
	}

	function setHideWhiteSpace(hide: boolean): void {
		void changeSetting(
			{ name: 'hide-white-space', value: hide },
			hide
				? 'Changes that only change white space are drawn as unchanged lines. They are still counted, and marking a file reviewed covers them.'
				: 'Changes that only change white space are shown.'
		);
	}

	function setShowNotes(shown: boolean): void {
		void changeSetting(
			{ name: 'agent-notes', value: shown },
			shown
				? 'Agent notes are shown at their lines.'
				: 'Agent notes are hidden. They are still counted; press a to show them again.'
		);
	}

	function setCodeFont(font: CodeFont): void {
		void changeSetting({ name: 'code-font', value: font }, describeCodeFont(font));
	}

	function setCodeSpacing(spacing: CodeSpacing): void {
		void changeSetting({ name: 'code-spacing', value: spacing }, describeCodeSpacing(spacing));
	}

	function setColours(colours: boolean): void {
		void changeSetting(
			{ name: 'colours', value: colours },
			colours ? 'Code is coloured by language.' : 'Code is shown plain.'
		);
	}
	let helpOpen = $state(false);
	let detailsOpen = $state(false);
	/** The tailnet's dialog, drawn by the layout, is one of the page's dialogs too. */
	const tailnet = tailnetWatch();
	/** Whether the section view shows any part, with the filter as it is. */
	const anyShown = $derived(viewer?.parts.some((p) => viewer.shows(p.index)) ?? false);

	/** Keeps the view and the filter in the address, so a reload or a shared link keeps them. */
	function remember(): void {
		const url = new URL(shownPage.url.href);
		if (byFile) url.searchParams.set('view', 'files');
		else url.searchParams.delete('view');
		if (onlyWaiting) url.searchParams.set('only', 'unreviewed');
		else url.searchParams.delete('only');
		if (compare !== undefined) url.searchParams.set('since', sinceStartText(compare));
		else url.searchParams.delete('since');
		history.replaceState(history.state, '', url);
	}

	async function showByFile(files: boolean): Promise<void> {
		byFile = files;
		if (files) fileListMade = true;
		remember();
		await tick();
		if (files) document.getElementById('by-file-heading')?.focus();
	}

	function setOnlyWaiting(only: boolean): void {
		onlyWaiting = only;
		if (viewer !== undefined) viewer.onlyWaiting = only;
		remember();
		if (viewer !== undefined) {
			const left = viewer.waiting.filter(Boolean).length;
			viewer.announcement = only
				? `Showing only what you have not reviewed: ${countOf(left, 'file part', 'file parts')}.`
				: 'Showing everything.';
		}
	}

	/** Moves to a part: shown, opened if asked, focused unless not, and at the top of the screen. */
	async function goToPart(
		at: PartIndex,
		open: boolean,
		{
			stillGoing,
			scroll = true,
			focus = true
		}: { stillGoing?: () => boolean; scroll?: boolean; focus?: boolean } = {}
	): Promise<void> {
		if (viewer === undefined) return;
		const state = viewer.parts[at];
		if (state === undefined) return;
		if (byFile) {
			byFile = false;
			remember();
		}
		if (!viewer.shows(at)) setOnlyWaiting(false);
		viewer.current = at;
		viewer.atSummary = undefined;
		viewer.drawUpTo(at);
		if (open) state.open = true;
		if (state.open && !viewer.isLarge(state)) void viewer.load(at);
		await tick();
		if (stillGoing?.() === false) return;
		if (focus) document.getElementById(`part-${String(at)}-toggle`)?.focus({ preventScroll: true });
		const part = document.getElementById(`part-${String(at)}`);
		if (part !== null && scroll) scrollToTop(part);
	}

	/** What the agent wrote at the head of a group, as it is said when the reader is taken there. */
	function writingWords(group: GroupInfo): string {
		if (group.lookFor === null) return `The agent’s summary of ${group.name}.`;
		return group.summary === null
			? `The agent’s words on what to look for in ${group.name}.`
			: `The agent’s summary of ${group.name}, and what to look for in it.`;
	}

	/**
	 * Takes the reader to the agent's overview, or a group's summary, as the
	 * next thing to read (DESIGN 8.1): at the top of the screen with its
	 * group's heading, focused, and said. Moving on from it, with `n` or `r`,
	 * marks it read.
	 */
	async function goToSummary(
		place: WritingPlace,
		{ said, stillGoing }: { said?: string; stillGoing?: () => boolean } = {}
	): Promise<void> {
		const shown = viewer;
		if (shown === undefined) return;
		const group = place.kind === 'summary' ? shown.groups[place.group] : undefined;
		if (place.kind === 'summary' && group === undefined) return;
		if (byFile) {
			byFile = false;
			remember();
		}
		if (group !== undefined) shown.drawUpTo(group.first);
		shown.atSummary = place;
		await tick();
		if (stillGoing?.() === false || viewer !== shown) return;
		const where =
			group === undefined
				? 'The agent’s overview of the change. Press n to go on.'
				: `${writingWords(group)} Press n to go on to its files.`;
		shown.announcement = said === undefined ? where : `${said} ${where}`;
		if (group === undefined) {
			const overview = document.getElementById(AGENT_OVERVIEW);
			overview?.focus({ preventScroll: true });
			if (overview !== null) scrollToTop(overview);
			return;
		}
		const summary = document.getElementById(`${group.anchor}-summary`);
		summary?.focus({ preventScroll: true });
		const heading = document.getElementById(`${group.anchor}-heading`);
		if (heading !== null) scrollToTop(heading);
	}

	/**
	 * Gives an element the keyboard and, unless `show` is false, moves the page
	 * to it as focusing would, only when it is not wholly on the screen, and
	 * then to the middle, but eased.
	 */
	function focusAndShow(element: HTMLElement | null, show = true): void {
		if (element === null) return;
		element.focus({ preventScroll: true });
		if (!show) return;
		mover.move(() => {
			if (!element.isConnected) return undefined;
			const box = element.getBoundingClientRect();
			const { top, bottom: below } = scrollPadding();
			const bottom = window.innerHeight - below;
			if (box.top >= top && box.bottom <= bottom) return window.scrollY;
			const middle = window.scrollY + box.top + box.height / 2 - (top + (bottom - top) / 2);
			const end = document.documentElement.scrollHeight - window.innerHeight;
			return Math.max(0, Math.min(middle, end));
		});
	}

	/** What is kept at the top of the screen while the diff settles, if anything: stopped by the next. */
	let keptAtTop:
		| { readonly viewer: Viewer; readonly element: HTMLElement; readonly stop: AbortController }
		| undefined;
	/** Fires when the page is left, ending at once what it keeps in place: a hidden tab never gets a frame. */
	const pageLeft = new AbortController();

	/**
	 * Keeps what was scrolled to the top of the screen there while the diff
	 * settles (`keep-in-place.ts`). Moved to before the page has its parts' lines
	 * and images, as soon after it opens, it goes only as far as the page then
	 * goes, and the page grows as they come: where it came to rest depended on
	 * how soon they came. Settled once no open part near the screen waits for its
	 * lines, nothing in the diff is busy and the page is as long as it gets; it
	 * also ends when the page scrolls something else to the top, a tick starts
	 * (`stopKeepingAtTop`), or the page is left.
	 */
	async function keepAtTop(element: HTMLElement, move: Move): Promise<void> {
		const shown = viewer;
		if (shown === undefined) return;
		keptAtTop?.stop.abort();
		const kept = { viewer: shown, element, stop: new AbortController() };
		keptAtTop = kept;
		const diff = element.closest('.content') ?? document.body;
		/** Where the window's scroll puts it at the top, or where it is when that is under a pixel away. */
		const there = (): number | undefined => {
			if (!element.isConnected) return undefined;
			const to = topOf(element);
			return Math.abs(to - window.scrollY) >= 1 ? to : window.scrollY;
		};
		try {
			await keepInPlace({
				keeping: () => viewer === shown && element.isConnected,
				place: () => {
					// While the move eases, its frames follow the element themselves.
					if (move.running) return true;
					const before = window.scrollY;
					// Carried on as the move it is, so the bar draws in once it goes down past it.
					mover.follow(there);
					return window.scrollY !== before;
				},
				waiting: () => {
					const fetching = shown.parts.some(
						(p) =>
							p.open &&
							p.near &&
							!shown.isLarge(p) &&
							(p.lines.kind === 'waiting' || p.lines.kind === 'loading')
					);
					const busy = diff.querySelector('[aria-busy="true"]') !== null;
					// A page too short to put it at the top may still grow while parts after it
					// are drawn or fetch their lines; once they are, it is as long as it gets.
					const last = shown.parts.at(-1);
					const growing =
						(last !== undefined && !shown.drawn(last.index)) ||
						shown.parts.some(
							(p) => p.open && (p.lines.kind === 'waiting' || p.lines.kind === 'loading')
						);
					const short = growing && unclampedTopOf(element) > window.scrollY + 1;
					return fetching || busy || short;
				},
				onResize: (resized) => {
					const observer = new ResizeObserver(resized);
					observer.observe(diff);
					return () => {
						observer.disconnect();
					};
				},
				input: window,
				nextFrame,
				signal: AbortSignal.any([kept.stop.signal, pageLeft.signal])
			});
		} finally {
			kept.stop.abort();
			if (keptAtTop === kept) keptAtTop = undefined;
		}
	}

	/**
	 * Where the part kept at the top is to be, for a regroup to keep: where it
	 * goes at the top, not where it may have slipped to meanwhile, as the parts
	 * above it fetched their lines. A group's heading or the overview kept at
	 * the top is in no part, and a regroup may change it, so the regroup
	 * measures where the reader is instead.
	 */
	function placeKeptAtTop(shown: Viewer): KeptPlace | undefined {
		const kept = keptAtTop;
		if (kept === undefined || kept.stop.signal.aborted || kept.viewer !== shown) return undefined;
		const { element } = kept;
		const article = element.closest('article.part');
		const part = partAtElement(shown, article);
		if (article === null || part === undefined || !element.isConnected) return undefined;
		const within = element.getBoundingClientRect().top - article.getBoundingClientRect().top;
		return { part, top: placeAtTop(element) - within, atTop: true };
	}

	/**
	 * Stops keeping anything at the top of the screen. A tick moves the page
	 * itself, putting a part reviewed away and opening one unticked again, and
	 * where the reader stays is then the tick's to keep (`tickTarget`). `r`
	 * moves to its part first, which keeps it at the top; kept on, whether the
	 * part opened again was scrolled back to the top would depend on whether the
	 * tick's answer came before the diff had been still for two frames.
	 */
	function stopKeepingAtTop(): void {
		keptAtTop?.stop.abort();
	}

	let bookmark = $state.raw<Bookmark>();
	let bookmarkMessage = $state('');
	let bookmarkTarget = $state.raw<{ part: PartState; line: BookmarkLine }>();
	const bookmarkReport = $derived(viewer?.id);

	$effect(() => {
		const id = bookmarkReport;
		bookmark = id === undefined ? undefined : readBookmark(id);
		bookmarkMessage = '';
	});

	/** This page, told apart from every other, in this document or one before it in the tab: by chance, since journeys fix the clock. */
	const thisPage = crypto.getRandomValues(new Uint32Array(4)).join('-');
	/** Where the page was left, to go back to once the Delve is drawn. */
	let placeToRestore = $state.raw<Bookmark>();
	/** That place while the page is going back to it, which is still where the reader is. */
	let placeReturning: Bookmark | undefined;
	// Where the reader was is kept with the tab's history entry, so a reload, and Back or
	// Forward to this page from another, go back to the same file and line: the browser's
	// own return to a scroll offset would land on parts still arriving (`$effect.pre`
	// above). A page given back its own place, as Back from the file reader does, was
	// never left: it stays where it is. A new entry, as a link makes, has no place.
	snapshot<PlaceLeft | null>({
		id: 'delve-reading-place',
		capture: () => {
			const shown = viewer;
			if (shown === undefined) return null;
			const place =
				placeReturning ??
				placeToRestore ??
				(byFile || window.scrollY < 1 ? undefined : placeOnScreen(shown));
			return place === undefined ? null : { report: shown.id, page: thisPage, place };
		},
		restore: (value) => {
			const saved = parsePlaceLeft(value);
			if (saved === undefined || saved.page === thisPage || saved.report !== data.id) return;
			placeToRestore = saved.place;
		}
	});
	$effect(() => {
		const place = placeToRestore;
		if (viewer === undefined || place === undefined) return;
		placeToRestore = undefined;
		untrack(() => void returnTo(place, 'restoring'));
	});

	/**
	 * The file and line at the top of what the reader sees: the first line of
	 * code below the bar and its file's header, or a file's start when none
	 * shows. Nothing when no file of By section is on the screen.
	 */
	function placeOnScreen(shown: Viewer): Bookmark | undefined {
		const top = stickyTop;
		const bottom = window.innerHeight - dockFoot;
		let element: HTMLElement | undefined;
		let line: BookmarkLine | null = null;
		for (const visible of document.querySelectorAll<HTMLElement>('article.part')) {
			const box = visible.getBoundingClientRect();
			if (box.bottom <= top || box.top >= bottom) continue;
			const headerBottom = visible.querySelector('header')?.getBoundingClientRect().bottom ?? top;
			const row = lineInView(visible, Math.max(top, box.top, headerBottom), bottom);
			element ??= visible;
			if (row === null) continue;
			line = row;
			element = visible;
			break;
		}
		const part = partAtElement(shown, element);
		if (part === undefined) return undefined;
		return {
			path: part.part.path,
			group: part.part.group,
			step: part.part.step,
			version: shown.version,
			line,
			open: part.open
		};
	}

	function markReadingPlace(): void {
		const shown = viewer;
		if (shown === undefined) return;
		const place = placeOnScreen(shown);
		if (place === undefined) {
			bookmarkMessage = 'Move to a file in By section to bookmark your place.';
			return;
		}
		const { line } = place;
		bookmark = place;
		saveBookmark(shown.id, place);
		const name = shownPath(place.path);
		if (line === null) {
			bookmarkMessage = `Bookmarked the start of ${name}. No code line was visible.`;
			return;
		}
		const said = `Bookmarked ${name}, line ${String(line.line)}. Shift+B returns to it.`;
		bookmarkMessage = said;
		// Said until the reader goes on: there is nothing to do about it.
		whenReaderMoves(window, () => {
			if (bookmarkMessage === said) bookmarkMessage = '';
		});
	}

	async function returnToBookmark(): Promise<void> {
		if (viewer === undefined) return;
		if (bookmark === undefined) {
			bookmarkMessage = 'Use Bookmark this spot to save your place first.';
			return;
		}
		await returnTo(bookmark, 'bookmark');
	}

	/**
	 * Goes back to a place: to the bookmark, said and with the keyboard on its
	 * line; or, `restoring`, to where the reader was when the page was left
	 * (the page's `snapshot`), quietly, the keyboard left where it is, and only as far
	 * as the page still has it: no filter is changed and nothing is said when
	 * it cannot. Either waits for the lines it needs and keeps the line at the
	 * top while the parts around it fill (`scrollToTop`), and stops at the
	 * reader's own input.
	 */
	async function returnTo(place: Bookmark, how: 'bookmark' | 'restoring'): Promise<void> {
		const shown = viewer;
		if (shown === undefined) return;
		const restoring = how === 'restoring';
		const say = (words: string): void => {
			if (!restoring) bookmarkMessage = words;
		};

		const at = shown.partOf(place.group, place.path, place.step);
		const same = at === undefined ? undefined : shown.parts[at];
		const files = shown.parts.filter((part) => part.part.path === place.path);
		const name = shownPath(place.path);
		const fallback =
			(same !== undefined && shown.shows(same.index) ? same : undefined) ??
			files.find((part) => shown.shows(part.index));
		if (fallback === undefined) {
			say(
				files.length > 0
					? `The filters hide ${name}. Show everything to return to it.`
					: `${name} is no longer in this diff. Bookmark another spot to replace it.`
			);
			return;
		}

		viewportRestore?.stop();
		let measuring: PartState | undefined;
		const stop = (): void => {
			stopListening();
			if (viewportRestore?.stop === stop) {
				if (measuring !== undefined) measuring.measuring = false;
				bookmarkTarget = undefined;
				viewportRestore = undefined;
			}
			if (placeReturning === place) placeReturning = undefined;
		};
		// Stopped by the reader before it is there, a place coming back leaves the page
		// where it has the reader, so the outline marks what is on the screen.
		const { current, atSummary } = shown;
		const stopListening = whenReaderMoves(window, () => {
			if (restoring && viewportRestore?.stop === stop) {
				shown.current = current;
				shown.atSummary = atSummary;
				if (shown.here() === undefined) reading.forget();
			}
			stop();
		});
		viewportRestore = { viewer: shown, stop };
		if (restoring) placeReturning = place;
		const stillReturning = (): boolean => viewportRestore?.stop === stop && viewer === shown;
		try {
			const line = shown.version === place.version ? place.line : null;
			let destination: BookmarkDestination | undefined;
			if (line !== null) {
				const candidates =
					same === undefined ? files : [same, ...files.filter((part) => part !== same)];
				for (const part of candidates) {
					await shown.load(part.index);
					if (!stillReturning()) return;
					const found = bookmarkDestination(part, line);
					if (
						found !== undefined &&
						(destination === undefined || found.priority > destination.priority)
					) {
						destination = found;
					}
					if (destination?.priority === 3) break;
				}
			}
			const part = destination?.part ?? fallback;
			// A bookmark goes to its line; a place coming back quietly leaves the way Markdown is drawn.
			if (!restoring && destination !== undefined) await sourceForLines(place.path, stillReturning);
			if (!stillReturning()) return;
			if (!shown.shows(part.index)) {
				say(`The filters hide the bookmarked line in ${name}. Show everything to return to it.`);
				return;
			}

			// Returning is a new destination. Closing search here leaves its former place behind.
			shown.search.close();
			beforeSearch = undefined;
			searchOpenedFrom = null;
			say('');
			if (shown.version !== place.version) {
				say(`This diff has a newer or different version. Showing the start of ${name}.`);
			} else if (line !== null && destination === undefined) {
				say(`The bookmarked line is unavailable. Showing the start of ${name}.`);
			}
			if (destination !== undefined) {
				measuring = part;
				part.showLarge = true;
				part.measuring = true;
			}
			await goToPart(part.index, destination !== undefined || place.open, {
				stillGoing: () => !restoring || stillReturning(),
				focus: !restoring
			});
			if (line === null || destination === undefined || !stillReturning()) return;

			const block = destination.block;
			if (block.kind === 'hidden')
				await shown.openBookmarkContext(part.index, destination.index, line);
			if (!stillReturning() || !shown.shows(part.index)) return;
			if (block.kind === 'elsewhere') block.shown = true;
			if (block.kind === 'hunk' && wholeHunkHidden(shown.drawnLines(block)) !== undefined) {
				block.showWhiteSpace = true;
			}
			bookmarkTarget = { part, line };
			await tick();
			await tick();
			if (!stillReturning() || !shown.shows(part.index)) return;
			const element = document.getElementById(`part-${String(part.index)}`);
			const row = element === null ? null : bookmarkedRow(element, line);
			if (row === null) {
				say(`The bookmarked line is unavailable. Showing the start of ${name}.`);
				if (element !== null) scrollToTop(element);
				return;
			}
			if (!restoring) {
				row.tabIndex = -1;
				row.focus({ preventScroll: true });
			}
			scrollToTop(row);
			if (!restoring) shown.announcement = `Returned to ${name}, line ${String(line.line)}.`;
		} finally {
			stop();
		}
	}

	/**
	 * Goes to the next part waiting, saying first what `said` says, if anything,
	 * unless `stillGoing` says otherwise once the page is drawn.
	 */
	async function nextUnread(said?: string, stillGoing?: () => boolean): Promise<void> {
		if (viewer === undefined) return;
		// Moving on from the agent's writing the page took the reader to reads it,
		// and the next thing is the next after it.
		const from = viewer.moveOnFromSummary();
		const next = viewer.nextUnreadPlace(from);
		if (next?.kind === 'overview' || next?.kind === 'summary') {
			await goToSummary(next, {
				...(said === undefined ? {} : { said }),
				...(stillGoing === undefined ? {} : { stillGoing })
			});
			return;
		}
		const at = next?.at;
		if (at === undefined) {
			const nothingLeft = 'Everything is reviewed: there is nothing left to read.';
			viewer.announcement = said === undefined ? nothingLeft : `${said} ${nothingLeft}`;
			await tick();
			if (stillGoing?.() === false) return;
			focusAndShow(document.getElementById(EVERYTHING_REVIEWED));
			return;
		}
		if (said !== undefined) viewer.announcement = said;
		await goToPart(at, true, stillGoing === undefined ? {} : { stillGoing });
	}

	/** The presses of `r`, each taken once the one before it has finished, since they were last dropped. */
	let marking: Promise<void> = Promise.resolve();
	/** How many times the presses waiting were dropped: a press made before then is not taken. */
	let marksDropped = 0;

	/**
	 * Drops every press of `r` still waiting, and stops the one under way going
	 * any further, when what they were pressed on is gone or no longer what the
	 * person expects: a tick refused, the diff drawn again in another sorting, a
	 * dialog opened over it, the person moving by their own input, or the page
	 * left. A press made after it waits for none of them, not even a tick whose
	 * answer never comes: that one may still finish, and goes no further.
	 */
	function dropMarks(): void {
		marksDropped += 1;
		marking = Promise.resolve();
	}

	$effect(() => {
		// Drawn again in another sorting, or the page left: what was pressed on is gone.
		const shown = viewer;
		return () => {
			if (shown !== undefined) dropMarks();
		};
	});

	/** Whether a key press is one of `r`'s, which is no moving away while `r` marks. */
	function marksByKey(input: Event): boolean {
		return input instanceof KeyboardEvent && shortcutOf(keyPress(input)) === 'mark-reviewed';
	}

	/**
	 * `r`: marks the part the person is on reviewed and goes on to the next part
	 * waiting, as `n` does, so pressing it again and again reviews the diff part
	 * by part. On a part already reviewed, or ignored, it only goes on. A tick
	 * refused stays where its refusal is said. Presses are taken one after
	 * another, each from where the one before it left the person. When they move
	 * by their own input meanwhile, the press under way goes no further and those
	 * still waiting are dropped, so only a press made after the move acts, where
	 * they went. A refusal, the diff drawn again, a dialog or leaving the page
	 * drops them too.
	 */
	function markReviewedByKey(): void {
		const pressedOn = viewer;
		const pressed = marksDropped;
		const going = (): boolean => pressed === marksDropped && !dialogOpen();
		const run = async (): Promise<void> => {
			if (viewer !== pressedOn) dropMarks();
			if (!going()) return;
			await markAndMoveOn(going);
		};
		// A press that fails in the page says so where the page speaks, and the
		// next press is taken as if it had not happened.
		marking = marking.then(run).catch((error: unknown) => {
			if (pressed === marksDropped) dropMarks();
			console.error(error);
			if (viewer !== undefined)
				viewer.announcement =
					'Something went wrong on this page, so the file may or may not be marked as reviewed: its tick box shows which. Press r to try again, or reload the page.';
		});
	}

	/** One press of `r`, going on only while `stillGoing` says it may. */
	async function markAndMoveOn(stillGoing: () => boolean): Promise<void> {
		const shown = viewer;
		if (shown === undefined) return;
		if (byFile) {
			shown.announcement =
				'In By file, mark a file reviewed with its tick box, or choose By section to use r.';
			return;
		}
		if (shown.atSummary !== undefined) {
			// The agent's writing has nothing to tick: r goes on from it, as n does.
			await nextUnread(undefined, stillGoing);
			return;
		}
		const at = currentPart();
		const state = at === undefined ? undefined : shown.parts[at];
		if (at === undefined || state === undefined) {
			shown.announcement = 'There is no file shown here to mark as reviewed.';
			return;
		}
		// Moving away by their own input, from now on, drops this press and those
		// waiting; pressing r again, or holding it down, is no moving away.
		const stop = whenReaderMoves(window, dropMarks, (input) => !marksByKey(input));
		try {
			await markPart(shown, at, state, stillGoing);
		} finally {
			stop();
		}
	}

	/** Marks the part `r` was pressed on, as `markAndMoveOn` says. */
	async function markPart(
		shown: Viewer,
		at: PartIndex,
		state: PartState,
		stillGoing: () => boolean
	): Promise<void> {
		// Said, so that nobody takes the move for a tick of the part moved to.
		const name = shownPath(state.part.path);
		if (state.part.group.kind === 'ignored') {
			await nextUnread(`${name} is ignored, so it needs no review.`, stillGoing);
			return;
		}
		if (done(state.part.tally)) {
			await nextUnread(`${name} is already reviewed.`, stillGoing);
			return;
		}
		const part = document.getElementById(`part-${at}`);
		const toggle = document.getElementById(`part-${at}-toggle`);
		if (
			part !== null &&
			toggle !== null &&
			onScreen(toggle) &&
			part.getBoundingClientRect().top < stuckTop
		) {
			// The sticky header is already in view while reading deep in the file.
			shown.current = at;
			toggle.focus({ preventScroll: true });
		} else {
			await goToPart(at, false, { stillGoing });
		}
		if (viewer !== shown || !stillGoing()) return;
		await tickTarget({ kind: 'part', at }, true, { moveOn: stillGoing });
	}

	/** The next or previous part shown, from where the person is, even a part the filter has just hidden. */
	async function step(forward: boolean): Promise<void> {
		if (viewer === undefined) return;
		const at = forward ? viewer.nextShown() : viewer.previousShown();
		if (at === undefined) {
			viewer.announcement = forward ? 'This is the last file.' : 'This is the first file.';
			return;
		}
		await goToPart(at, false);
	}

	/** The part the person is on, for a key: the one they moved to, or the first shown. */
	function currentPart(): PartIndex | undefined {
		if (viewer === undefined) return undefined;
		return viewer.current ?? nextShown(viewer.shown);
	}

	/** Whether nothing on the page has focus, as when what had it has gone. */
	function focusLost(): boolean {
		return document.activeElement === null || document.activeElement === document.body;
	}

	async function afterTick(
		target: TickTarget,
		outcome: Awaited<ReturnType<Viewer['tick']>>,
		readerMoved: boolean,
		moveOn: (() => boolean) | undefined
	): Promise<void> {
		if (viewer === undefined || leftPage()) return;
		if (outcome.kind !== 'marked') dropMarks();
		switch (outcome.kind) {
			case 'sorting-changed':
				staleTick = {
					id: viewer.id,
					version: viewer.version,
					message: outcome.message,
					part: target.kind === 'part' ? viewer.parts[target.at] : undefined,
					group: target.kind === 'group' ? target.group.key : undefined
				};
				await refreshReview(true);
				return;
			case 'refused':
				if (outcome.outOfDate) await checkForChanges();
				return;
			case 'marked': {
				const beforeRefresh = viewer;
				if (outcome.refresh) await refreshReview(true);
				await tick();
				if (viewer !== beforeRefresh || leftPage()) return;
				// `r` goes on to the next part waiting, unless the reader moved away
				// meanwhile, when the next press acts where they went.
				if (moveOn?.() === true) {
					// On the last part the tick's own words say everything is reviewed, so
					// they stay, and focus goes to the notice that says so.
					if (outcome.allDone) focusAndShow(document.getElementById(EVERYTHING_REVIEWED));
					// The tick's own words come first, then where it went.
					else await nextUnread(viewer.announcement || undefined, moveOn);
					return;
				}
				if (readerMoved && !focusLost()) return;
				if (outcome.allDone) {
					focusAndShow(document.getElementById(EVERYTHING_REVIEWED), !readerMoved);
					return;
				}
				// Finishing a group moves on to the next one that still waits.
				const finished = outcome.groupFinished;
				if (finished !== undefined && !readerMoved) {
					const next = viewer.groups.find(
						(g) =>
							g.first > finished.first && g.key.kind !== 'ignored' && !done(viewer.groupTally(g))
					);
					if (next !== undefined && viewer.summaryUnread(next)) {
						// Its summary is the next thing to read, before its files.
						await goToSummary(
							{ kind: 'summary', group: viewer.groups.indexOf(next) },
							{ said: viewer.announcement }
						);
						return;
					}
					if (next !== undefined) focusAndShow(document.getElementById(`${next.anchor}-heading`));
				}
				if (byFile || !focusLost()) return;
				// What had focus went from the page with "Only what I have not reviewed": on
				// to the part shown after where it was, or before it when it was the last.
				const place = target.kind === 'part' ? target.at : viewer.current;
				const shown = viewer.shown;
				const reading = readerMoved ? partAtElement(viewer, viewportPart(undefined)) : undefined;
				const next = reading?.index ?? nextShown(shown, place) ?? previousShown(shown, place);
				if (next !== undefined) await goToPart(next, false, { scroll: !readerMoved });
				else focusAndShow(document.getElementById(EVERYTHING_REVIEWED), !readerMoved);
			}
		}
	}

	const closingParts = new SvelteSet<PartState>();

	async function tickTarget(
		target: TickTarget,
		reviewed: boolean,
		{ moveOn }: { moveOn?: () => boolean } = {}
	): Promise<void> {
		const shown = viewer;
		if (shown === undefined || shown.asOf !== undefined) return;
		staleTick = undefined;
		stopKeepingAtTop();
		// A move under way to the part ticked arrives first, so what the tick
		// keeps in place is measured where the reader is going.
		mover.settle();
		const animations: { part: PartState; animation: Animation }[] = [];
		let inputAt: number | undefined;
		let scrolled = false;
		// Pressing r again while it marks is no moving away, as for `r` itself.
		const stop = whenReaderMoves(
			window,
			() => {
				inputAt = window.scrollY;
			},
			(input) => !marksByKey(input)
		);
		const recordScroll = (): void => {
			if (inputAt !== undefined && window.scrollY !== inputAt) scrolled = true;
		};
		window.addEventListener('scroll', recordScroll);
		let kept: ReturnType<typeof readerPlace> | undefined;
		const keepPlace = (): void => {
			recordScroll();
			if (!scrolled || byFile || !onlyWaiting || viewer !== shown) return;
			// Anchor surviving code before the filter removes the reviewed parts.
			kept = readerPlace((element) => {
				const state = partAtElement(shown, element);
				if (state === undefined || !shown.shows(state.index) || !onScreen(element)) return false;
				switch (target.kind) {
					case 'part':
						return state.index !== target.at;
					case 'file':
						return state.part.path !== target.path;
					case 'group':
						return (
							state.index < target.group.first ||
							state.index >= target.group.first + target.group.count
						);
				}
			});
		};
		const animatePart = (part: PartState): void => {
			if (kept === undefined) keepPlace();
			if (
				viewer !== shown ||
				inputAt !== undefined ||
				byFile ||
				!part.near ||
				closingParts.has(part)
			)
				return;
			const animation = collapseReviewedPart(part.index, onlyWaiting, stickyTop);
			if (animation === undefined) return;
			closingParts.add(part);
			animations.push({ part, animation });
		};
		try {
			const outcome = await shown.tick(target, reviewed, reviewed ? animatePart : undefined);
			if (animations.length > 0) {
				await Promise.allSettled(animations.map(({ animation }) => animation.finished));
				keepPlace();
				for (const { part } of animations) closingParts.delete(part);
				await tick();
				for (const { animation } of animations) animation.cancel();
			}
			await tick();
			if (viewer === shown) {
				if (kept !== undefined) {
					const anchor = document.getElementById(kept.anchor);
					if (anchor === null) window.scrollTo(0, kept.y);
					else window.scrollBy(0, anchor.getBoundingClientRect().top - kept.top);
				}
				await afterTick(target, outcome, inputAt !== undefined, moveOn);
			}
		} finally {
			stop();
			window.removeEventListener('scroll', recordScroll);
		}
	}

	async function tickPart(at: PartIndex, reviewed: boolean): Promise<void> {
		await tickTarget({ kind: 'part', at }, reviewed);
	}

	async function tickGroup(group: GroupInfo, reviewed: boolean): Promise<void> {
		await tickTarget({ kind: 'group', group }, reviewed);
	}

	async function tickFile(file: FileView, reviewed: boolean): Promise<void> {
		await tickTarget({ kind: 'file', path: file.path }, reviewed);
	}

	function goToSectionFile(at: PartIndex): void {
		void goToPart(at, true);
	}

	async function goTo(
		path: EscapedPath,
		group: GroupKeyView,
		step?: OrderStep | null
	): Promise<void> {
		const at = viewer?.partOf(group, path, step);
		if (at !== undefined) await goToPart(at, true);
	}

	// ── Searching the diff ──────────────────────────────────────────────────────

	const SEARCH_INPUT = 'search-input';
	let searchHeight = $state(0);
	let barHeight = $state(0);
	/** How tall the bar is full, which it keeps in the page's flow even when drawn in. */
	let barFullHeight = $state(0);
	let sectionsBarHeight = $state(0);
	let sectionsOpen = $state(false);
	/** How tall the overall review's bar is in the page: its line, and at the foot its open body too. */
	let overallHeight = $state(0);
	/** How tall its open body is. */
	let overallBodyHeight = $state(0);
	/**
	 * Where the dock is: along the window's foot, or, on a narrow window, where the
	 * outline is put away behind Sections, under the bars at the top (dd-daq.99).
	 */
	const dockBeside = new MediaQuery('(width > 60rem)', true);
	const dockAtTop = $derived(!dockBeside.current);
	/** The room the dock takes at the window's foot. */
	const dockFoot = $derived(dockAtTop ? 0 : overallHeight);
	/** How much of the window's top the bar, the Sections row and, on a narrow window, the dock's line keep. */
	const barsHeight = $derived(barHeight + sectionsBarHeight + (dockAtTop ? overallHeight : 0));
	/**
	 * Where what sticks under the bars is held, a file's head among them: under the bars and,
	 * when it is open, the search. The dock's body, open over the page on a narrow window,
	 * does not move it, so opening the dock leaves the page as it is.
	 */
	const stuckTop = $derived(barsHeight + (viewer?.search.open ? searchHeight : 0));
	/**
	 * How much of the window's top is covered, which what the page scrolls to is kept clear
	 * of: what sticks there, and over it, on a narrow window, the dock's body when it is open.
	 */
	const stickyTop = $derived(Math.max(stuckTop, barsHeight + (dockAtTop ? overallBodyHeight : 0)));
	/** Where the outline's reading line is: under the bar as it is full, so it stays put as the bar draws in and opens out. */
	const readingTop = $derived(stuckTop + barFullHeight - barHeight);
	/** What had focus when the search was opened, to go back to when it closes. */
	let searchOpenedFrom: HTMLElement | null = null;
	/** Where the reader was before the search first moved them, to put them back. */
	let beforeSearch:
		| {
				readonly anchor: string;
				readonly top: number;
				readonly y: number;
				readonly byFile: boolean;
		  }
		| undefined;
	/** Moving to a match is under way: the search says it is busy. */
	let movingToMatch = $state(false);

	// A newer version keeps the search open, with what is in the box, searched
	// again; where it moved the reader was in the older one, so is forgotten.
	$effect(() => {
		const shown = viewer;
		if (shown === undefined) return;
		untrack(() => {
			beforeSearch = undefined;
			// What had focus when it opened was drawn for the older version, and is gone.
			if (searchOpenedFrom?.isConnected !== true) searchOpenedFrom = null;
			if (shown.search.open && shown.search.text !== '') void shown.search.search();
		});
	});

	function nextFrame(): Promise<void> {
		return new Promise((resolve) => {
			requestAnimationFrame(() => {
				resolve();
			});
		});
	}

	/** Draws a group's head, showing everything when the filter hides it, which is said. */
	async function drawHead(group: GroupInfo): Promise<void> {
		viewer?.drawUpTo(group.first);
		await tick();
		if (!onlyWaiting || document.getElementById(`${group.anchor}-heading`) !== null) return;
		const said = viewer?.announcement ?? '';
		setOnlyWaiting(false);
		if (viewer !== undefined && said.startsWith('Asked.')) {
			viewer.announcement = `${said} ${viewer.announcement}`;
		}
		await tick();
	}

	/** Draws the head that stands for a section, for the reviewer's question about it to be seen. */
	async function drawSectionHead(section: SectionId): Promise<void> {
		const group = viewer?.groups.find((g) => g.section === section);
		if (group !== undefined) await drawHead(group);
	}

	/**
	 * Takes the reader to a group's heading, at the top of the screen. Focusing it
	 * alone would scroll only until it showed, at the bottom of the screen, where
	 * the parts above it, still filling in their lines, would push it off again.
	 */
	async function goToGroupHeading(anchor: string): Promise<void> {
		const group = viewer?.groups.find((g) => g.anchor === anchor);
		if (group !== undefined) await drawHead(group);
		const heading = document.getElementById(`${anchor}-heading`);
		if (heading === null) return;
		scrollToTop(heading);
		heading.focus({ preventScroll: true });
		const section = viewer?.groups.find((g) => g.anchor === anchor)?.id;
		if (section !== undefined) reading.goTo({ section });
		// Its summary is where they are, so moving on from it reads it.
		const index = viewer?.groups.findIndex((g) => g.anchor === anchor) ?? -1;
		const at = viewer?.groups[index];
		if (viewer !== undefined && at?.writing !== undefined) {
			viewer.atSummary = { kind: 'summary', group: index };
		}
	}

	/**
	 * Scrolls an element to the top of the screen, as far as the page goes, below
	 * the bar, and the search when it is open, and keeps it there while the diff
	 * settles (`keepAtTop`).
	 */
	function scrollToTop(element: HTMLElement): void {
		const move = mover.move(() => (element.isConnected ? topOf(element) : undefined));
		void keepAtTop(element, move);
	}

	/**
	 * Where the window's scroll puts an element at the top of the screen, as far
	 * as the page goes: below its margin, the bar and the search when it is open,
	 * which stay at the top of the screen and would otherwise be drawn over it,
	 * and its part's sticky header when it is inside a part.
	 */
	function topOf(element: HTMLElement): number {
		const bottom = document.documentElement.scrollHeight - window.innerHeight;
		return Math.max(0, Math.min(unclampedTopOf(element), bottom));
	}

	/** Where the window's scroll would put an element at the top of the screen, were the page long enough. */
	function unclampedTopOf(element: HTMLElement): number {
		return Math.max(0, window.scrollY + element.getBoundingClientRect().top - placeAtTop(element));
	}

	/**
	 * How far down the window an element is at the top of the screen: below its
	 * margin, the bar, the search when it is open and its part's sticky header.
	 */
	function placeAtTop(element: HTMLElement): number {
		const part = element.closest('article.part');
		const header = part === element ? null : part?.querySelector('header');
		const clearance = header?.getBoundingClientRect().height ?? 0;
		const margin = parseFloat(getComputedStyle(element).scrollMarginTop) || 0;
		return margin + scrollPadding().top + clearance;
	}

	/**
	 * The page's scroll padding, which a scroll to an element keeps clear: at
	 * the top the bar and the search when it is open, at the bottom the draft
	 * review pinned there.
	 */
	function scrollPadding(): { top: number; bottom: number } {
		const style = getComputedStyle(document.documentElement);
		return { top: stickyTop, bottom: parseFloat(style.scrollPaddingBottom) || 0 };
	}

	/** Where the reader is: the part at the top of the screen and how far down it is. */
	function readerPlace(accepts: (element: HTMLElement) => boolean = () => true): {
		readonly anchor: string;
		readonly top: number;
		readonly y: number;
	} {
		const parts = [...document.querySelectorAll<HTMLElement>('article.part')];
		const anchor = parts.find((p) => p.getBoundingClientRect().bottom > stickyTop && accepts(p));
		return {
			anchor: anchor?.id ?? '',
			top: anchor?.getBoundingClientRect().top ?? 0,
			y: window.scrollY
		};
	}

	async function openSearch(): Promise<void> {
		if (viewer === undefined) return;
		const active = document.activeElement;
		// Where focus goes back to when the search closes: what had it when the search
		// opened, or, when that went with an older version, what has it now.
		if (!viewer.search.open || (searchOpenedFrom === null && active?.id !== SEARCH_INPUT)) {
			searchOpenedFrom = active instanceof HTMLElement && active !== document.body ? active : null;
			viewer.search.open = true;
		}
		// On a narrow window the dock's body opens down over the page, where the search is
		// drawn: it is put away for now, and whether it is open for the next Delve is left
		// as it was remembered.
		if (dockAtTop && settings.overallReviewOpen) {
			settings = withSetting(settings, { name: 'overall-review-open', value: false });
		}
		await tick();
		const input = document.getElementById(SEARCH_INPUT);
		if (input instanceof HTMLInputElement) {
			input.focus();
			input.select();
		}
	}

	/** Puts the reader back where they were before the search moved them, in the view they were in. */
	async function putReaderBack(): Promise<void> {
		const place = beforeSearch;
		beforeSearch = undefined;
		if (place === undefined) return;
		if (place.byFile !== byFile) {
			byFile = place.byFile;
			remember();
		}
		await tick();
		const anchor = place.anchor === '' ? null : document.getElementById(place.anchor);
		mover.move(() =>
			anchor?.isConnected === true
				? window.scrollY + anchor.getBoundingClientRect().top - place.top
				: place.y
		);
	}

	async function closeSearch(): Promise<void> {
		if (viewer === undefined) return;
		viewer.search.close();
		await putReaderBack();
		const back = searchOpenedFrom;
		searchOpenedFrom = null;
		(placeToGoBack(back) ?? document.getElementById(DELVE_TITLE))?.focus({
			preventScroll: true
		});
	}

	/** Where focus goes back to from the search: what had it, or, when that is in a dock the
	 * search put away, the dock's toggle, since a hidden control takes no focus. */
	function placeToGoBack(back: HTMLElement | null): HTMLElement | null {
		if (back?.isConnected !== true) return null;
		if (back.checkVisibility()) return back;
		const toggle = back.closest('[data-overall-review]')?.querySelector('[aria-expanded]');
		return toggle instanceof HTMLElement ? toggle : null;
	}

	async function searchTyped(text: string): Promise<void> {
		if (viewer === undefined) return;
		if (text !== '') {
			viewer.search.typed(text);
			return;
		}
		viewer.search.text = '';
		await viewer.search.search();
		await putReaderBack();
	}

	/**
	 * Scrolls the current match to the middle of the screen once it is drawn,
	 * and keeps it there while what is above it settles: parts coming near the
	 * screen are laid out and their lines come, which moves everything below.
	 * Nothing, once a newer version's viewer has replaced the one moved in.
	 */
	async function showMatch(shown: Viewer, match: CurrentMatch): Promise<void> {
		if (viewer !== shown) return;
		// The search has the part's lines already: one turn draws them, and another
		// the chunk of a long hunk that holds the match.
		await tick();
		await tick();
		if (viewer !== shown || !shown.search.open) return;
		const element =
			match.place.kind === 'path'
				? document.getElementById(`part-${String(match.at)}-name`)
				: document.querySelector<HTMLElement>(`#part-${String(match.at)} [data-current-match]`);
		if (element === null) {
			// Never silently: the search box says so, the part at least is shown, and
			// the error is seen.
			console.error(`The match moved to in part ${String(match.at)} was not drawn.`);
			shown.search.notShown(match);
			const part = document.getElementById(`part-${String(match.at)}`);
			if (part !== null) mover.move(() => (part.isConnected ? topOf(part) : undefined));
			return;
		}
		const part = element.closest('article.part');
		const header = part?.querySelector('header');
		const searchBar = document.querySelector('[role="search"]');
		/** Where the window's scroll puts the match in the middle, or nowhere new. */
		const middleOf = (): number | undefined => {
			if (!element.isConnected) return undefined;
			const box = element.getBoundingClientRect();
			const head = header?.getBoundingClientRect();
			const pathMatch = match.place.kind === 'path';
			const top = stickyTop + (pathMatch ? 0 : (head?.height ?? 0));
			const bottom = window.innerHeight - dockFoot;
			const middle = Math.max(top + box.height / 2, (top + bottom) / 2);
			// A sticky path's place in the document is the start of its article.
			const matchTop =
				pathMatch && head !== undefined && part !== null
					? part.getBoundingClientRect().top + box.top - head.top
					: box.top;
			const distance = matchTop + box.height / 2 - middle;
			return Math.abs(distance) >= 1 ? window.scrollY + distance : window.scrollY;
		};
		const move = mover.move(middleOf);
		// Centred again while what is above it settles (`keep-in-place.ts`), until
		// no part above still fetches its lines, or the reader moves on: by their
		// own input or to another part, as with j or k.
		const diff = element.closest('.content') ?? document.body;
		await keepInPlace({
			keeping: () =>
				element.isConnected &&
				movesAsked <= 1 &&
				viewer === shown &&
				shown.search.open &&
				shown.current === match.at,
			place: () => {
				// While the move eases, its frames follow the match themselves.
				if (move.running) return true;
				const before = window.scrollY;
				mover.follow(middleOf);
				return window.scrollY !== before;
			},
			waiting: () => shown.parts.some((p) => p.index < match.at && p.lines.kind === 'loading'),
			onResize: (resized) => {
				const observer = new ResizeObserver(resized);
				observer.observe(diff);
				if (header != null) observer.observe(header);
				if (searchBar !== null) observer.observe(searchBar);
				return () => {
					observer.disconnect();
				};
			},
			input: window,
			nextFrame,
			signal: pageLeft.signal
		});
	}

	/** Moves under way and asked for, one after another, so a quick Enter is never lost. */
	let searchMoves: Promise<void> = Promise.resolve();
	let movesAsked = 0;

	function stepSearch(forward: boolean): Promise<void> {
		movesAsked += 1;
		movingToMatch = true;
		searchMoves = searchMoves.then(async () => {
			try {
				await moveToMatch(forward);
			} finally {
				movesAsked -= 1;
				if (movesAsked === 0) movingToMatch = false;
			}
		});
		return searchMoves;
	}

	/** Moves to the next match, or the previous; nothing once a newer version replaces the viewer. */
	async function moveToMatch(forward: boolean): Promise<void> {
		if (viewer === undefined) return;
		const shown = viewer;
		const search = shown.search;
		// Enter pressed before the search that typing started: search now.
		const found = search.found;
		if (search.text !== '' && (found.kind !== 'found' || found.text !== search.text)) {
			await search.search();
		}
		if (viewer !== shown || search.found.kind !== 'found') return;
		if (search.totals.matches === 0) {
			shown.announcement = 'No matches.';
			return;
		}
		beforeSearch ??= { ...readerPlace(), byFile };
		const moved = await search.step(forward);
		// The part numbers of an older version are not this one's: show nothing.
		if (moved === undefined || viewer !== shown || !search.open) return;
		if (byFile) {
			byFile = false;
			remember();
		}
		// A match is in the file's source, which a file drawn rendered does not draw.
		// Moves to a match are taken one after another (`stepSearch`), so only the search closing,
		// or a newer version, gives this one up.
		const stillMoving = (): boolean => viewer === shown && search.open;
		const matched = shown.parts[moved.at];
		if (matched !== undefined) await sourceForLines(matched.part.path, stillMoving);
		if (!stillMoving()) return;
		await showMatch(shown, moved);
	}

	function setSearchOption(
		option: 'match-case' | 'changed-only' | 'skip-closed',
		on: boolean
	): void {
		if (viewer === undefined) return;
		const search = viewer.search;
		const change: SettingChange =
			option === 'match-case'
				? { name: 'search-match-case', value: on }
				: option === 'changed-only'
					? { name: 'search-changed-only', value: on }
					: { name: 'search-skip-closed', value: on };
		settings = withSetting(settings, change);
		search.matchCase = settings.searchMatchCase;
		search.changedOnly = settings.searchChangedOnly;
		search.skipClosed = settings.searchSkipClosed;
		if (search.text !== '') void search.search();
		void pageClient()
			.changeSetting(change)
			.then((saved) => {
				if (!saved.ok) {
					viewer.announcement = `The option could not be remembered for next time: ${describeApiError(saved.error)}`;
				}
			});
	}

	let fileOpener = $state(false);
	/** The panel that opens another Delve, which the layout draws. */
	const switcher = delveSwitcher();
	const daemon = daemonWatch();
	let fileFocus: HTMLElement | undefined;
	const readerUrl = $derived(shownPage.shallow?.url ?? shownPage.url);
	const readerPath = $derived(parseEscapedPath(readerUrl.searchParams.get('file') ?? ''));
	const readerSide = $derived(parseSide(readerUrl.searchParams.get('side') ?? 'new'));
	const readerVersion = $derived(
		parseRevisionNumber(Number(readerUrl.searchParams.get('version') ?? viewer?.version))
	);
	const fileReaderOpen = $derived(readerPath.ok && readerSide.ok && readerVersion.ok);
	/** The line the reader opens at, when a search of the repository chose one. */
	const readerLine = $derived.by(() => {
		const line = parseLineNumber(Number(readerUrl.searchParams.get('line') ?? ''));
		return line.ok ? line.value : undefined;
	});
	/** What that search looked for, which the reader marks in its lines. */
	const readerSearch = $derived.by(() => {
		const read = ReaderSearchSchema.safeParse({
			search: readerUrl.searchParams.get('search'),
			matchCase: readerUrl.searchParams.get('matchCase') ?? 'false'
		});
		return read.success ? read.data : undefined;
	});

	/**
	 * Whether a dialog is open over the diff: the shortcuts, the file opener or
	 * reader, the switcher, or one that asks first, such as before deleting a comment.
	 */
	function dialogOpen(): boolean {
		return (
			helpOpen ||
			detailsOpen ||
			tailnet.dialogOpen ||
			fileOpener ||
			fileReaderOpen ||
			switcher.open ||
			sectionsOpen ||
			document.querySelector('dialog[open]') !== null
		);
	}

	/** Whether the person has left this page, so an answer that comes later moves nothing. */
	let left = false;
	onDestroy(() => {
		left = true;
		pageLeft.abort();
	});
	/** Asked anew after each wait, since the page may have been left meanwhile. */
	function leftPage(): boolean {
		return left;
	}

	$effect(() => {
		if (dialogOpen()) dropMarks();
	});
	interface FileJump {
		readonly id: ReportId;
		readonly version: RevisionNumber;
		readonly path: EscapedPath;
		readonly side: Side;
		readonly line: LineNumber | undefined;
	}
	let fileJump: FileJump | undefined;
	let hadFileReader = false;

	function openFileMenu(): void {
		fileJump = undefined;
		fileFocus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
		fileOpener = true;
	}

	function focusAfterFile(): void {
		const from = fileFocus;
		fileFocus = undefined;
		(from?.isConnected === true ? from : document.getElementById(OPEN_FILE))?.focus({
			preventScroll: true
		});
	}

	async function cancelFileMenu(): Promise<void> {
		fileOpener = false;
		await tick();
		focusAfterFile();
	}

	function fileQuery(path: EscapedPath, side: Side, version: RevisionNumber): URLSearchParams {
		const query = new URL(readerUrl.href).searchParams;
		query.set('file', path);
		query.set('side', side);
		query.set('version', String(version));
		forgetSearchResult(query);
		return query;
	}

	/** Takes out of a reader's address the line a search of the repository chose, and what it looked for. */
	function forgetSearchResult(query: URLSearchParams): void {
		query.delete('line');
		query.delete('search');
		query.delete('matchCase');
	}

	/** Opens a matching line of a search of the repository in the reader, as Open file does. */
	async function openSearchResult(
		path: EscapedPath,
		side: Side,
		line: LineNumber,
		searched: ReaderSearch
	): Promise<void> {
		if (viewer === undefined) return;
		fileJump = undefined;
		fileFocus = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
		const query = fileQuery(path, side, viewer.version);
		query.set('line', String(line));
		query.set('search', searched.search);
		query.set('matchCase', String(searched.matchCase));
		await goto(resolve(`/diffs/[id]?${query}`, { id: data.id }), {
			shallow: true,
			state: { fileOpenedFromDelve: true },
			persistState: true
		});
	}

	/** Searches the diff or the whole repository, for what is in the box, and puts back what moving to matches did. */
	async function chooseSearchScope(scope: SearchScope): Promise<void> {
		if (viewer === undefined) return;
		await viewer.search.choose(scope);
		if (scope === 'repository') await putReaderBack();
	}

	async function pickFile(file: FileMatch): Promise<void> {
		if (viewer === undefined) return;
		fileOpener = false;
		const query = fileQuery(file.path, file.side, viewer.version);
		await goto(resolve(`/diffs/[id]?${query}`, { id: data.id }), {
			shallow: true,
			state: { fileOpenedFromDelve: true },
			persistState: true
		});
	}

	async function switchFile(path: EscapedPath, side: Side): Promise<void> {
		if (!readerVersion.ok) return;
		const query = fileQuery(path, side, readerVersion.value);
		await goto(resolve(`/diffs/[id]?${query}`, { id: data.id }), {
			shallow: true,
			replace: true,
			state: shownPage.state,
			persistState: true
		});
	}

	function addressWithoutFile(): URLSearchParams {
		const query = new URL(readerUrl.href).searchParams;
		query.delete('file');
		query.delete('side');
		forgetSearchResult(query);
		return query;
	}

	async function closeFile(): Promise<void> {
		if (shownPage.state.fileOpenedFromDelve === true) {
			history.back();
		} else {
			const query = addressWithoutFile();
			await goto(
				resolve(query.size === 0 ? '/diffs/[id]' : `/diffs/[id]?${query}`, { id: data.id }),
				{
					shallow: true,
					replace: true
				}
			);
		}
	}

	async function jumpFromFile(path: EscapedPath, side: Side, line?: LineNumber): Promise<void> {
		if (!readerVersion.ok || viewer === undefined || fileJump !== undefined) return;
		const version = readerVersion.value;
		fileJump = { id: viewer.id, version, path, side, line };
		if (
			version === viewer.version &&
			data.requestedVersion === null &&
			!shownPage.url.searchParams.has('file')
		) {
			await closeFile();
			return;
		}

		// Forward can restore the pinned page that opened the reader, even
		// after the preceding history entry was replaced with the latest Delve.
		// Navigate to the pinned diff so it still shows this version on reload.
		const query = addressWithoutFile();
		query.set('version', String(version));
		await goto(resolve(`/diffs/[id]?${query}`, { id: viewer.id }), { reset: false });
	}

	$effect(() => {
		const open = fileReaderOpen;
		if (open && !hadFileReader) fileJump = undefined;
		if (!open && hadFileReader) {
			const jump = fileJump;
			void tick().then(async () => {
				const address = new URL(window.location.href);
				const stillHere = (): boolean => !fileOpener && window.location.href === address.href;
				if (address.searchParams.has('file') || !stillHere()) return;
				if (jump === undefined) {
					// A shallow Back can reuse data from the reader's original page
					// even when that earlier history entry now asks for another version.
					if (data.requestedVersion !== address.searchParams.get('version')) {
						await invalidate('app:diff', true);
						if (!stillHere()) return;
					}
					focusAfterFile();
				} else if (fileJump === jump) {
					try {
						await showFileChange(jump);
					} finally {
						if (fileJump === jump) fileJump = undefined;
					}
				}
			});
		}
		hadFileReader = open;
	});

	async function showFileChange(jump: FileJump): Promise<void> {
		const shown = viewer;
		if (shown?.id !== jump.id || shown.version !== jump.version) return;
		const stillGoing = (): boolean =>
			fileJump === jump &&
			viewer === shown &&
			!fileReaderOpen &&
			!new URLSearchParams(window.location.search).has('file');
		if (!stillGoing()) return;
		const parts = shown.parts.filter(({ part }) => part.path === jump.path);
		const fallback = parts[0];
		if (fallback === undefined) {
			focusAfterFile();
			return;
		}
		if (jump.line === undefined) {
			await goToPart(fallback.index, true, { stillGoing });
			return;
		}

		const line: BookmarkLine = { side: jump.side, line: jump.line };
		await sourceForLines(jump.path, stillGoing);
		if (!stillGoing()) return;
		for (const part of parts) {
			await shown.load(part.index);
			if (!stillGoing()) return;
			const destination = bookmarkDestination(part, line);
			if (destination?.priority !== 3 || destination.block.kind !== 'hunk') continue;
			const block = destination.block;
			viewportRestore?.stop();
			part.showLarge = true;
			part.measuring = true;
			if (settings.hideWhiteSpace) block.showWhiteSpace = true;
			const target = { part, line };
			try {
				await goToPart(part.index, true, { stillGoing });
				if (!stillGoing()) return;
				bookmarkTarget = target;
				await tick();
				await tick();
				if (!stillGoing()) return;
				const element = document.getElementById(`part-${part.index}`);
				const row = element === null ? null : bookmarkedRow(element, line);
				if (row !== null) {
					row.tabIndex = -1;
					row.focus({ preventScroll: true });
					scrollToTop(row);
				}
			} finally {
				if (bookmarkTarget === target) bookmarkTarget = undefined;
				part.measuring = false;
			}
			return;
		}
		await goToPart(fallback.index, true, { stillGoing });
	}

	/** A key press as the shortcuts read it. */
	function keyPress(event: KeyboardEvent): KeyPress {
		const target = event.target instanceof HTMLElement ? event.target : null;
		return {
			key: event.key,
			ctrlKey: event.ctrlKey,
			altKey: event.altKey,
			metaKey: event.metaKey,
			target:
				target === null
					? null
					: {
							tagName: target.tagName,
							...(target instanceof HTMLInputElement ? { type: target.type } : {}),
							isContentEditable: target.isContentEditable
						}
		};
	}

	/** The keys that change the Delve, which do nothing as of a finished review. */
	const CHANGES: ReadonlySet<string> = new Set([
		'mark-reviewed',
		'comment',
		'flag',
		'ask',
		'overall-review'
	]);

	/** The shortcut whose key is held down, so its repeats are not typed into the field it opened. */
	const heldShortcut = new HeldShortcut();

	function onKey(event: KeyboardEvent): void {
		if (heldShortcut.drops({ ...keyPress(event), repeat: event.repeat })) {
			event.preventDefault();
			return;
		}
		if (viewer === undefined || dialogOpen()) return;
		const target = event.target instanceof HTMLElement ? event.target : null;
		if (isFindKey(event, target?.id === SEARCH_INPUT)) {
			event.preventDefault();
			void openSearch();
			return;
		}
		const action = shortcutOf(keyPress(event));
		if (action === undefined) return;
		event.preventDefault();
		if (event.repeat && !actsOnRepeat(action)) return;
		if (!event.repeat) heldShortcut.done(event.key);
		const at = action === 'toggle-open' || action === 'whole-file' ? currentPart() : undefined;
		const state = at === undefined ? undefined : viewer.parts[at];
		if (viewer.asOf !== undefined && CHANGES.has(action)) {
			viewer.announcement = `This is the Delve as of review ${String(viewer.asOf)}, which cannot be changed. Go back to the current version to change it.`;
			return;
		}
		switch (action) {
			case 'next-unread':
				void nextUnread();
				return;
			case 'next-part':
				void step(true);
				return;
			case 'previous-part':
				void step(false);
				return;
			case 'mark-reviewed':
				markReviewedByKey();
				return;
			case 'toggle-open':
				if (byFile || at === undefined || state === undefined) return;
				state.open = !state.open;
				void goToPart(at, false);
				return;
			case 'comment':
				void commentKey('comment');
				return;
			case 'flag':
				void commentKey('flag');
				return;
			case 'ask':
				void commentKey('ask');
				return;
			case 'next-flag':
				void nextFlag();
				return;
			case 'next-thread':
				void nextThread();
				return;
			case 'whole-file':
				if (byFile || at === undefined) return;
				void goToPart(at, true).then(() => viewer.wholeFile(at));
				return;
			case 'only-unreviewed':
				setOnlyWaiting(!onlyWaiting);
				return;
			case 'tests-apart':
				if (!viewer.hasTests) {
					viewer.announcement = 'This diff has no tests to show apart.';
					return;
				}
				setTests(settings.tests === 'apart' ? 'with-section' : 'apart');
				return;
			case 'changes-since': {
				const start = compare === undefined ? defaultSince(viewer) : undefined;
				if (compare === undefined && start === undefined) {
					// Said in place, as other refusals are, in the card, which is a live region of its own.
					sinceProblem = {
						text:
							viewer.asOf === undefined
								? 'This Delve has no earlier version to compare with yet. Once it is updated, C shows what changed since.'
								: 'The changes since are shown only on the Delve as it is now.',
						offer: 'nothing'
					};
					return;
				}
				setSince(start);
				return;
			}
			case 'white-space':
				setHideWhiteSpace(!settings.hideWhiteSpace);
				return;
			case 'agent-notes':
				if (viewer.notes.length === 0) {
					viewer.announcement = 'The agent left no notes on this version.';
					return;
				}
				{
					// A note's button with the keyboard is about to go: the toggle takes it.
					const inNote = document.activeElement?.closest('[data-agent-note]') ?? null;
					setShowNotes(!settings.agentNotes);
					if (inNote !== null) void tick().then(() => document.getElementById(VIEW_MENU)?.focus());
				}
				return;
			case 'side-by-side':
				setLayout(settings.layout === 'side-by-side' ? 'unified' : 'side-by-side');
				return;
			case 'compare-images':
				if (!viewer.hasImagesToCompare()) {
					viewer.announcement = 'There are no changed images here to compare.';
					return;
				}
				setImageMode(nextCompareMode(imageMode));
				return;
			case 'markdown-view':
				if (!viewer.canDrawMarkdown()) {
					viewer.announcement = !viewer.hasMarkdown()
						? 'There are no changed Markdown files here to draw rendered.'
						: viewer.since !== undefined
							? 'Markdown files are drawn rendered only in the whole diff.'
							: 'None of the changed Markdown files here is text that can be drawn rendered.';
					return;
				}
				void setMarkdownView(otherMarkdownView(markdownView));
				return;
			case 'bookmark':
				markReadingPlace();
				return;
			case 'return-to-bookmark':
				void returnToBookmark();
				return;
			case 'search':
				void openSearch();
				return;
			case 'open-file':
				openFileMenu();
				return;
			case 'other-delves':
				switcher.open = true;
				return;
			case 'overall-review':
				overallKey();
				return;
			case 'help':
				helpOpen = true;
				return;
		}
	}

	let dockTopSlot = $state<HTMLElement>();
	let dockFootSlot = $state<HTMLElement>();
	let dockPlace = $state<HTMLElement>();
	/** Whether the page has put the dock in its place for the window's width yet. */
	let dockPlaced = $state(false);
	/** Counts the times the dock's modal dialogs were all closed, so a move put off for one is made. */
	let dockDialogsClosed = $state(0);
	// One dock, moved between its two places as the window's width crosses the outline's,
	// so nothing typed or under way in it is lost, and the keyboard reaches it in the order
	// it is drawn: at the foot after the diff, on a narrow window after the Sections row.
	// The server draws it at the foot, not knowing the width; on a narrow window that place
	// is hidden, and the place under the Sections row keeps the dock line's room, until the
	// page has moved it (`dockPlaced`), so nothing moves when it comes.
	// Moving it takes a modal dialog in it, such as the question before deleting a comment,
	// out of the browser's top layer, so the move waits until that dialog closes or goes. Its body
	// scrolls within itself, and a move would take it back to its top, so it is kept.
	$effect(() => {
		// Runs again once the dialogs a move waits on are closed.
		if (dockDialogsClosed < 0) return;
		const place = dockPlace;
		const slot = dockAtTop ? dockTopSlot : dockFootSlot;
		if (place === undefined || slot === undefined) return;
		if (place.parentElement === slot) {
			dockPlaced = true;
			return;
		}
		if (place.querySelector('dialog:modal') !== null) {
			// Closed, or taken out of the page with what asked it.
			const watch = new MutationObserver(() => {
				if (place.querySelector('dialog:modal') === null) dockDialogsClosed += 1;
			});
			watch.observe(place, {
				subtree: true,
				childList: true,
				attributes: true,
				attributeFilter: ['open']
			});
			return () => {
				watch.disconnect();
			};
		}
		const focused = document.activeElement;
		const keep = focused instanceof HTMLElement && place.contains(focused) ? focused : undefined;
		const body = place.querySelector<HTMLElement>('[data-footer-body]');
		const scrolled = body?.scrollTop ?? 0;
		slot.append(place);
		if (body !== null) body.scrollTop = scrolled;
		keep?.focus({ preventScroll: true });
		dockPlaced = true;
	});

	// What takes the keyboard is scrolled clear of the bar, and the search, at the top, and
	// of the draft's footer at the foot, with 16 pixels of room above it; on a narrow window
	// the footer is under the bars instead, and counts with them.
	// The bars at the top are always on the screen, so what is in them is never scrolled
	// to: a scroll margin on everything in them takes back the room kept for them
	// (`--bars-height`), and a scroller of their own, such as a menu, gives it back.
	// Counted, every control in them would seem hidden behind them, and the page would
	// scroll up to show it. It is not left out on focus, as it once was: Tab scrolls to
	// what it reaches before any focus event says where it went.
	// The footer's head, along the foot and always on the screen too, has the same margin at
	// its end (`--dock-room`), so Tab from the diff to its toggle leaves the page where it is.
	// While the keyboard is in the footer, the room for its body is left out, at the foot or,
	// on a narrow window, at the top, or a browser might scroll the page to show what is in its
	// body, which scrolls within itself, as Chromium did while the footer was sticky at the
	// page's end: that is set on focus, and keys within the footer are put back by the
	// footer, kept for a browser that still might.
	function setScrollPadding(): void {
		const footer = document.querySelector('[data-overall-review]');
		const inFooter = footer !== null && footer.contains(document.activeElement);
		const root = document.documentElement.style;
		root.scrollPaddingBottom = `${String((inFooter ? 0 : dockFoot) + 16)}px`;
		root.scrollPaddingTop = `${String(inFooter && dockAtTop ? barsHeight : stickyTop)}px`;
		root.setProperty('--bars-height', `${String(stickyTop)}px`);
		root.setProperty('--dock-room', `${String(dockFoot + 16)}px`);
	}
	$effect(() => {
		// Reads the heights, so it runs again when they change.
		setScrollPadding();
		// Focus that leaves for nothing, as on a click on the page, is known only after.
		const afterFocusOut = (): void => {
			queueMicrotask(setScrollPadding);
		};
		document.addEventListener('focusin', setScrollPadding, true);
		document.addEventListener('focusout', afterFocusOut, true);
		return () => {
			document.removeEventListener('focusin', setScrollPadding, true);
			document.removeEventListener('focusout', afterFocusOut, true);
			document.documentElement.style.scrollPaddingBottom = '';
			document.documentElement.style.scrollPaddingTop = '';
			document.documentElement.style.removeProperty('--bars-height');
			document.documentElement.style.removeProperty('--dock-room');
		};
	});

	/** Opens or puts away the overall review's bar, and has diff delver remember it for every Delve. */
	function setOverallOpen(open: boolean): void {
		const change: SettingChange = { name: 'overall-review-open', value: open };
		settings = withSetting(settings, change);
		void pageClient()
			.changeSetting(change)
			.then((saved) => {
				if (!saved.ok && viewer !== undefined) {
					viewer.announcement = `Whether the overall review is open could not be remembered for next time: ${describeApiError(saved.error)}`;
				}
			});
	}

	/** Make room for the diff before moving on from an expanded dock. */
	async function nextFromDock(collapseDock: boolean): Promise<void> {
		if (collapseDock && settings.overallReviewOpen) {
			setOverallOpen(false);
			await tick();
		}
		await nextUnread();
	}

	/**
	 * `v`: to the overall review's box, opening the bar if it is put away; from
	 * the bar itself, it puts the bar away.
	 */
	function overallKey(): void {
		if (viewer === undefined) return;
		const comments = commentsFor(viewer.id);
		const bar = document.querySelector('[data-overall-review]');
		const inBar =
			bar !== null && document.activeElement !== null && bar.contains(document.activeElement);
		if (settings.overallReviewOpen && inBar) {
			setOverallOpen(false);
			void tick().then(() => bar.querySelector<HTMLElement>('[aria-expanded]')?.focus());
			return;
		}
		if (!settings.overallReviewOpen) setOverallOpen(true);
		comments.overallWriting.focusAsked += 1;
	}

	/**
	 * To Finish and copy, in the draft's footer, which is opened if it is put
	 * away: the button takes the keyboard and is scrolled into view within it.
	 * With nothing drafted yet, to the overall review's box.
	 */
	async function goToFinish(): Promise<void> {
		if (!settings.overallReviewOpen) setOverallOpen(true);
		await tick();
		const target =
			document.getElementById('finish-and-copy') ?? document.getElementById('finish-review');
		if (target === null) {
			// Nothing is drafted yet: the overall review is what there is to write, where it may be.
			if (viewer !== undefined && data.canReview)
				commentsFor(viewer.id).overallWriting.focusAsked += 1;
			else document.querySelector<HTMLElement>('[data-overall-review] [aria-expanded]')?.focus();
			return;
		}
		target.focus({ preventScroll: true });
		revealInFooter(target);
	}

	/**
	 * The control in the diff the keyboard last put the reader in. Focus coming
	 * back to it, as when a dialog or the search closes or the window comes
	 * back, is no move of the reader's, so the outline stays where they scrolled;
	 * nor is focus the page hands on as a box closes (`focusHandedOn`). Held
	 * weakly, so a control an update or a regroup took away is let go.
	 */
	let keyboardIn: WeakRef<Element> | undefined;

	/** Whether focus coming to `target` is the reader's move, and remembers it as where the keyboard is. */
	function keyboardMoved(target: Element): boolean {
		const moved = target !== keyboardIn?.deref() && !focusHandedOn();
		keyboardIn = new WeakRef(target);
		return moved;
	}

	/** Which part has focus, so keys act on the part the person is in. */
	function onFocusIn(event: FocusEvent): void {
		if (viewer === undefined || !(event.target instanceof Element)) return;
		const target = event.target;
		const part = partAtElement(viewer, target);
		if (part === undefined) {
			// In a section, but in none of its files: its tick, or how to have an agent sort it.
			const anchor = target.closest('section.group')?.id;
			const section = viewer.groups.find((g) => g.anchor === anchor)?.id;
			if (section === undefined) return;
			if (keyboardMoved(target)) reading.goTo({ section });
			return;
		}
		viewer.current = part.index;
		viewer.atSummary = undefined;
		// Told here as well as by the change of `current`, which a move within the
		// file it already names is not: the outline goes back to it from wherever
		// the reader has scrolled since.
		const section = viewer.groupOfPart(part.index)?.id;
		if (keyboardMoved(target) && section !== undefined) reading.goTo({ section, part: part.index });
		if (target.closest('.body') === null) return;
		const header = target.closest('article.part')?.querySelector('header');
		const pinned = header?.getBoundingClientRect();
		if (pinned === undefined || pinned.top > stuckTop + 1) return;
		const focused = target.getBoundingClientRect();
		if (focused.bottom > pinned.top && focused.top < pinned.bottom) {
			window.scrollBy(0, focused.top - pinned.bottom - 4);
		}
	}

	let draftsControl = $state<HTMLElement>();

	// A browser let in by a link is let write comments while the page is open
	// (`ReviewAccess.svelte`): say so, and keep focus on the page, since the
	// notice that had it has gone.
	let couldReview = untrack(() => data.canReview);
	let reviewTurnedOn = $state(false);
	$effect(() => {
		const can = data.canReview;
		if (can && !couldReview) {
			reviewTurnedOn = true;
			void tick().then(() => {
				if (!focusLost()) return;
				const toggle = document.querySelector<HTMLElement>('[data-overall-review] [aria-expanded]');
				(draftsControl ?? toggle)?.focus();
			});
		}
		couldReview = can;
	});
	/**
	 * A Delve's comments, kept by the tab and not by this page or a viewer
	 * (`kept-comments.ts`): what is being written outlives an update, a regroup,
	 * a look at another Delve, and leaving this page by one of its links.
	 */
	function commentsFor(id: ReportId): Comments {
		return untrack(() => keptComments(id, pageClient));
	}

	/**
	 * Comments that are never read: the Delve as of a finished review draws
	 * none of the draft, which is today's and not that review's.
	 */
	let noneKept: Comments | undefined;
	function noComments(id: ReportId): Comments {
		if (noneKept?.id !== id) noneKept = untrack(() => new Comments(id, pageClient()));
		return noneKept;
	}

	// The saved draft is read once this browser may read it, and again whenever
	// the person comes back to the page, since another tab may have written.
	$effect(() => {
		if (!data.canReview || !data.loaded.ok) return;
		const comments = commentsFor(data.id);
		const read = (): void => {
			if (document.visibilityState === 'visible') void comments.load();
		};
		read();
		window.addEventListener('focus', read);
		return () => {
			window.removeEventListener('focus', read);
		};
	});

	/** The thread of an earlier review last gone to with `p`, by id. */
	let lastThread: number | undefined;

	/**
	 * Goes to a thread of an earlier review: among the lines of the version
	 * shown when it is drawn there, else to where the list above the diff
	 * draws it in full, as for one whose file is not in this version's diff.
	 */
	async function goToThread(thread: EarlierThreadView): Promise<void> {
		const shown = viewer;
		if (shown === undefined) return;
		lastThread = Number(thread.id);
		const at = thread.at;
		if (at !== null && drawnAtLines(shown, thread)) {
			await goToComment({ version: shown.version, anchor: at }, { thread: Number(thread.id) });
			return;
		}
		// In the dock, which is opened for it.
		if (!settings.overallReviewOpen) setOverallOpen(true);
		await tick();
		const card = document.querySelector<HTMLElement>(`[data-listed-thread="${String(thread.id)}"]`);
		if (card === null) return;
		card.focus({ preventScroll: true });
		revealInFooter(card);
	}

	/** In the changes since a review: goes to the first thread whose code changed since (DESIGN 6.5). */
	async function firstChangedThread(): Promise<void> {
		const first = viewer?.threads.find((t) => t.status === 'changed');
		if (first !== undefined) await goToThread(first);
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

	/**
	 * Goes from the dock to lines it lists something on, such as an agent note
	 * in a Markdown file drawn rendered, and puts the keyboard on what `focus`
	 * finds there.
	 */
	async function goToListedLines(anchor: CommentPlace['anchor'], focus: string): Promise<void> {
		const shown = viewer;
		if (shown === undefined) return;
		await goToLine(
			anchor.path,
			{ side: anchor.side, line: anchor.last },
			(text) => {
				shown.announcement = text;
			},
			(element) => {
				element.querySelector<HTMLElement>(focus)?.focus({ preventScroll: true });
			}
		);
	}

	/**
	 * Goes from a rendered Markdown block's marker to what is on its lines,
	 * in the file's source, with the keyboard on it, as the review's lists go to it.
	 */
	async function goToBlockThing(thing: BlockThing): Promise<void> {
		switch (thing.kind) {
			case 'comment':
			case 'flag':
				await goToComment(thing.comment, thing.comment);
				return;
			case 'note':
				await goToListedLines(thing.note.anchor, `[data-agent-note="${String(thing.note.id)}"]`);
				return;
			case 'question':
				if (thing.request.anchor.kind !== 'lines') return;
				await goToListedLines(
					thing.request.anchor,
					`[data-agent-request="${String(thing.request.id)}"]`
				);
				return;
			case 'thread':
				await goToThread(thing.thread);
				return;
		}
	}

	/** Goes to a saved comment from the list of the draft's comments: a reply, to it in its thread. */
	async function goToListed(place: CommentPlace, what: DraftCommentView | Writing): Promise<void> {
		const reply = what instanceof Writing || what.replyTo === null ? undefined : what;
		const thread =
			reply === undefined ? undefined : viewer?.threads.find((t) => t.id === reply.replyTo);
		if (reply === undefined || thread === undefined) {
			await goToComment(place, what);
			return;
		}
		await goToThread(thread);
		document
			.querySelector<HTMLElement>(`[data-comment="${String(reply.id)}"]`)
			?.focus({ preventScroll: true });
	}

	/**
	 * Goes to the next thread of an earlier review still open among the lines,
	 * after the one last gone to, in the order they were started, back to the
	 * first after the last; says so when there is none.
	 */
	async function nextThread(): Promise<void> {
		const shown = viewer;
		if (shown === undefined) return;
		const unresolved = shown.threads.filter((t) => t.status !== 'resolved');
		// In the changes since a review, those whose code changed come first (DESIGN 6.5).
		const open =
			shown.since === undefined
				? unresolved
				: [
						...unresolved.filter((t) => t.status === 'changed'),
						...unresolved.filter((t) => t.status !== 'changed')
					];
		if (open.length === 0) {
			commentsFor(shown.id).said = 'No comment from an earlier review is open on this version.';
			return;
		}
		const after = open.findIndex((t) => Number(t.id) === lastThread);
		const next = open[after + 1] ?? open[0];
		if (next === undefined) return;
		if (after >= 0 && after + 1 >= open.length && open.length > 1) {
			commentsFor(shown.id).said = 'Back to the first comment from an earlier review.';
		}
		await goToThread(next);
	}

	/** The jump to a comment's lines under way, which a later one, or another viewer, replaces. */
	let commentJump: object | undefined;

	/**
	 * Goes to lines of the version shown that a comment is on, saved or being
	 * written: to the part of the file that owns them, opened, with the lines
	 * drawn, as a bookmark is returned to. A line among unchanged lines that
	 * are folded away gets a small window opened around it. The comment, or
	 * its box, then takes the keyboard.
	 */
	async function goToComment(
		place: CommentPlace,
		what: DraftCommentView | Writing | { readonly thread: number }
	): Promise<void> {
		const shown = viewer;
		if (shown === undefined || place.version !== shown.version) return;
		const comments = commentsFor(shown.id);
		// In the changes since, lines this version deletes are the earlier code's, read only: not drawn.
		if (shown.since !== undefined && place.anchor.side === 'old') {
			comments.said =
				'Those lines are ones this version deletes, which the changes since do not draw. Show the whole diff to go to them.';
			return;
		}
		await goToLine(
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
	}

	/**
	 * Goes to a line of the version shown: to the part of the file that owns
	 * it, opened, with the line drawn, as a bookmark is returned to. A line
	 * among unchanged lines that are folded away gets a small window opened
	 * around it. Once its row is at the top, `arrived` is given the part, to
	 * put the keyboard where it belongs; what went wrong is given to `say`.
	 */
	async function goToLine(
		path: EscapedPath,
		line: BookmarkLine,
		say: (text: string) => void,
		arrived: (element: HTMLElement) => void
	): Promise<void> {
		const shown = viewer;
		if (shown === undefined) return;
		const jump = {};
		commentJump = jump;
		const going = (): boolean => commentJump === jump && viewer === shown;
		await sourceForLines(path, going);
		if (!going()) return;
		const files = shown.parts.filter((part) => part.part.path === path);
		const name = shownPath(path);
		const destination = await linesHome(shown, files, line, going);
		if (!going()) return;
		const part = destination?.part ?? files[0];
		if (part === undefined) {
			say(`${name} is not in this version of the Delve.`);
			return;
		}
		viewportRestore?.stop();
		if (destination !== undefined) {
			part.showLarge = true;
			part.measuring = true;
		}
		const target = { part, line };
		try {
			await goToPart(part.index, true, { stillGoing: going });
			if (destination === undefined || !going()) {
				if (going()) say(`Those lines could not be shown. This is the start of ${name}.`);
				return;
			}
			const block = destination.block;
			if (block.kind === 'hidden') {
				await shown.openBookmarkContext(part.index, destination.index, line);
				if (!going()) return;
			}
			if (block.kind === 'elsewhere') block.shown = true;
			if (block.kind === 'hunk' && wholeHunkHidden(shown.drawnLines(block)) !== undefined) {
				block.showWhiteSpace = true;
			}
			bookmarkTarget = target;
			await tick();
			await tick();
			if (!going()) return;
			const element = document.getElementById(`part-${String(part.index)}`);
			const row = element === null ? null : bookmarkedRow(element, line);
			if (element === null || row === null) {
				say(`Those lines could not be shown. This is the start of ${name}.`);
				return;
			}
			scrollToTop(row);
			arrived(element);
		} finally {
			if (bookmarkTarget === target) bookmarkTarget = undefined;
			part.measuring = false;
		}
	}

	/**
	 * Where a line of the version shown is drawn: in the part of its file that
	 * owns it, else where it is drawn as context, with the parts' lines loaded.
	 */
	async function linesHome(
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
			if (
				found !== undefined &&
				(destination === undefined || found.priority > destination.priority)
			)
				destination = found;
			if (destination?.priority === 3) break;
		}
		return destination;
	}

	/** A place in reading order: the part, then the block and the row it is drawn in, in the layout shown. */
	type ReadingPlace = readonly [part: number, block: number, row: number];

	function comparePlaces(a: ReadingPlace, b: ReadingPlace): number {
		return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
	}

	/** Each hunk's lines as drawn, by the row each is drawn in side by side. */
	const SIDE_BY_SIDE_ROWS = new WeakMap<readonly unknown[], readonly number[]>();

	/**
	 * The row a line found in a block is drawn in, in the layout shown: side by
	 * side, an added line is beside the removed line it replaces, so it can be
	 * above a removed line the unified view draws before it.
	 */
	function drawnRow(shown: Viewer, found: BookmarkDestination): number {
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
		lines: readonly BookmarkLine[]
	): ReadingPlace | undefined {
		let earliest: ReadingPlace | undefined;
		for (const line of lines) {
			const found = bookmarkDestination(part, line);
			if (found === undefined) continue;
			const place: ReadingPlace = [part.index, found.index, drawnRow(shown, found)];
			if (earliest === undefined || comparePlaces(place, earliest) < 0) earliest = place;
		}
		return earliest;
	}

	/**
	 * Where the reader is, for `F`: the line whose number the keyboard is on;
	 * the line drawn above what else in the lines has it; or else the first
	 * line of the part they are on that is on the screen; or else the start of
	 * that part. A row side by side draws a line of each side: the earlier counts.
	 */
	function readingPlace(shown: Viewer): ReadingPlace | undefined {
		const at = currentPart();
		const part = at === undefined ? undefined : shown.parts[at];
		if (part === undefined) return undefined;
		const start: ReadingPlace = [part.index, -1, -1];
		const element = document.getElementById(`part-${String(part.index)}`);
		if (element === null || part.lines.kind !== 'loaded') return start;
		const active = document.activeElement;
		if (active !== null && element.contains(active)) {
			const own = active.closest('[data-reading-line]');
			const line = own === null ? null : markedLine(own);
			if (line !== null) return earliestPlace(shown, part, [line]) ?? start;
			// A comment is drawn under its last line: the row above it says which.
			let row = active.closest('tr');
			while (row !== null) {
				const lines = readingLines(row);
				if (lines.length > 0) return earliestPlace(shown, part, lines) ?? start;
				row =
					row.previousElementSibling instanceof HTMLTableRowElement
						? row.previousElementSibling
						: null;
			}
		}
		const box = element.getBoundingClientRect();
		if (box.bottom <= stickyTop || box.top >= window.innerHeight) return start;
		const header = element.querySelector('header')?.getBoundingClientRect().bottom ?? 0;
		const row = rowInView(element, Math.max(stickyTop, box.top, header), window.innerHeight);
		return row === null ? start : (earliestPlace(shown, part, readingLines(row)) ?? start);
	}

	/** The `F` press under way, which a later one, or another viewer, replaces. */
	let flagJump: object | undefined;
	/** The flag `F` last went to and could not show, so the next press goes past it. */
	let unshownFlag: { readonly id: number; readonly part: number } | undefined;

	/**
	 * `F`: to the next flag on the version shown, in reading order, after the
	 * place the reader is on: by the part that draws its lines, then where they
	 * are drawn in it. After the last, back to the first. A flag on an earlier
	 * version is in the list of comments, which says so. Only a file split
	 * between parts, and the parts it must compare within, have their lines loaded.
	 */
	async function nextFlag(): Promise<void> {
		const shown = viewer;
		if (shown === undefined) return;
		// As of a finished review, today's draft is not shown, so its flags are not walked.
		const comments = shown.asOf === undefined ? commentsFor(shown.id) : noComments(shown.id);
		if (byFile) {
			shown.announcement = 'Flags are drawn at their lines. Choose By section to see them.';
			return;
		}
		const flags = (comments.saved ?? []).filter((c) => c.kind === 'flag');
		// Only flags going to brings into view: in the changes since, not in a file not shown or on
		// lines this version deletes; in a Markdown file drawn rendered, its source is shown.
		const here = flags.filter((f) => f.version === shown.version && shown.reachesAt(f.anchor));
		if (here.length === 0) {
			shown.announcement =
				flags.length === 0
					? 'No lines are flagged yet. Press f on a line to flag it.'
					: flags.some((f) => f.version === shown.version)
						? 'Your flags are on lines the changes since do not draw. Open Draft comments to see them.'
						: 'Your flags are on lines of an earlier version. Open Draft comments to see them.';
			return;
		}
		const jump = {};
		flagJump = jump;
		const going = (): boolean => flagJump === jump && viewer === shown;
		// Where the reader is, taken before any lines are loaded.
		const from = readingPlace(shown);
		const focused = document.activeElement?.closest('[data-comment]')?.getAttribute('data-comment');
		// The flag last gone to and not shown counts as where the reader is only
		// while they have not put the keyboard on a line since.
		const onLine = document.activeElement?.closest('[data-reading-line]') != null;
		const unshown =
			unshownFlag !== undefined && unshownFlag.part === currentPart() && !onLine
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
			return inPart
				.map(({ flag }) => ({
					flag,
					// A flag whose lines are not found is at the start of its part.
					place: earliestPlace(shown, part, [
						{ side: flag.anchor.side, line: flag.anchor.last }
					]) ?? [part.index, -1, -1]
				}))
				.sort((a, b) => comparePlaces(a.place, b.place) || Number(a.flag.id) - Number(b.flag.id));
		};
		const parts = [...new Set(parted.map((p) => p.part.index))].sort((a, b) => a - b);

		let target: DraftCommentView | undefined;
		if (from !== undefined) {
			const same = await placedIn(from[0]);
			if (same === undefined) return;
			const after = (p: Placed): boolean => {
				const order = comparePlaces(p.place, from);
				if (on === undefined) return order >= 0;
				// From a flag: past it, and past the flags drawn with it that come before it.
				const at = same.find((q) => Number(q.flag.id) === on);
				if (at === undefined) return order >= 0;
				return (
					comparePlaces(p.place, at.place) > 0 ||
					(comparePlaces(p.place, at.place) === 0 && Number(p.flag.id) > on)
				);
			};
			target = same.find(after)?.flag;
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
		await goToComment(flag, flag);
		if (!going()) return;
		const shownNow = document.activeElement
			?.closest('[data-comment]')
			?.getAttribute('data-comment');
		const part = parted.find((p) => p.flag.id === flag.id)?.part.index;
		unshownFlag =
			shownNow === String(flag.id) || part === undefined
				? undefined
				: { id: Number(flag.id), part };
	}

	/**
	 * The `c`, `f` and `q` keys. On a line's number, `c` comments on that line, or on
	 * the lines taken with it, `f` flags them and `q` asks the agent about them; in the menu under them, each
	 * presses its button. Anywhere else, they go to the lines of the file the
	 * person is on, at the first one on the screen, from where the arrow keys move.
	 */
	async function commentKey(kind: 'comment' | 'flag' | 'ask'): Promise<void> {
		const shown = viewer;
		if (shown === undefined) return;
		if (byFile) {
			shown.announcement = `${kind === 'flag' ? 'Flags are raised' : kind === 'ask' ? 'Questions are asked' : 'Comments are written'} on lines. Choose By section to see them.`;
			return;
		}
		const on = document.activeElement;
		if (on instanceof HTMLButtonElement && on.matches('.pick-line')) {
			on.dispatchEvent(new CustomEvent('diffdelver:raise', { bubbles: true, detail: kind }));
			return;
		}
		const menu = on?.closest('[data-line-menu]');
		if (menu != null) {
			menu.querySelector<HTMLButtonElement>(`[data-raise="${kind}"]`)?.click();
			return;
		}
		const at = currentPart();
		const state = at === undefined ? undefined : shown.parts[at];
		if (at === undefined || state === undefined) return;
		if (shown.summary.state.kind !== 'open') {
			shown.announcement =
				'This Delve is closed, so its lines cannot be commented on or flagged. Reopen it first.';
			return;
		}
		const name = shownPath(state.part.path);
		if (!state.open || shown.isLarge(state)) {
			await goToPart(at, true);
			if (viewer !== shown) return;
		}
		await shown.settled(at);
		await tick();
		const part = document.getElementById(`part-${String(at)}`);
		if (part === null || viewer !== shown) return;
		const header = part.querySelector('header')?.getBoundingClientRect().bottom ?? 0;
		const seen = lineInView(part, Math.max(stickyTop, header), window.innerHeight);
		const line =
			(seen === null
				? null
				: part.querySelector<HTMLElement>(
						`button.pick-line[data-reading-line="${seen.side}:${String(seen.line)}"]`
					)) ?? part.querySelector<HTMLElement>('button.pick-line');
		if (line === null) {
			shown.announcement = `${name} has no lines to comment on here.`;
			return;
		}
		// Shown as a move of the page's, so the bar draws in when it goes down past it: the keys
		// that put the keyboard here may have come long before the lines did.
		focusAndShow(line);
		shown.announcement = `On ${line.getAttribute('aria-label')?.replace('Comment on, flag or ask about ', '') ?? 'a line'} of ${name}. Press ${kind === 'flag' ? 'f again to flag it' : kind === 'ask' ? 'q again to ask the agent about it' : 'c again to comment on it'}; the arrow keys move between lines, and Shift with them takes several.`;
	}
</script>

<svelte:head>
	<title>
		{data.loaded.ok
			? `${data.loaded.value.summary.title} in ${data.loaded.value.summary.repository} – diff delver`
			: 'Delve not found – diff delver'}
	</title>
</svelte:head>

{#if !data.loaded.ok || viewer === undefined}
	<AppHeader {build} />
	<main class="page">
		<DaemonReplaced {daemon} />
		<h1>This Delve cannot be shown</h1>
		<p>{data.loaded.ok ? '' : describeApiError(data.loaded.error)}</p>
		<p><a href={resolve('/')}>See all your Delves</a></p>
	</main>
{:else}
	{@const page = data.loaded.value}
	{@const summary = viewer.summary}
	{@const pull = followsPullRequest(page.source)}
	{@const pastView = page.asOf}
	{@const writable = pastView === null && summary.state.kind === 'open'}
	{@const comments = pastView === null ? commentsFor(summary.id) : noComments(summary.id)}
	{@const updated = page.update}
	{@const overall = viewer.overall}
	{@const allDone = overall.units > 0 && overall.reviewed === overall.units}
	{@const finishOffered =
		writable && (!data.canReview || comments.finishable || viewer.latestReview === null)}
	{@const next =
		overall.reviewed === overall.units
			? finishOffered
				? 'finish'
				: undefined
			: overall.reviewed === 0
				? 'start'
				: 'next'}
	{@const previousVersion = previousRevisionNumber(summary.version)}
	{@const ignoredUnits = summary.progress.ignored}
	{@const stale =
		staleTick?.id === viewer.id && staleTick.version === viewer.version ? staleTick : undefined}
	{@const staleAt = stale?.part === undefined ? undefined : viewer.nearestPart(stale.part)}
	{@const staleGroup = stale?.group === undefined ? undefined : viewer.groupWithKey(stale.group)}
	{@const checked = checkedWords(writable, pull, summary.version)}
	{@const noticesShown = delveNotices({
		problem: problem !== '',
		daemon: daemon.state,
		asOf: pastView?.review,
		newer: check.kind === 'updated' ? check.version : undefined,
		closed: summary.state.kind === 'closed',
		changed: check.kind === 'changed' ? { files: check.files, pullRequest: pull } : undefined,
		nothingLeft: check.kind === 'nothing-left',
		commentsOff: pastView === null && !data.canReview,
		checkFailed: check.kind === 'failed',
		leftOut: page.leftOut.length
	})}
	<DelveBar
		{summary}
		{build}
		onswitch={() => {
			switcher.open = true;
		}}
		onsearch={openSearch}
		onopenfile={openFileMenu}
		{fold}
		held={switcher.open}
		bind:height={barHeight}
		bind:fullHeight={barFullHeight}
	>
		{#snippet notices()}
			<DelveNotices
				notices={noticesShown}
				{page}
				{check}
				status={checked === '' ? (noticesShown[0]?.words ?? '') : checked}
				{problem}
				{busy}
				{daemon}
				pullRequest={pull}
				onshownewer={showNewer}
				onupdate={update}
				onsetopen={setOpen}
				onopennext={(next: NextSourceOffer) => openNext(next, summary.directory)}
				oncheck={() => checkForChanges()}
			/>
		{/snippet}
		{#snippet menus()}
			<ViewMenu
				{byFile}
				{onlyWaiting}
				{settings}
				{wide}
				hasNotes={viewer.notes.length > 0}
				hasTests={viewer.hasTests}
				since={compare ?? defaultSince(viewer)}
				comparing={compare !== undefined}
				choices={viewer.sinceChoices}
				now={page.now}
				onsince={() => {
					setSince(compare === undefined ? defaultSince(viewer) : undefined);
				}}
				oncompare={setSince}
				onbyfile={showByFile}
				ontests={setTests}
				ononlywaiting={setOnlyWaiting}
				onlayout={setLayout}
				onwhitespace={setHideWhiteSpace}
				oncolours={setColours}
				onnotes={setShowNotes}
				oncodefont={setCodeFont}
				oncodespacing={setCodeSpacing}
			/>
			<MoreMenu
				id={summary.id}
				{bookmark}
				history={data.canReview && (summary.version > 1 || viewer.latestReview !== null)}
				{build}
				onopenfile={openFileMenu}
				onbookmark={markReadingPlace}
				onreturn={returnToBookmark}
				ondetails={() => (detailsOpen = true)}
				onshortcuts={() => (helpOpen = true)}
			/>
		{/snippet}
	</DelveBar>
	<div class="viewer">
		<div class="top">
			{#if reviewBefore !== undefined && viewer.since === undefined && !allDone && newsPutAway !== Number(summary.version)}
				{@const review = reviewBefore.review}
				{@const said = sinceSaid?.key === sinceSaidKey ? sinceSaid?.said : undefined}
				<DelveNews
					headingId={UPDATED_HEADING}
					heading={updated === null
						? `Since your review ${String(review)}`
						: `Updated to version ${String(updated.version)} ${describeTimeAgo(updated.at, page.now)}`}
					busy={said === undefined}
					reserve
					onputaway={() => {
						putNewsAway(summary.version);
					}}
				>
					{@const news = updated === null ? '' : ` ${describeUpdateAfterSince(updated)}`}
					{#if said === undefined}
						Working out what changed since your review {review}…{news}
					{:else if said === null}
						Since your review {review} this Delve was updated.{news}
					{:else}
						{describeSince(
							{ kind: 'review', review },
							viewer.latestReview,
							said,
							viewer.threads
						)}{news}
					{/if}
					{#snippet actions()}
						<button
							type="button"
							class="small"
							onclick={() => {
								setSince({ kind: 'review', review });
							}}
						>
							Show changes since review {review}
						</button>
					{/snippet}
				</DelveNews>
			{:else if updated !== null && !allDone && pastView === null && newsPutAway !== Number(summary.version) && reviewBefore === undefined}
				<DelveNews
					headingId={UPDATED_HEADING}
					heading="Updated to version {updated.version} {describeTimeAgo(updated.at, page.now)}"
					onputaway={() => {
						putNewsAway(updated.version);
					}}
				>
					{updated.text}
				</DelveNews>
			{/if}
			{#if allDone && viewer.since !== undefined}
				{@const since = describeSinceStart(viewer.since)}
				{@const wholeLeft = summary.progress.counted - summary.progress.reviewed}
				<DelveNews
					headingId={EVERYTHING_REVIEWED}
					heading="Everything changed since {since} is reviewed"
				>
					You have marked all {describeChanges(overall.units)} since {since} as reviewed.{viewer.ignoredUnits >
					0
						? ` The ${describeChanges(viewer.ignoredUnits)} since then under Ignored need no review.`
						: ''}
					{wholeLeft > 0
						? ` The whole diff still has ${describeChanges(wholeLeft)} not reviewed.`
						: ''}
				</DelveNews>
			{:else if allDone}
				<DelveNews headingId={EVERYTHING_REVIEWED} heading="Everything is reviewed">
					You have marked all {describeChanges(overall.units)} as reviewed.{ignoredUnits > 0
						? ` The ${describeChanges(ignoredUnits)} under Ignored need no review.`
						: ''}
				</DelveNews>
			{/if}
		</div>

		<Outline
			{viewer}
			{reading}
			{byFile}
			top={barHeight}
			bottom={dockFoot}
			{next}
			bind:barHeight={sectionsBarHeight}
			bind:sectionsOpen
			onnext={() => nextUnread()}
			onfinish={goToFinish}
			onoverview={() => goToSummary({ kind: 'overview' })}
			ongroup={(group: GroupInfo) => {
				if (byFile) void showByFile(false);
				void goToGroupHeading(group.anchor);
			}}
			onfile={goToSectionFile}
		/>
		<!-- On a narrow window the page moves the dock here, under the Sections row (see `dockPlace`). -->
		<div
			class="dock-top"
			bind:this={dockTopSlot}
			style:--dock-top="{barHeight + sectionsBarHeight}px"
			style:--dock-head="{overallHeight}px"
		></div>

		<main
			class="content"
			data-frame={viewer.frame}
			style:--sticky-top="{stuckTop}px"
			style:--bar-height="{barsHeight}px"
			onfocusin={onFocusIn}
		>
			{#if stale !== undefined && (byFile || (staleAt === undefined && staleGroup === undefined))}
				<TickRefused message={stale.message} behind={false} onshownewer={showNewer} />
			{/if}
			{#if viewer.search.open}
				<SearchBar
					search={viewer.search}
					bind:height={searchHeight}
					busy={movingToMatch}
					ontext={searchTyped}
					onstep={stepSearch}
					onclose={closeSearch}
					onoption={setSearchOption}
					onscope={chooseSearchScope}
					onresult={openSearchResult}
				/>
			{/if}
			{#if reviewTurnedOn}
				<p class="visually-hidden" role="status">Comments are on in this browser now.</p>
			{/if}
			{#if sinceProblem !== undefined}
				{@const before = previousRevisionNumber(viewer.version)}
				<div class="since-problem card" role="status">
					<p>{sinceProblem.text}</p>
					{#if sinceProblem.offer === 'review-access'}
						<ReviewAccess diff={viewer.id} what="comments" plain />
					{/if}
					<div class="actions">
						{#if sinceProblem.offer === 'current-version'}
							<a
								href="{resolve('/diffs/[id]', { id: viewer.id })}{currentVersionQuery(
									compare ?? defaultSince(viewer)
								)}"
							>
								Show the current version
							</a>
						{:else if sinceProblem.offer === 'review-access' && before !== null}
							<button
								type="button"
								class="small"
								onclick={() => {
									setSince({ kind: 'version', version: before });
								}}
							>
								Show the changes since version {before}
							</button>
						{/if}
						<button
							type="button"
							class="small quiet"
							onclick={() => {
								sinceProblem = undefined;
							}}
						>
							Put away
						</button>
					</div>
				</div>
			{/if}
			{#if viewer.comparison !== null && viewer.since !== undefined}
				<SinceHead
					since={viewer.since}
					comparison={viewer.comparison}
					threads={data.canReview ? viewer.threads : []}
					latestReview={viewer.latestReview}
					choices={viewer.sinceChoices}
					now={page.now}
					onwhole={() => {
						setSince(undefined);
					}}
					onthread={() => void firstChangedThread()}
					oncompare={setSince}
				/>
			{/if}

			{#if viewer.overview !== null}
				<section
					class="agent-overview"
					id={AGENT_OVERVIEW}
					aria-label="Agent overview"
					tabindex="-1"
					hidden={byFile}
					use:reading.watch={{ section: OVERVIEW }}
				>
					<AgentMarkdown markdown={viewer.overview} kind="overview" />
				</section>
			{/if}

			<!-- Keep the by-file list mounted through regrouping of the same version. -->
			{#key page}
				{#if fileListMade}
					<div hidden={!byFile}>
						<FileList
							{viewer}
							readOnly={pastView !== null}
							ontick={tickFile}
							ongo={goTo}
							onshownewer={showNewer}
						/>
					</div>
				{/if}
			{/key}
			<!-- New versions and regrouped parts are drawn afresh. -->
			{#key viewer}
				<div hidden={byFile}>
					{#if !anyShown}
						<p class="muted">
							{onlyWaiting
								? 'You have reviewed everything: nothing is left to show with “Only what I have not reviewed”.'
								: 'There is nothing to show.'}
						</p>
					{/if}
					{#each viewer.groups as group (group.id)}
						{@const parts = viewer.parts.slice(group.first, group.first + group.count)}
						{@const shown = parts.filter(
							(p) => (viewer.shows(p.index) && viewer.drawn(p.index)) || closingParts.has(p)
						)}
						{#if shown.length > 0 || (onlyWaiting ? viewer.drawn(group.first) && viewer.summariesWaiting.has(group.id) : group.count === 0)}
							<section
								class="group"
								id={group.anchor}
								aria-labelledby="{group.anchor}-heading"
								use:reading.watch={{ section: group.id }}
							>
								<GroupHead
									{viewer}
									{group}
									{comments}
									refusal={staleGroup?.id === group.id ? stale?.message : undefined}
									readOnly={pastView !== null}
									{writable}
									canReview={data.canReview}
									started={agentStarted}
									bind:helpOpen={agentHelpOpen}
									ontick={tickGroup}
									ongroup={(to: GroupInfo) => {
										void goToGroupHeading(to.anchor);
									}}
									onshownewer={showNewer}
								/>
								{#each shown as state (state.key)}
									<Part
										{viewer}
										{state}
										{reading}
										compactGutter={compactGutter.current}
										closing={closingParts.has(state)}
										bookmarkLine={bookmarkTarget?.part === state ? bookmarkTarget.line : undefined}
										{previousVersion}
										canComment={writable}
										readOnly={pastView !== null}
										canReview={data.canReview}
										{comments}
										sortingProblem={staleAt === state.index ? stale?.message : undefined}
										ontick={tickPart}
										ongo={goTo}
										onsection={drawSectionHead}
										onshownewer={showNewer}
										{imageMode}
										{imageModeSaving}
										onimagemode={setImageMode}
										{markdownView}
										{markdownViewSaving}
										onmarkdownview={(view: MarkdownView) => {
											void setMarkdownView(view);
										}}
										onsource={(at: PartIndex, side: Side, line: LineNumber) => {
											void showSource(at, side, line);
										}}
										onthing={(thing: BlockThing) => {
											void goToBlockThing(thing);
										}}
										onopenfile={(path: EscapedPath, side: Side, line: LineNumber | undefined) => {
											void openLinkedFile(path, side, line);
										}}
										ontop={scrollToTop}
									/>
								{/each}
							</section>
						{/if}
					{/each}
					{#if viewer.comparison !== null && viewer.since !== undefined}
						<SinceApart
							{viewer}
							since={viewer.since}
							comparison={viewer.comparison}
							{imageMode}
							{imageModeSaving}
							onimagemode={setImageMode}
						/>
					{/if}
				</div>
			{/key}
		</main>
	</div>
	<!-- The dock's place along the foot, after the diff; on a narrow window it is moved under the bars. -->
	<div class="dock-foot" class:unplaced={!dockPlaced} bind:this={dockFootSlot}>
		<div class="dock-place" bind:this={dockPlace}>
			<DelveDock
				{viewer}
				{comments}
				pullRequest={pullRequestOf(page.source)}
				canReview={data.canReview}
				{writable}
				asOf={pastView?.review}
				expanded={settings.overallReviewOpen}
				{byFile}
				onexpand={setOverallOpen}
				{next}
				onnext={nextFromDock}
				onfinish={goToFinish}
				onlisted={goToListed}
				onthread={goToThread}
				onlines={goToListedLines}
				onfinished={() => void refreshReview(true)}
				{showNewer}
				bind:control={draftsControl}
				bind:height={overallHeight}
				bind:bodyHeight={overallBodyHeight}
			/>
		</div>
	</div>
	<div aria-live="polite">
		{#if waitingForComment?.viewer === viewer}
			<div class="said card" style:bottom="{dockFoot + 8}px">
				{waitingWords(waitingForComment)}
			</div>
		{:else if bookmarkMessage !== ''}
			<div class="said card" style:bottom="{dockFoot + 8}px">
				<span>{bookmarkMessage}</span>
				<button type="button" class="small quiet" onclick={() => (bookmarkMessage = '')}>
					Put away
				</button>
			</div>
		{/if}
	</div>
	<div class="visually-hidden" aria-live="polite">{viewer.announcement}</div>
	<div class="visually-hidden" aria-live="polite">{commentsFor(viewer.id).said}</div>
	{#if fileOpener}
		<FileOpener
			id={viewer.id}
			version={viewer.version}
			onpick={pickFile}
			onclose={cancelFileMenu}
		/>
	{/if}
	{#if readerPath.ok && readerSide.ok && readerVersion.ok}
		{#key `${viewer.id}:${readerVersion.value}:${readerSide.value}:${readerPath.value}:${String(readerLine)}`}
			<FileReader
				id={viewer.id}
				version={readerVersion.value}
				path={readerPath.value}
				side={readerSide.value}
				line={readerLine}
				search={readerSearch}
				colour={settings.colours}
				onclose={closeFile}
				onswitch={switchFile}
				onjump={jumpFromFile}
			/>
		{/key}
	{/if}
	<Shortcuts bind:open={helpOpen} />
	<DelveDetails bind:open={detailsOpen} {summary} now={page.now} status={checked} {build} />
{/if}

<svelte:window
	onkeydown={onKey}
	onkeyup={(event: KeyboardEvent) => {
		heldShortcut.released(event.key);
	}}
/>

<style>
	/* Always on the screen, so never scrolled to: see `setScrollPadding`. A scroller in the
	   bars gives the room back only while it is taller than the bars, which it is but in a
	   very short window with the search open. */
	:global(:is(header.delve, [data-sections-bar], [role='search']) *) {
		scroll-margin-top: calc(-1 * var(--bars-height));
		scroll-padding-top: var(--bars-height);
	}

	.viewer {
		flex: 1;
		display: grid;
		grid-template-columns: 18rem minmax(0, 1fr);
		grid-template-areas: 'top top' 'outline content';
		grid-template-rows: auto 1fr;
	}

	.top {
		grid-area: top;
	}

	/* Once the page has placed it, neither place hides the dock, which would take the keyboard
	   from it as the window crosses the width, before the page moves it to the other. */
	.dock-foot,
	.dock-place,
	.dock-top {
		display: contents;
	}

	.content {
		grid-area: content;
		box-sizing: border-box;
		min-width: 0;
		/* The page's side margin, which a file's part takes back on a narrow window. */
		--page-margin: var(--space-24);
		padding: var(--space-16) var(--page-margin);
		border-left: 1px solid var(--color-border);
	}

	@media (max-width: 60rem) {
		.viewer {
			grid-template-columns: minmax(0, 1fr);
			grid-template-areas: 'top' 'outline' 'dock' 'content';
			grid-template-rows: auto auto auto 1fr;
		}

		/* Held under the bar and the Sections row as the reader scrolls (dd-daq.99). */
		.dock-top {
			display: block;
			grid-area: dock;
			position: sticky;
			top: var(--dock-top);
			z-index: 3;
		}

		/* As the server draws the page, the dock is at the foot: there it is hidden, and its
		   line's room kept here, its head and the edge under it, until the page moves it. */
		.dock-top:empty {
			min-height: calc(2.75rem + 1px);
		}

		.dock-foot.unplaced {
			display: none;
		}

		.content {
			border-left: 0;
		}
	}

	@media (max-width: 48rem) {
		.content {
			--page-margin: var(--space-16);
		}
	}

	/* What a press of a key or a menu's item came to: over the page, so nothing moves. */
	.said {
		position: fixed;
		right: var(--space-24);
		z-index: 3;
		display: flex;
		align-items: center;
		gap: var(--space-8);
		max-width: min(32rem, calc(100vw - var(--space-32)));
		padding: var(--space-8) var(--space-12);
		box-shadow: var(--shadow);
		overflow-wrap: anywhere;
	}

	.said button {
		flex: none;
	}

	.group {
		margin-bottom: var(--space-24);
	}

	.since-problem {
		max-width: var(--measure);
		margin: 0 0 var(--space-12);
		padding: var(--space-8) var(--space-12);
	}

	.since-problem > p {
		margin: 0;
	}

	.agent-overview {
		max-width: var(--measure);
		margin-bottom: var(--space-12);
		scroll-margin-top: var(--space-16);
	}
</style>
