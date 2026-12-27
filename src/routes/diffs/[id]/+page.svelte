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
	import { snapshot } from '$app/navigation';
	import { onDestroy, tick, untrack } from 'svelte';
	import { page as shownPage } from '$app/state';
	import { nextCompareMode } from '#lib/core/image/compare-modes.ts';
	import { otherMarkdownView, type MarkdownView } from '#lib/core/markdown/markdown-file.ts';
	import { describeApiError } from '#lib/api/client.ts';
	import type { CrossReferenceView, NextSourceOffer } from '#lib/api/schemas.ts';
	import type { SectionId } from '#lib/core/section-id.tiny.ts';
	import { describeTimeAgo } from '#lib/core/time-ago.ts';
	import type { EscapedPath } from '#lib/core/path-bytes.ts';
	import type { Side } from '#lib/core/side.tiny.ts';
	import type { LineNumber } from '#lib/core/line-number.tiny.ts';
	import FileOpener from '#lib/ui/viewer/FileOpener.svelte';
	import { delveSwitcher } from '#lib/ui/delve-switcher.svelte.ts';
	import FileReader from '#lib/ui/viewer/FileReader.svelte';
	import PeekPanel from '#lib/ui/viewer/PeekPanel.svelte';
	import { hasPack } from '#lib/core/code/packs.ts';
	import { languageOf } from '#lib/core/highlight/language.ts';
	import { shownPath } from '#lib/core/shown-path.tiny.ts';
	import { previousRevisionNumber, type RevisionNumber } from '#lib/core/revision-number.tiny.ts';
	import type { Shown } from '#lib/ui/change-checks.ts';
	import {
		ChangeCheck,
		EVERYTHING_REVIEWED,
		UPDATED_HEADING
	} from '#lib/ui/viewer/change-check.svelte.ts';
	import { pageClient } from '#lib/ui/client.ts';
	import { PageSettings } from '#lib/ui/viewer/page-settings.svelte.ts';
	import { FileReading } from '#lib/ui/viewer/file-reading.svelte.ts';
	import { GoTo } from '#lib/ui/viewer/go-to.svelte.ts';
	import { ChangesSince, problemOf } from '#lib/ui/viewer/changes-since.svelte.ts';
	import type { GroupKeyView } from '#lib/api/schemas.ts';
	import { countOf, describeChanges } from '#lib/core/viewer/words.ts';
	import { nextShown } from '#lib/core/viewer/reading-order.ts';
	import type { HeadPlace } from '#lib/core/viewer/reading-places.ts';
	import { PageMover } from '#lib/ui/viewer/page-mover.ts';
	import { focusHandedOn, handFocusTo } from '#lib/ui/viewer/hand-focus.ts';
	import { BarFold } from '#lib/ui/viewer/bar-fold.svelte.ts';
	import { describeTestsShown, Regroup } from '#lib/ui/viewer/regroup.svelte.ts';
	import { Ticking } from '#lib/ui/viewer/ticking.svelte.ts';
	import { PageSearch, SEARCH_INPUT } from '#lib/ui/viewer/page-search.svelte.ts';
	import { PageRoom } from '#lib/ui/viewer/page-room.svelte.ts';
	import type { PartIndex } from '#lib/core/part-index.tiny.ts';
	import type { OrderStep } from '#lib/core/order-step.tiny.ts';
	import FileList from '#lib/ui/viewer/FileList.svelte';
	import Outline from '#lib/ui/viewer/Outline.svelte';
	import { OVERVIEW, ReadingLine } from '#lib/ui/viewer/reading-line.svelte.ts';
	import { MediaQuery } from 'svelte/reactivity';
	import { daemonWatch } from '#lib/ui/daemon-watch.svelte.ts';
	import AppHeader from '#lib/ui/AppHeader.svelte';
	import DaemonReplaced from '#lib/ui/DaemonReplaced.svelte';
	import { describeBuild } from '#lib/core/build-identity.ts';
	import { delveNotices } from '#lib/core/viewer/delve-notices.ts';
	import PullDiscussion from '#lib/ui/viewer/PullDiscussion.svelte';
	import DelveBar from '#lib/ui/viewer/DelveBar.svelte';
	import DelveDock from '#lib/ui/viewer/DelveDock.svelte';
	import GroupHead from '#lib/ui/viewer/GroupHead.svelte';
	import DelveDetails from '#lib/ui/viewer/DelveDetails.svelte';
	import DelveNews from '#lib/ui/viewer/DelveNews.svelte';
	import DelveNotices from '#lib/ui/viewer/DelveNotices.svelte';
	import LinkPullRequest from '#lib/ui/viewer/LinkPullRequest.svelte';
	import MoreMenu from '#lib/ui/viewer/MoreMenu.svelte';
	import { tailnetWatch } from '#lib/ui/tailnet-watch.svelte.ts';
	import StructuralReview from '#lib/ui/viewer/StructuralReview.svelte';
	import ViewMenu from '#lib/ui/viewer/ViewMenu.svelte';
	import { AGENT_OVERVIEW, DELVE_TITLE, NOTICE_WORDS, VIEW_MENU } from '#lib/ui/viewer/bar-ids.ts';
	import { putUpdateAway, updatePutAway } from '#lib/ui/viewer/put-away.ts';
	import { revealInFooter } from '#lib/ui/viewer/footer-scroll.ts';
	import { Comments, Writing } from '#lib/ui/viewer/comments.svelte.ts';
	import { keptComments } from '#lib/ui/viewer/kept-comments.ts';
	import type { ReportId } from '#lib/core/report-id.tiny.ts';
	import AgentMarkdown from '#lib/ui/viewer/AgentMarkdown.svelte';
	import Part from '#lib/ui/viewer/Part.svelte';
	import type { BlockThing } from '#lib/ui/viewer/block-thing.ts';
	import TickRefused from '#lib/ui/viewer/TickRefused.svelte';
	import Shortcuts from '#lib/ui/viewer/Shortcuts.svelte';
	import { HeldShortcut, keyPressOf } from '#lib/ui/viewer/keys.ts';
	import { pressKey, type KeyCommands } from '#lib/ui/viewer/key-commands.ts';
	import SearchBar from '#lib/ui/viewer/SearchBar.svelte';
	import { lineInView, type PlaceLeft } from '#lib/ui/viewer/bookmark.ts';
	import { nextFrame, partAtElement, PlaceKeeping } from '#lib/ui/viewer/place-keeping.svelte.ts';
	import { BUSY_NOT_DECLARATIONS, keepInPlace } from '#lib/ui/viewer/keep-in-place.ts';
	import { whenReaderMoves } from '#lib/ui/viewer/reader-input.ts';
	import { useReveal } from '#lib/ui/viewer/page-reveal.ts';
	import { NEXT_BATCH, startOf, Viewer, type GroupInfo } from '#lib/ui/viewer/viewer.svelte.ts';
	import type { Layout } from '#lib/core/settings.ts';
	import { keepView } from '#lib/ui/viewer/page-view.ts';
	import { showCodeFont, showCodeSpacing } from '#lib/ui/code-font.ts';
	import { showLineGutter } from '#lib/ui/line-numbers.ts';
	import type { SinceStart } from '#lib/core/since/since-files.ts';
	import { describeSince, describeSinceStart, sinceStartText } from '#lib/core/since/since-view.ts';
	import SinceHead from '#lib/ui/viewer/SinceHead.svelte';
	import { describeUpdateAfterSince } from '#lib/core/update/update-summary.ts';
	import SinceApart from '#lib/ui/viewer/SinceApart.svelte';
	import { parsePullRequestUrl, type PullRequestRef } from '#lib/core/github/pull-request.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	/** Wide enough for two sides of code next to each other, with the outline beside them. */
	const WIDE_ENOUGH = '(min-width: 50rem)';

	// Navigation can replace the route data before the old viewer's listeners are removed.
	function shown({ id, loaded }: Partial<PageProps['data']> = data): Shown | undefined {
		if (id === undefined || loaded === undefined) return undefined;
		return { id, version: loaded.ok ? loaded.value.summary.version : undefined };
	}

	/** Checking the Delve's source for changes, and what the notices offer (`change-check.svelte.ts`). */
	const changes = new ChangeCheck({
		shown,
		asOfReview: () => data.requestedReview !== null,
		addressNamesVersion: () => files.address.searchParams.has('version'),
		refreshReview: () => void regroup.refreshReview(),
		forgetReading: () => {
			reading.forget();
		}
	});

	// A link from another tab changes the source without changing the version.
	const pullAddress = $derived.by(() => viewer && (viewer.summary.pullRequest?.address ?? null));
	$effect(() => {
		if (pullAddress === undefined) return;
		changes.checkShown();
	});

	// Changes to the source are offered to the reader. Agent writing, sorting
	// and ticks from another page appear on the version the reader already sees.
	$effect(() => changes.watch());

	/** The summary follows links made in another tab, even on the same version. */
	function pullRequestOf(address: string): PullRequestRef | undefined {
		const ref = parsePullRequestUrl(address);
		return ref.ok ? ref.value : undefined;
	}

	/** The version whose update the person put away, so it is said once. */
	let newsPutAway = $state<number>();
	$effect(() => {
		const version = shown()?.version;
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

	/** Every move the page makes on its own, eased into place (`page-mover.ts`). */
	const mover = new PageMover((from, to) => {
		fold.pageMoves(from, to);
	});
	/** What the bars, the search and the dock keep of the window, and where the dock is (`page-room.svelte.ts`). */
	const room = new PageRoom({ viewer: () => viewer });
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
	/** Where in the diff the reader is, for the outline. */
	const reading = new ReadingLine();
	/** Fires when the page is left, ending at once what it keeps in place: a hidden tab never gets a frame. */
	const pageLeft = new AbortController();
	/** Keeping the reader's place, and going back to it (`place-keeping.svelte.ts`). */
	const places: PlaceKeeping = new PlaceKeeping({
		viewer: (): Viewer | undefined => viewer,
		id: () => data.id,
		mover,
		stickyTop: () => room.stickyTop,
		dockFoot: () => room.dockFoot,
		byFile: () => byFile,
		goToPart,
		sourceForLines: (path, stillWanted): Promise<void> => toLines.sourceForLines(path, stillWanted),
		leaveSearch: (shown) => {
			searching.leave(shown);
		},
		forgetReading: () => {
			reading.forget();
		},
		pageLeft: pageLeft.signal
	});
	// What the page brings into view, it brings as a move of its own (`page-reveal.ts`).
	$effect(() => useReveal(places.reveal));

	/** Read from the address once, when the page opens: by file, and only what waits. */
	const startByFile = untrack(() => shownPage.url.searchParams.get('view') === 'files');
	const startOnlyWaiting = untrack(() => shownPage.url.searchParams.get('only') === 'unreviewed');

	let byFile = $state(startByFile);
	const structureKey = 'diff-delver:structural-review';
	let structural = $state(false);
	$effect(() => {
		try {
			structural = localStorage.getItem(structureKey) === 'on';
		} catch {
			/* Optional storage. */
		}
	});
	function toggleStructure(): void {
		structural = !structural;
		try {
			localStorage.setItem(structureKey, structural ? 'on' : 'off');
		} catch {
			/* Remember only until navigation. */
		}
		if (structural)
			void tick().then(() =>
				document.querySelector('.structure')?.scrollIntoView({ block: 'nearest' })
			);
	}

	/** Whether the by-file view has been shown yet: it is made only when first asked for. */
	let fileListMade = $state(startByFile);
	let onlyWaiting = $state(startOnlyWaiting);
	/** How the person likes diffs shown, remembered by diff delver for every diff. */
	const prefs = new PageSettings(
		untrack(() => data.settings),
		{
			viewer: (): Viewer | undefined => viewer,
			wide: () => wide,
			keepingPlace: places.keepingPlace,
			describeTestsShown,
			client: () => pageClient()
		}
	);
	// Code in the person's typeface and letter spacing, and lines with their numbers or without, as read
	// with this page or chosen since, on every page of this tab.
	$effect(() => {
		showCodeFont(prefs.settings.codeFont);
		showCodeSpacing(prefs.settings.codeSpacing);
		showLineGutter(prefs.settings.lineNumbers, prefs.settings.narrowDiffSigns);
	});
	/** The view this page shows, by how it shows tests (`PageSettings.view`). */
	const view = $derived(prefs.view);
	/** The changes since a review this page shows, if any (`changes-since.svelte.ts`). */
	const changesSince: ChangesSince = new ChangesSince(
		{
			viewer: (): Viewer | undefined => viewer,
			newsPutAway: () => newsPutAway,
			newer: () => changes.check.kind === 'updated',
			remember,
			client: () => pageClient()
		},
		untrack(() => (data.loaded.ok ? startOf(data.loaded.value.comparison) : undefined)),
		untrack(() => (data.sinceRefused === undefined ? undefined : problemOf(data.sinceRefused)))
	);
	/** The query of the current version's address, showing the changes since: what a page of an older one offers. */
	function currentVersionQuery(start: SinceStart | undefined): string {
		// The page's own address, which the server has too, as it draws this card.
		const url = new URL(shownPage.url.href);
		url.searchParams.delete('version');
		if (start !== undefined) url.searchParams.set('since', sinceStartText(start));
		return url.search;
	}
	$effect(() => keepView(data.id, view, changesSince.compare, shownPage.url.href));
	// Loaded again, as for a new version, without the changes since they were asked for.
	$effect(() => {
		const refused = data.sinceRefused;
		const loaded = data.loaded;
		untrack(() => {
			changesSince.loaded(refused, loaded.ok ? loaded.value.comparison : null);
		});
	});
	/** The viewer made last, whose search a newer version's takes over. */
	let lastViewer: Viewer | undefined;
	/** Reading the review again, and the regroups that follow (`regroup.svelte.ts`). */
	const regroup: Regroup = new Regroup({
		viewer: (): Viewer | undefined => viewer,
		loaded: () => (data.loaded.ok ? data.loaded.value : undefined),
		view: () => view,
		since: changesSince,
		settings: prefs,
		places,
		mover,
		byFile: () => byFile,
		stickyTop: () => room.stickyTop,
		forgetReading: () => {
			reading.forget();
		},
		pageLeft: pageLeft.signal
	});
	/**
	 * What the page loaded of the Delve. Kept apart from `data`, which is made
	 * anew whenever anything in it is asked for again, such as whether a newer
	 * release is out: the viewer is made again only for a Delve
	 * loaded again, so nothing open or typed is redrawn for less.
	 */
	const loadedDelve = $derived(data.loaded);
	/** Which build is running, for the bar. */
	const build = $derived(describeBuild(data.build, data.now, data.instance));
	const viewer = $derived.by(() => {
		if (!loadedDelve.ok) return undefined;
		const initial = loadedDelve.value;
		const again = regroup.refreshed?.initial === initial ? regroup.refreshed.read : undefined;
		const made = untrack(
			() =>
				new Viewer(
					again ?? { frame: initial, sentAt: data.sentAt },
					onlyWaiting,
					prefs.settings,
					pageClient(),
					lastViewer?.search.handOver(),
					again === undefined ? undefined : lastViewer
				)
		);
		// The one it replaces asks for nothing more by itself.
		lastViewer?.stop();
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
		const shown = viewer;
		void tick().then(async () => {
			const toggle = document.querySelector('[data-agent-help] button');
			if (!(toggle instanceof HTMLElement)) return;
			toggle.focus({ preventScroll: true });
			// The regroup keeps the reader's place, and Declarations changed and the files' lines
			// that come move what is below them: the button, with what it says of the agent, is
			// brought into view and kept there while they settle (`keep-in-place.ts`), so where
			// the page stops does not hang on which came first. The reader's own input ends it,
			// heard from now, while Declarations changed is still awaited, as `keepInPlace` hears it.
			const moved = new AbortController();
			const stopListening = whenReaderMoves(window, () => {
				moved.abort();
			});
			try {
				await shown.declarationsSoon();
				const shownWhole = toggle.closest('[data-agent-help]') ?? toggle;
				const diff = document.querySelector('main.content') ?? document.body;
				await keepInPlace({
					keeping: () => document.activeElement === toggle && viewer === shown,
					place: () => {
						const before = window.scrollY;
						// A move the page makes, so the bar draws in when it goes down (`page-reveal.ts`).
						mover.follow(() => places.revealTarget(shownWhole));
						return window.scrollY !== before;
					},
					waiting: () =>
						diff.querySelector(BUSY_NOT_DECLARATIONS) !== null ||
						shown.parts.some(
							(p) => p.open && p.near && (p.lines.kind === 'waiting' || p.lines.kind === 'loading')
						),
					onResize: (resized) => {
						const observer = new ResizeObserver(resized);
						observer.observe(diff);
						return () => {
							observer.disconnect();
						};
					},
					// Heard above instead, from before the wait.
					input: new EventTarget(),
					nextFrame,
					signal: AbortSignal.any([moved.signal, pageLeft.signal])
				});
			} finally {
				stopListening();
			}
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

	$effect(() => {
		if (viewer?.assignmentsChanged) void regroup.refreshReview(true);
	});

	// Tests put apart, or back, or the changes since asked for: the same version is drawn again.
	$effect(() => {
		regroup.followView();
	});

	$effect(() => {
		const shown = viewer;
		return () => {
			places.stopRestoringOn(shown);
		};
	});

	// What the comparison since the last review says, for the line under the bar, once the browser is idle.
	$effect(() => changesSince.watchSaid());
	$effect(() => {
		if (viewer !== undefined) changesSince.rememberChoice(viewer);
	});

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
	const layout = $derived<Layout>(wide ? prefs.settings.layout : 'unified');
	/** Going to comments, flags, threads and what else is said on lines (`go-to.svelte.ts`). */
	const toLines = new GoTo({
		viewer: () => viewer,
		comments: commentsFor,
		noComments,
		settings: prefs,
		byFile: () => byFile,
		layout: () => layout,
		stickyTop: () => room.stickyTop,
		currentPart,
		goToPart,
		stopRestoring: places.stopRestoring,
		lineTarget: () => places.lineTarget,
		setLineTarget: (target) => {
			places.lineTarget = target;
		},
		scrollToTop: places.scrollToTop,
		openInReader: async (place, what) => {
			const comment = what instanceof Writing ? undefined : what.id;
			await files.openAtComment(place.anchor.path, place.anchor.last, comment);
			if (what instanceof Writing) what.focusAsked += 1;
		},
		openThreadInReader: async (thread, at) => {
			await files.openAtThread(at.path, at.last, Number(thread.id));
		}
	});
	const compactGutter = new MediaQuery('(max-width: 40rem)', false);
	$effect(() => {
		if (viewer !== undefined) viewer.layout = layout;
	});

	// The outline marks where the reader is: where the page or the keyboard took them, or where they scrolled.
	$effect(() => {
		const top = room.readingTop;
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
				case 'summary':
				case 'declarations': {
					const section = shown.groups[here.group]?.id;
					if (section !== undefined)
						reading.goTo({ section, declarations: here.kind === 'declarations' });
					return;
				}
				case 'part': {
					const section = shown.groupOfPart(here.at)?.id;
					if (section !== undefined) reading.goTo({ section, part: here.at });
				}
			}
		});
	});

	let helpOpen = $state(false);
	/** Whether the outline, put away behind Sections on a narrow window, is open. */
	let sectionsOpen = $state(false);
	let linking = $state(false);
	let linkFailure = $state<{ id: ReportId; message: string }>();
	$effect(() => {
		if (
			viewer?.summary.pullRequest !== null ||
			viewer.summary.state.kind !== 'open' ||
			(data.loaded.ok && data.loaded.value.asOf !== null)
		)
			linking = false;
	});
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
		if (changesSince.compare !== undefined)
			url.searchParams.set('since', sinceStartText(changesSince.compare));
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
		if (part !== null && scroll) places.scrollToTop(part);
	}

	/** What a group's panel of Declarations changed is, in words, as the page takes the reader to it. */
	function declarationsWords(shown: Viewer, group: GroupInfo): string {
		const count = shown.groupDeclarations(group).length;
		return `Declarations changed in ${group.name}: ${countOf(count, 'declaration', 'declarations')} in review order.`;
	}

	/** What the agent wrote at the head of a group, as it is said when the reader is taken there. */
	function writingWords(group: GroupInfo): string {
		if (group.lookFor === null) return `The agent’s summary of ${group.name}.`;
		return group.summary === null
			? `The agent’s words on what to look for in ${group.name}.`
			: `The agent’s summary of ${group.name}, and what to look for in it.`;
	}

	/**
	 * Takes the reader to the agent's overview, a group's summary or its panel
	 * of Declarations changed, as the next thing to read (DESIGN 8.1, 8.7): at
	 * the top of the screen, a summary with its group's heading, and a panel
	 * with it too when both fit, focused, and said. Moving on from it, with `n` or `r`, marks it read.
	 */
	async function goToSummary(
		place: HeadPlace,
		{ said, stillGoing }: { said?: string; stillGoing?: () => boolean } = {}
	): Promise<void> {
		const shown = viewer;
		if (shown === undefined) return;
		const group = place.kind === 'overview' ? undefined : shown.groups[place.group];
		if (place.kind !== 'overview' && group === undefined) return;
		if (byFile) {
			byFile = false;
			remember();
		}
		if (group !== undefined) {
			if (onlyWaiting) await drawHead(group);
			else shown.drawUpTo(group.first);
			if (viewer !== shown || stillGoing?.() === false) return;
		}
		shown.atSummary = place;
		await tick();
		if (stillGoing?.() === false || viewer !== shown) return;
		const where =
			group === undefined
				? 'The agent’s overview of the change. Press n to go on.'
				: place.kind === 'declarations'
					? `${declarationsWords(shown, group)} Press n to go on to its files.`
					: `${writingWords(group)} Press n to go on to its files.`;
		shown.announcement = said === undefined ? where : `${said} ${where}`;
		if (group === undefined) {
			const overview = document.getElementById(AGENT_OVERVIEW);
			overview?.focus({ preventScroll: true });
			if (overview !== null) places.scrollToTop(overview);
			return;
		}
		if (place.kind === 'declarations') {
			const panel = document.getElementById(`${group.anchor}-declarations`);
			if (panel === null) return;
			panel.focus({ preventScroll: true });
			// With its group's heading above it when both fit on the screen, as a summary is.
			const heading = document.getElementById(`${group.anchor}-heading`);
			const { top, bottom } = places.scrollPadding();
			const room = window.innerHeight - top - bottom;
			const fits =
				heading !== null &&
				panel.getBoundingClientRect().bottom - heading.getBoundingClientRect().top <= room;
			places.scrollToTop(fits ? heading : panel);
			return;
		}
		const summary = document.getElementById(`${group.anchor}-summary`);
		summary?.focus({ preventScroll: true });
		const heading = document.getElementById(`${group.anchor}-heading`);
		if (heading !== null) places.scrollToTop(heading);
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
			const { top, bottom: below } = places.scrollPadding();
			const bottom = window.innerHeight - below;
			if (box.top >= top && box.bottom <= bottom) return window.scrollY;
			const middle = window.scrollY + box.top + box.height / 2 - (top + (bottom - top) / 2);
			const end = document.documentElement.scrollHeight - window.innerHeight;
			return Math.max(0, Math.min(middle, end));
		});
	}

	const bookmarkReport = $derived(viewer?.id);

	$effect(() => {
		places.showBookmarkOf(bookmarkReport);
	});

	// Where the reader was is kept with the tab's history entry, so a reload, and Back or
	// Forward to this page from another, go back to the same file and line: the browser's
	// own return to a scroll offset would land on parts still arriving (`$effect.pre`
	// above). A page given back its own place, as Back from the file reader does, was
	// never left: it stays where it is. A new entry, as a link makes, has no place.
	snapshot<PlaceLeft | null>({
		id: 'delve-reading-place',
		capture: () => places.capture(),
		restore: (value) => {
			places.restore(value);
		}
	});
	$effect(() => {
		places.returnToPlaceLeft();
	});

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
		if (next?.kind === 'overview' || next?.kind === 'summary' || next?.kind === 'declarations') {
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

	/** Ticking, and the presses of `r` (`ticking.svelte.ts`). */
	const ticking = new Ticking({
		viewer: () => viewer,
		byFile: () => byFile,
		onlyWaiting: () => onlyWaiting,
		dialogOpen,
		leftPage,
		stickyTop: () => room.stickyTop,
		mover,
		places,
		currentPart,
		goToPart,
		goToSummary,
		nextUnread,
		focusAndShow,
		refreshReview: (force) => regroup.refreshReview(force),
		checkForChanges: () => changes.checkForChanges()
	});

	$effect(() => {
		// Drawn again in another sorting, or the page left: what was pressed on is gone.
		const shown = viewer;
		return () => {
			if (shown !== undefined) ticking.dropMarks();
		};
	});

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

	/** Searching the diff, and moving from match to match (`page-search.svelte.ts`). */
	const searching = new PageSearch({
		viewer: () => viewer,
		byFile: () => byFile,
		setByFile: (files) => {
			byFile = files;
			remember();
		},
		dockAtTop: () => room.dockAtTop,
		settings: prefs,
		stickyTop: () => room.stickyTop,
		dockFoot: () => room.dockFoot,
		mover,
		topOf: (element) => places.topOf(element),
		sourceForLines: (path, stillWanted) => toLines.sourceForLines(path, stillWanted),
		pageLeft: pageLeft.signal
	});

	// A newer version keeps the search open, with what is in the box, searched
	// again; where it moved the reader was in the older one, so is forgotten.
	$effect(() => {
		const shown = viewer;
		if (shown === undefined) return;
		untrack(() => {
			searching.newViewer(shown);
		});
	});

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
		places.scrollToTop(heading);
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

	/** The file opener and the file reader (`file-reading.svelte.ts`). */
	const files = new FileReading({
		viewer: () => viewer,
		id: () => data.id,
		requestedVersion: () => data.requestedVersion,
		url: () => shownPage.url,
		shallowUrl: () => shownPage.shallow?.url,
		pageState: () => shownPage.state,
		hideWhiteSpace: () => prefs.settings.hideWhiteSpace,
		goToPart,
		sourceForLines: toLines.sourceForLines,
		stopRestoring: places.stopRestoring,
		lineTarget: () => places.lineTarget,
		setLineTarget: (target) => {
			places.lineTarget = target;
		},
		scrollToTop: places.scrollToTop
	});
	/** The panel that opens another Delve, which the layout draws. */
	const switcher = delveSwitcher();
	const daemon = daemonWatch();
	/**
	 * Whether a dialog is open over the diff: the shortcuts, the file opener or
	 * reader, the switcher, or one that asks first, such as before deleting a comment.
	 */
	function dialogOpen(): boolean {
		return (
			helpOpen ||
			linking ||
			detailsOpen ||
			tailnet.dialogOpen ||
			files.openerOpen ||
			files.readerOpen ||
			files.peeked !== undefined ||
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
		lastViewer?.stop();
	});
	/** Asked anew after each wait, since the page may have been left meanwhile. */
	function leftPage(): boolean {
		return left;
	}

	$effect(() => {
		if (dialogOpen()) ticking.dropMarks();
	});
	$effect(() => {
		files.watch();
	});
	/** The shortcut whose key is held down, so its repeats are not typed into the field it opened. */
	const heldShortcut = new HeldShortcut();

	/** What each shortcut does on the Delve `shown`. */
	function keyCommands(shown: Viewer, inStructure: boolean): KeyCommands {
		return {
			'next-unread': () => void nextUnread(),
			'next-part': () => void step(true),
			'previous-part': () => void step(false),
			'mark-reviewed': () => {
				// The structural selection is independent of the current line diff.
				if (!inStructure) ticking.markByKey();
			},
			'toggle-open': () => {
				const at = currentPart();
				const state = at === undefined ? undefined : shown.parts[at];
				if (byFile || at === undefined || state === undefined) return;
				state.open = !state.open;
				void goToPart(at, false);
			},
			comment: () => void commentKey('comment'),
			flag: () => void commentKey('flag'),
			ask: () => void commentKey('ask'),
			names: () => void commentKey('names'),
			'next-flag': () => void toLines.nextFlag(),
			'next-thread': () => void toLines.nextThread(),
			'whole-file': () => {
				const at = currentPart();
				if (byFile || at === undefined) return;
				void goToPart(at, true).then(() => viewer?.wholeFile(at));
			},
			'only-unreviewed': () => {
				setOnlyWaiting(!onlyWaiting);
			},
			'tests-apart': () => {
				if (!shown.hasTests) {
					shown.announcement = 'This diff has no tests to show apart.';
					return;
				}
				prefs.setTests(prefs.settings.tests === 'apart' ? 'with-section' : 'apart');
			},
			'changes-since': () => {
				changesSince.toggle(shown);
			},
			'white-space': () => {
				prefs.setHideWhiteSpace(!prefs.settings.hideWhiteSpace);
			},
			'agent-notes': () => {
				if (shown.notes.length === 0) {
					shown.announcement = 'The agent left no notes on this version.';
					return;
				}
				// A note's button with the keyboard is about to go: the toggle takes it.
				const inNote = document.activeElement?.closest('[data-agent-note]') ?? null;
				prefs.setShowNotes(!prefs.settings.agentNotes);
				if (inNote !== null) void tick().then(() => document.getElementById(VIEW_MENU)?.focus());
			},
			'side-by-side': () => {
				prefs.setLayout(prefs.settings.layout === 'side-by-side' ? 'unified' : 'side-by-side');
			},
			'compare-images': () => {
				if (!shown.hasImagesToCompare()) {
					shown.announcement = 'There are no changed images here to compare.';
					return;
				}
				prefs.setImageMode(nextCompareMode(prefs.imageMode));
			},
			'markdown-view': () => {
				if (!shown.canDrawMarkdown()) {
					shown.announcement = !shown.hasMarkdown()
						? 'There are no changed Markdown files here to draw rendered.'
						: shown.since !== undefined
							? 'Markdown files are drawn rendered only in the whole diff.'
							: 'None of the changed Markdown files here is text that can be drawn rendered.';
					return;
				}
				void prefs.setMarkdownView(otherMarkdownView(prefs.markdownView));
			},
			bookmark: () => {
				places.markReadingPlace();
			},
			'return-to-bookmark': () => void places.returnToBookmark(),
			search: () => void searching.open(),
			'open-file': () => {
				files.openOpener();
			},
			'other-delves': () => {
				switcher.open = true;
			},
			'overall-review': () => {
				overallKey();
			},
			help: () => {
				helpOpen = true;
			}
		};
	}

	function onKey(event: KeyboardEvent): void {
		const target = event.target instanceof HTMLElement ? event.target : null;
		const taken = pressKey(
			{ ...keyPressOf(event), repeat: event.repeat, inSearchBox: target?.id === SEARCH_INPUT },
			{
				held: heldShortcut,
				commands: () =>
					viewer === undefined || dialogOpen()
						? undefined
						: keyCommands(viewer, !!target?.closest('.structure')),
				asOf: () => viewer?.asOf,
				say: (words) => {
					if (viewer !== undefined) viewer.announcement = words;
				}
			}
		);
		if (taken) event.preventDefault();
	}

	$effect(() => room.placeDock());
	$effect(() => room.padScroll());

	/** Make room for the diff before moving on from an expanded dock. */
	async function nextFromDock(collapseDock: boolean): Promise<void> {
		if (collapseDock && prefs.settings.overallReviewOpen) {
			prefs.setOverallOpen(false);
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
		if (prefs.settings.overallReviewOpen && inBar) {
			prefs.setOverallOpen(false);
			void tick().then(() => bar.querySelector<HTMLElement>('[aria-expanded]')?.focus());
			return;
		}
		if (!prefs.settings.overallReviewOpen) prefs.setOverallOpen(true);
		comments.overallWriting.focusAsked += 1;
	}

	/**
	 * To Finish and copy, in the draft's footer, which is opened if it is put
	 * away: the button takes the keyboard and is scrolled into view within it.
	 * With nothing drafted yet, to the overall review's box.
	 */
	async function goToFinish(): Promise<void> {
		if (!prefs.settings.overallReviewOpen) prefs.setOverallOpen(true);
		await tick();
		const target =
			document.getElementById('finish-and-copy') ?? document.getElementById('finish-review');
		if (target === null) {
			// Nothing is drafted yet: the overall review is what there is to write, where it may be.
			if (viewer !== undefined) commentsFor(viewer.id).overallWriting.focusAsked += 1;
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
			if (keyboardMoved(target))
				reading.goTo({ section, declarations: target.closest('.declarations') !== null });
			return;
		}
		viewer.current = part.index;
		const moved = keyboardMoved(target);
		const group = viewer.groupOfPart(part.index);
		// Going on by their own move from a panel of Declarations changed into a
		// file of its group reads the panel; going anywhere else only leaves it.
		const at = viewer.atSummary;
		if (
			at?.kind === 'declarations' &&
			moved &&
			group !== undefined &&
			viewer.groups[at.group] === group &&
			viewer.panelUnread(group)
		) {
			viewer.moveOnFromSummary();
		} else {
			viewer.atSummary = undefined;
		}
		// Told here as well as by the change of `current`, which a move within the
		// file it already names is not: the outline goes back to it from wherever
		// the reader has scrolled since.
		const section = group?.id;
		if (moved && section !== undefined) reading.goTo({ section, part: part.index });
		if (target.closest('.body') === null) return;
		const header = target.closest('article.part')?.querySelector('header');
		const pinned = header?.getBoundingClientRect();
		if (pinned === undefined || pinned.top > room.stickyTop + 1) return;
		const focused = target.getBoundingClientRect();
		if (focused.bottom > pinned.top && focused.top < pinned.bottom) {
			window.scrollBy(0, focused.top - pinned.bottom - 4);
		}
	}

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

	// The saved draft is read once the Delve is loaded, and again whenever
	// the person comes back to the page, since another tab may have written.
	$effect(() => {
		if (!data.loaded.ok) return;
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

	/**
	 * Goes from a row of Declarations changed to its first changed line in
	 * the group that lists it, or from what holds it to its first line, and,
	 * for `c`, `f` or `q` pressed on the number, does there what the key does
	 * on that line.
	 */
	function goToDeclaration(
		path: EscapedPath,
		at: { readonly side: Side; readonly line: LineNumber },
		then?: 'comment' | 'flag' | 'ask'
	): void {
		void toLines.goToDeclaration(path, at).then(async (arrived) => {
			// Only on the line it went to: not when it did not get there, was replaced by
			// another jump, or the line takes no comment, when what was said stands.
			const on = document.activeElement;
			if (
				then === undefined ||
				!arrived ||
				!(on instanceof HTMLButtonElement) ||
				!on.matches(`button.pick-line[data-reading-line="${at.side}:${String(at.line)}"]`)
			) {
				return;
			}
			await commentKey(then);
		});
	}

	/**
	 * The `c`, `f` and `q` keys. On a line's number, `c` comments on that line, or on
	 * the lines taken with it, `f` flags them and `q` asks the agent about them; in the menu under them, each
	 * presses its button. Anywhere else, they go to the lines of the file the
	 * person is on, at the first one on the screen, from where the arrow keys move.
	 */
	async function commentKey(kind: 'comment' | 'flag' | 'ask' | 'names'): Promise<void> {
		const shown = viewer;
		if (shown === undefined) return;
		if (byFile) {
			shown.announcement = `${kind === 'flag' ? 'Flags are raised' : kind === 'ask' ? 'Questions are asked' : kind === 'names' ? 'Names are chosen' : 'Comments are written'} on lines. Choose By section to see them.`;
			return;
		}
		const on = document.activeElement;
		if (on instanceof HTMLButtonElement && on.matches('.pick-line')) {
			on.dispatchEvent(
				kind === 'names'
					? new CustomEvent('diffdelver:names', { bubbles: true })
					: new CustomEvent('diffdelver:raise', { bubbles: true, detail: kind })
			);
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
		const seen = lineInView(part, Math.max(room.stickyTop, header), window.innerHeight);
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
		shown.announcement = `On ${line.getAttribute('aria-label')?.replace('Comment on, flag or ask about ', '') ?? 'a line'} of ${name}. Press ${kind === 'flag' ? 'f again to flag it' : kind === 'ask' ? 'q again to ask the agent about it' : kind === 'names' ? 'g again for the names on it' : 'c again to comment on it'}; the arrow keys move between lines, and Shift with them takes several.`;
	}
</script>

<svelte:head>
	<title>
		{viewer !== undefined
			? `${viewer.summary.title} in ${viewer.summary.repository} – diff delver`
			: 'Delve not found – diff delver'}
	</title>
</svelte:head>

{#if !data.loaded.ok || viewer === undefined}
	<AppHeader {build} />
	<main class="page">
		<DaemonReplaced {daemon} />
		<h1>This Delve cannot be shown</h1>
		<p>{data.loaded.ok ? '' : describeApiError(data.loaded.error)}</p>
		<p><a href={resolve('/')}>All Delves</a></p>
	</main>
{:else}
	{@const page = data.loaded.value}
	{@const summary = viewer.summary}
	{@const pull = summary.pullRequest !== null}
	{@const pastView = page.asOf}
	{@const writable = pastView === null && summary.state.kind === 'open'}
	{@const comments = pastView === null ? commentsFor(summary.id) : noComments(summary.id)}
	{@const updated = page.update}
	{@const overall = viewer.overall}
	{@const allDone = overall.units > 0 && overall.reviewed === overall.units}
	{@const finishOffered = writable && (comments.finishable || viewer.latestReview === null)}
	{@const next =
		overall.reviewed === overall.units
			? finishOffered
				? 'finish'
				: undefined
			: viewer.startedReading || comments.finishable
				? 'next'
				: 'start'}
	{@const previousVersion = previousRevisionNumber(summary.version)}
	{@const ignoredUnits = summary.progress.ignored}
	{@const stale =
		ticking.stale?.id === viewer.id && ticking.stale.version === viewer.version
			? ticking.stale
			: undefined}
	{@const staleAt = stale?.part === undefined ? undefined : viewer.nearestPart(stale.part)}
	{@const staleGroup = stale?.group === undefined ? undefined : viewer.groupWithKey(stale.group)}
	{@const checked = changes.words(writable, pull, summary.version)}
	{@const noticeProblem =
		writable && !pull && !linking && linkFailure?.id === summary.id
			? linkFailure.message
			: changes.problem}
	{@const noticesShown = delveNotices({
		problem: noticeProblem !== '',
		daemon: daemon.state,
		asOf: pastView?.review,
		newer: changes.check.kind === 'updated' ? changes.check.version : undefined,
		closed: summary.state.kind === 'closed',
		changed:
			changes.check.kind === 'changed'
				? { files: changes.check.files, pullRequest: pull }
				: undefined,
		nothingLeft: changes.check.kind === 'nothing-left',
		checkFailed: changes.check.kind === 'failed',
		leftOut: page.leftOut.length
	})}
	<DelveBar
		{summary}
		{build}
		onswitch={() => {
			switcher.open = true;
		}}
		onsearch={searching.open}
		onopenfile={files.openOpener}
		{fold}
		held={switcher.open}
		bind:height={room.barHeight}
		bind:fullHeight={room.barFullHeight}
	>
		{#snippet discussion()}
			{#if summary.pullRequest !== null && pastView === null}
				{#key `${summary.id}/${String(summary.version)}`}
					<PullDiscussion {viewer} {summary} onJump={goToDeclaration} />
				{/key}
			{/if}
		{/snippet}
		{#snippet notices()}
			<DelveNotices
				notices={noticesShown}
				{page}
				check={changes.check}
				status={checked === '' ? (noticesShown[0]?.words ?? '') : checked}
				problem={noticeProblem}
				busy={changes.busy}
				{daemon}
				pullRequest={pull}
				onshownewer={changes.showNewer}
				onupdate={changes.update}
				onsetopen={changes.setOpen}
				onopennext={(next: NextSourceOffer) => changes.openNext(next, summary.directory)}
				oncheck={() => changes.checkForChanges()}
			/>
		{/snippet}
		{#snippet menus()}
			<ViewMenu
				{structural}
				onstructure={toggleStructure}
				{byFile}
				{onlyWaiting}
				settings={prefs.settings}
				{wide}
				hasNotes={viewer.notes.length > 0}
				hasDeclarations={viewer.mayDeclare}
				hasTests={viewer.hasTests}
				since={changesSince.selected(viewer)}
				comparing={changesSince.compare !== undefined}
				choices={viewer.sinceChoices}
				now={page.now}
				onsince={() => {
					changesSince.toggle(viewer);
				}}
				oncompare={changesSince.set}
				onbyfile={showByFile}
				ontests={prefs.setTests}
				ononlywaiting={setOnlyWaiting}
				onlayout={prefs.setLayout}
				onwhitespace={prefs.setHideWhiteSpace}
				oncolours={prefs.setColours}
				onnotes={prefs.setShowNotes}
				ondeclarations={prefs.setShowDeclarations}
				oncodefont={prefs.setCodeFont}
				oncodespacing={prefs.setCodeSpacing}
				onlinenumbers={prefs.setLineNumbers}
				onnarrowdiffsigns={prefs.setNarrowDiffSigns}
			/>
			<MoreMenu
				id={summary.id}
				bookmark={places.bookmark}
				history={summary.version > 1 || viewer.latestReview !== null}
				{build}
				onopenfile={files.openOpener}
				onbookmark={places.markReadingPlace}
				onreturn={places.returnToBookmark}
				onlink={writable && !pull && changes.check.kind !== 'updated'
					? () => {
							linkFailure = undefined;
							linking = true;
						}
					: undefined}
				ondetails={() => (detailsOpen = true)}
				onshortcuts={() => (helpOpen = true)}
			/>
		{/snippet}
	</DelveBar>
	<div class="viewer">
		<div class="top">
			{#if changesSince.reviewBefore !== undefined && viewer.since === undefined && !allDone && newsPutAway !== Number(summary.version)}
				{@const review = changesSince.reviewBefore.review}
				{@const said = changesSince.said}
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
								changesSince.set({ kind: 'review', review });
							}}
						>
							Show changes since review {review}
						</button>
					{/snippet}
				</DelveNews>
			{:else if updated !== null && !allDone && pastView === null && newsPutAway !== Number(summary.version) && changesSince.reviewBefore === undefined}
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
			{#if allDone && viewer.firstUnreadPanel >= 0}
				<DelveNews headingId={EVERYTHING_REVIEWED} heading="All changes reviewed">
					Unread declarations remain.
					{#snippet actions()}
						<button
							type="button"
							class="small"
							onclick={() => goToSummary({ kind: 'declarations', group: viewer.firstUnreadPanel })}
						>
							Review declarations
						</button>
					{/snippet}
				</DelveNews>
			{:else if allDone && viewer.since !== undefined}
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
			changes={changesSince}
			now={page.now}
			{viewer}
			{reading}
			{byFile}
			top={room.barHeight}
			bottom={room.dockFoot}
			{next}
			bind:barHeight={room.sectionsBarHeight}
			bind:sectionsOpen
			onshowtools={() => {
				fold.open();
				document.getElementById(DELVE_TITLE)?.focus({ preventScroll: true });
			}}
			onnext={() => nextUnread()}
			onfinish={goToFinish}
			onoverview={() => goToSummary({ kind: 'overview' })}
			ongroup={(group: GroupInfo) => {
				if (byFile) void showByFile(false);
				void goToGroupHeading(group.anchor);
			}}
			onfile={goToSectionFile}
			ondeclarations={(group: GroupInfo) => {
				const at = viewer.groups.indexOf(group);
				if (at >= 0) void goToSummary({ kind: 'declarations', group: at });
			}}
		/>
		<!-- On a narrow window the page moves the dock here, under the Sections row (`PageRoom.placeDock`). -->
		<div
			class="dock-top"
			bind:this={room.topSlot}
			style:--dock-top="{room.barHeight + room.sectionsBarHeight}px"
			style:--dock-head="{room.overallHeight}px"
		></div>

		<main
			class="content"
			data-frame={viewer.frame}
			style:--sticky-top="{room.stickyTop}px"
			style:--bar-height="{room.barsHeight}px"
			onfocusin={onFocusIn}
		>
			{#if stale !== undefined && (byFile || (staleAt === undefined && staleGroup === undefined))}
				<TickRefused message={stale.message} behind={false} onshownewer={changes.showNewer} />
			{/if}
			{#if viewer.search.open}
				<SearchBar
					search={viewer.search}
					bind:height={room.searchHeight}
					busy={searching.moving}
					ontext={searching.typed}
					onstep={searching.step}
					onclose={searching.close}
					onoption={prefs.setSearchOption}
					onscope={searching.chooseScope}
					onresult={files.openSearchResult}
				/>
			{/if}
			{#if changesSince.problem !== undefined}
				<div class="since-problem card" role="status">
					<p>{changesSince.problem.text}</p>
					<div class="actions">
						{#if changesSince.problem.offer === 'current-version'}
							<a
								href="{resolve('/diffs/[id]', { id: viewer.id })}{currentVersionQuery(
									changesSince.selected(viewer)
								)}"
							>
								Show the current version
							</a>
						{/if}
						<button
							type="button"
							class="small quiet"
							onclick={() => {
								changesSince.problem = undefined;
							}}
						>
							Dismiss
						</button>
					</div>
				</div>
			{/if}
			{#if viewer.comparison !== null && viewer.since !== undefined}
				<SinceHead
					since={viewer.since}
					comparison={viewer.comparison}
					threads={viewer.threads}
					latestReview={viewer.latestReview}
					choices={viewer.sinceChoices}
					now={page.now}
					onwhole={() => {
						changesSince.set(undefined);
					}}
					onthread={() => void toLines.firstChangedThread()}
					oncompare={changesSince.set}
				/>
			{/if}

			{#if prefs.settings.namesHint && pastView === null && viewer.parts.some(({ part }) => {
					const language = languageOf(part.path);
					return language !== undefined && hasPack(language);
				})}
				{@const badges =
					writable && viewer.groups.some((group) => viewer.groupDeclarations(group).length > 0)}
				<p class="names-hint muted">
					<span class="by-keys">
						Click a name or press <kbd>g</kbd> on its line to preview its definition.
					</span>
					<span class="by-touch">
						Tap a name for its definition. {#if writable}
							<span class="with-gutter">
								Tap {badges ? 'a badge or ' : ''}the line margin to comment.
							</span>
							<span class="without-gutter">
								Tap {badges ? 'a badge or ' : ''}the line itself to comment.
							</span>
						{/if}
					</span>
					<button
						type="button"
						class="small quiet"
						onclick={() =>
							void prefs.changeSetting(
								{ name: 'names-hint', value: false },
								'The hint is put away. Press ? for every shortcut.'
							)}
					>
						Dismiss
					</button>
				</p>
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

			{#if structural}
				{#if viewer.since !== undefined}
					<p class="muted">Structural review is available in the full diff.</p>
				{:else}
					{#key viewer}
						<StructuralReview
							{viewer}
							readOnly={!writable}
							openFile={(at: PartIndex) => void goToPart(at, true)}
							openLine={goToDeclaration}
						/>
					{/key}
				{/if}
			{/if}
			<!-- Keep the by-file list mounted through regrouping of the same version. -->
			{#key page}
				{#if fileListMade}
					<div hidden={!byFile}>
						<FileList
							{viewer}
							readOnly={pastView !== null}
							{comments}
							{writable}
							onScreen={byFile}
							ontick={ticking.tickFile}
							ongo={goTo}
							ondeclaration={goToDeclaration}
							onpeek={files.peek}
							onshownewer={changes.showNewer}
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
								? 'All changes reviewed. Turn off “Unreviewed only” to see all changes.'
								: 'There is nothing to show.'}
						</p>
					{/if}
					{#each viewer.groups as group (group.id)}
						{@const parts = viewer.parts.slice(group.first, group.first + group.count)}
						{@const shown = parts.filter(
							(p) => (viewer.shows(p.index) && viewer.drawn(p.index)) || ticking.closing.has(p)
						)}
						{#if shown.length > 0 || (onlyWaiting ? viewer.drawn(group.first) && viewer.summariesWaiting.has(group.id) : group.count === 0)}
							<section
								class="group"
								id={group.anchor}
								aria-labelledby="{group.anchor}-heading"
								use:reading.watch={{ section: group.id }}
							>
								<GroupHead
									onfiles={shown.length === 0
										? undefined
										: () => {
												const first = shown[0];
												if (first !== undefined) void goToPart(first.index, true);
											}}
									{reading}
									{viewer}
									{group}
									{comments}
									refusal={staleGroup?.id === group.id ? stale?.message : undefined}
									readOnly={pastView !== null}
									{writable}
									shown={!byFile}
									started={agentStarted}
									bind:helpOpen={agentHelpOpen}
									ontick={ticking.tickGroup}
									ongroup={(to: GroupInfo) => {
										void goToGroupHeading(to.anchor);
									}}
									onreference={(reference: CrossReferenceView) => {
										void toLines.goToReference(reference);
									}}
									ondeclaration={(
										path: EscapedPath,
										at: { readonly side: Side; readonly line: LineNumber },
										then?: 'comment' | 'flag' | 'ask'
									) => {
										// Using a row reads the panel it is in, as moving on from it does.
										viewer.usePanel(group);
										goToDeclaration(path, at, then);
									}}
									onpeek={files.peek}
									onshownewer={changes.showNewer}
								/>
								{#each shown as state (state.key)}
									<Part
										{viewer}
										{state}
										{reading}
										compactGutter={compactGutter.current}
										closing={ticking.closing.has(state)}
										bookmarkLine={places.lineTarget?.part === state
											? places.lineTarget.line
											: undefined}
										{previousVersion}
										canComment={writable}
										readOnly={pastView !== null}
										{comments}
										sortingProblem={staleAt === state.index ? stale?.message : undefined}
										ontick={ticking.tickPart}
										ongo={goTo}
										onsection={drawSectionHead}
										onshownewer={changes.showNewer}
										imageMode={prefs.imageMode}
										imageModeSaving={prefs.imageModeSaving}
										onimagemode={prefs.setImageMode}
										markdownView={prefs.markdownView}
										markdownViewSaving={prefs.markdownViewSaving}
										onmarkdownview={(view: MarkdownView) => {
											void prefs.setMarkdownView(view);
										}}
										onsource={(at: PartIndex, side: Side, line: LineNumber) => {
											void toLines.showSource(at, side, line);
										}}
										onthing={(thing: BlockThing) => {
											void toLines.goToBlockThing(thing);
										}}
										onopenfile={(path: EscapedPath, side: Side, line: LineNumber | undefined) => {
											void files.openLinkedFile(path, side, line);
										}}
										ontop={places.scrollToTop}
										onpeek={files.peek}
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
							imageMode={prefs.imageMode}
							imageModeSaving={prefs.imageModeSaving}
							onimagemode={prefs.setImageMode}
						/>
					{/if}
				</div>
			{/key}
		</main>
	</div>
	<!-- The dock's place along the foot, after the diff; on a narrow window it is moved under the bars. -->
	<div class="dock-foot" class:unplaced={!room.placed} bind:this={room.footSlot}>
		<div class="dock-place" class:under-peek={files.peeked !== undefined} bind:this={room.place}>
			<DelveDock
				{viewer}
				{comments}
				pullRequest={summary.pullRequest === null
					? undefined
					: pullRequestOf(summary.pullRequest.address)}
				{writable}
				asOf={pastView?.review}
				expanded={prefs.settings.overallReviewOpen}
				{byFile}
				onexpand={prefs.setOverallOpen}
				{next}
				onnext={nextFromDock}
				onfinish={goToFinish}
				onlisted={toLines.goToListed}
				onthread={toLines.goToThread}
				onlines={toLines.goToListedLines}
				onfinished={() => void regroup.refreshReview(true)}
				showNewer={changes.showNewer}
				bind:height={room.overallHeight}
				bind:bodyHeight={room.overallBodyHeight}
			/>
		</div>
	</div>
	<div aria-live="polite">
		{#if regroup.waiting?.viewer === viewer}
			<div class="said card" style:bottom="{room.dockFoot + 8}px">
				{regroup.waitingWords(regroup.waiting)}
			</div>
		{:else if places.bookmarkMessage !== ''}
			<div class="said card" style:bottom="{room.dockFoot + 8}px">
				<span>{places.bookmarkMessage}</span>
				<button type="button" class="small quiet" onclick={() => (places.bookmarkMessage = '')}>
					Dismiss
				</button>
			</div>
		{/if}
	</div>
	<div class="visually-hidden" aria-live="polite">{viewer.announcement}</div>
	<div class="visually-hidden" aria-live="polite">{commentsFor(viewer.id).said}</div>
	{#if files.openerOpen}
		<FileOpener
			id={viewer.id}
			version={viewer.version}
			onpick={files.pick}
			onclose={files.cancelOpener}
		/>
	{/if}
	{#if files.path.ok && files.side.ok && files.version.ok}
		{#key `${viewer.id}:${files.version.value}:${files.side.value}:${files.path.value}:${String(files.line)}`}
			<FileReader
				id={viewer.id}
				version={files.version.value}
				path={files.path.value}
				side={files.side.value}
				line={files.line}
				search={files.search}
				colour={prefs.settings.colours}
				onclose={files.close}
				onswitch={files.switchFile}
				onjump={files.jumpFromFile}
				trail={files.trail}
				onback={() => void files.backToReview()}
				onstep={files.backToStep}
				onpeek={files.peek}
				{comments}
				canComment={writable && files.version.value === viewer.version}
				showNewer={changes.showNewer}
				threads={files.version.value === viewer.version ? viewer.threads : []}
				asOf={viewer.asOf}
				focusOn={files.focusOn}
				onfocused={() => {
					files.focusOn = undefined;
				}}
			/>
		{/key}
	{/if}
	{#if files.peeked !== undefined}
		{@const ask = files.peeked}
		{#key ask}
			<PeekPanel
				id={viewer.id}
				{ask}
				colour={prefs.settings.colours}
				sectionOf={(path: EscapedPath) => {
					const part = viewer.parts.find((p) => p.part.path === path);
					if (part === undefined || part.part.of > 1) return undefined;
					return viewer.groupOfPart(part.index)?.title ?? undefined;
				}}
				onclose={files.closePeek}
				onback={files.readerOpen ? files.backToReview : undefined}
				onopen={files.openDefinition}
				onchange={files.showChange}
				onagain={files.peekAgain}
			/>
		{/key}
	{/if}
	<Shortcuts bind:open={helpOpen} />
	{#if writable && !pull}
		{#key summary.id}
			<LinkPullRequest
				{summary}
				bind:open={linking}
				onfailure={(message: string) => {
					linkFailure = { id: summary.id, message };
				}}
				onlinked={() => {
					void regroup.refreshReview(true);
				}}
			/>
		{/key}
	{/if}
	<DelveDetails bind:open={detailsOpen} {summary} now={page.now} status={checked} {build} />
{/if}

<svelte:window
	onkeydown={onKey}
	onkeyup={(event: KeyboardEvent) => {
		heldShortcut.released(event.key);
	}}
/>

<style>
	/* Always on the screen, so never scrolled to: see `PageRoom.padScroll`. A scroller in the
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

	/* On a phone the peek's sheet takes the draft review's place while it is open; nothing moves. */
	@media (max-width: 40rem) {
		.under-peek {
			visibility: hidden;
		}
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

	.names-hint {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-8);
		max-width: var(--measure);
		margin: 0 0 var(--space-12);
	}

	.names-hint .by-touch {
		display: none;
	}

	@media (pointer: coarse) {
		/*
		 * Beside its button, not under it, on a phone, and in the small size, so its two lines
		 * take little more than the button does and the code starts as high as it can.
		 */
		.names-hint {
			flex-wrap: nowrap;
			margin-bottom: var(--space-8);
			font-size: var(--size-small);
			/* Held to J23's budget: with it, the first line of code starts in the top half of a phone's screen. */
			line-height: 1.2;
		}

		.names-hint button {
			white-space: nowrap;
		}

		.names-hint .by-keys {
			display: none;
		}

		.names-hint .by-touch {
			display: inline;
		}
	}

	.agent-overview {
		max-width: var(--measure);
		margin-bottom: var(--space-12);
		scroll-margin-top: var(--space-16);
	}
</style>
