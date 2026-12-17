<!--
	The dock, "Your review", along the foot of a Delve's page, or on a narrow
	window under its bars at the top (DESIGN 8.2, 8.6):
	everything the reviewer has said and finishing it. Put away, it is one line:
	what it holds, when it holds something: what the draft holds in counts, the
	first words of the overall review, whether something typed is not saved, the
	comments of earlier reviews still open, the agent's notes waiting, and the
	way to finish, which, open, it leaves to its body. Open, it holds, in this
	order and scrolling within itself, the box the overall review is written in,
	saved after a pause in typing, exactly as typed, on the words the page read,
	so another tab's change is never overwritten unseen; finishing the review
	(`finishing`, the page's `FinishReview`); the draft's comments (`drafts`, the
	page's `CommentList`), each a way to its lines; what was said before
	(`earlier`: the threads of earlier reviews and the questions asked on other
	versions); and the agent's notes (`notes`). On a wide window the first two
	are one column and the rest a second beside it. Escape, on anything in it
	that is not a box being written, puts it away.

	On a closed Delve nothing is saved or finished: it shows the saved words as
	text, and what was typed before it was closed with them, and says to reopen
	it. As of a finished review (`asOf`) it holds only what was said by then.

	What is typed is held by the tab (`comments.svelte.ts`), so nothing is lost
	to an update, a regroup or a look at another Delve. Whether it is open is the
	person's setting, the same on every Delve.

	On a wide window it is fixed at the window's foot, never sticky, with its
	room kept at the end of the page; on a narrow window the page moves it under
	the Sections row, since Firefox for Android draws what is fixed at the foot
	away from it as its toolbar hides and shows.
	`tests/browser/dock-place.spec.ts` checks both places and the moves, and
	`tests/browser/dock-line.spec.ts` its line on a phone.
-->
<script lang="ts">
	import SyncSpinner from '#lib/ui/SyncSpinner.svelte';
	import { reviewSync } from '#lib/ui/review-sync.svelte.ts';
	import { tick, untrack, type Snippet } from 'svelte';
	import type { ReviewNumber } from '#lib/core/review-number.tiny.ts';
	import {
		MAX_OVERALL_REVIEW_LENGTH,
		describeDraft,
		isWritten,
		teaserOf
	} from '#lib/core/review/overall-review.ts';
	import { countOf, formatCount } from '#lib/core/viewer/words.ts';
	import VisibleText from '#lib/ui/VisibleText.svelte';
	import CommentWords from './CommentWords.svelte';
	import { revealInFooter } from './footer-scroll.ts';
	import type { Comments } from './comments.svelte.ts';

	let {
		comments,
		open,
		expanded,
		navigationOnly = false,
		github,
		notesWaiting = 0,
		earlierOpen = 0,
		questions = 0,
		asOf,
		onexpand,
		next,
		onnext,
		onfinish,
		drafts,
		earlier,
		notes,
		finishing,
		height = $bindable(0),
		bodyHeight = $bindable(0)
	}: {
		comments: Comments;
		github: boolean;
		/** Whether the Delve is open: a closed one saves nothing. */
		open: boolean;
		/** Whether the bar is open, with its box. */
		expanded: boolean;
		/** A historical view with no draft can still offer its next step on a narrow window. */
		navigationOnly?: boolean;
		/** The agent's notes on the version shown that wait, counted apart from the reviewer's own. */
		notesWaiting?: number;
		/** How many comments of earlier reviews are still open. */
		earlierOpen?: number;
		/** How many questions for the agent were asked on another version. */
		questions?: number;
		/** The finished review the page shows the Delve as of: nothing is written or finished. */
		asOf?: ReviewNumber | undefined;
		/** The person opened or put away the dock. */
		onexpand: (expanded: boolean) => void;
		next: 'start' | 'next' | 'finish' | undefined;
		onnext: () => void;
		/** The person asked to finish the review: the page takes them to Finish and copy. */
		onfinish: () => void;
		/** The draft's comments, drawn under the overall review while the footer is open. */
		drafts?: Snippet;
		/** What was said before: in earlier reviews, and asked on other versions. */
		earlier?: Snippet | undefined;
		/** The agent's notes, counted and brought back. */
		notes?: Snippet | undefined;
		/** Finishing the review, drawn last while the footer is open. */
		finishing?: Snippet;
		/** How tall the bar is in the page, so the page keeps what has the keyboard clear of it. */
		height?: number;
		/**
		 * How tall its open body is: on a narrow window it opens down over the page,
		 * outside the bar's own height, and the page keeps clear of it too.
		 */
		bodyHeight?: number;
	} = $props();

	let toggle = $state<HTMLButtonElement>();
	let input = $state<HTMLTextAreaElement>();
	let body = $state<HTMLDivElement>();
	/**
	 * Whether Finish and copy can be seen in the open body: while it can, the line
	 * leaves Finish review out, one way to it at a time; scrolled past it, the line
	 * offers it again.
	 */
	let finishInView = $state(false);
	let side = $state<HTMLDivElement>();
	let pastEditor = $state(false);

	// Move only the panel. The diff must stay at the same line behind it.
	function jumpWithinReview(): void {
		if (!body) return;
		const target = pastEditor ? input : side?.querySelector('h3');
		if (!target) return;
		target.focus({ preventScroll: true });
		body.scrollTop = pastEditor
			? 0
			: body.scrollTop +
				target.getBoundingClientRect().top -
				body.getBoundingClientRect().top -
				parseFloat(getComputedStyle(body).paddingTop);
	}

	$effect(() => {
		if (!expanded || body === undefined) {
			finishInView = false;
			return;
		}
		const scroller = body;
		const look = (): void => {
			const shown = scroller.getBoundingClientRect();
			pastEditor =
				input !== undefined &&
				scroller.scrollTop > 0 &&
				(input.getBoundingClientRect().bottom <= shown.top ||
					scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1);
			const button = scroller.querySelector('#finish-and-copy');
			if (button === null) {
				finishInView = false;
				return;
			}
			const at = button.getBoundingClientRect();
			finishInView = at.bottom > shown.top && at.top < shown.bottom;
		};
		look();
		const sizes = new ResizeObserver(look);
		sizes.observe(scroller);
		for (const child of scroller.querySelectorAll('.layout, .main')) sizes.observe(child);
		scroller.addEventListener('scroll', look, { passive: true });
		return () => {
			sizes.disconnect();
			scroller.removeEventListener('scroll', look);
		};
	});
	const ids = $props.id();
	const writing = $derived(comments.overallWriting);
	const loaded = $derived(comments.overall !== undefined);
	const teaser = $derived(teaserOf(comments.overall?.body ?? ''));
	const unsaved = $derived(comments.overallUnsaved);
	/** Whether the reviewer's own draft is shown and written here. */
	const own = $derived(asOf === undefined);
	/** What was said before and what the agent left, in full and, for a narrow window's one row, shorter. */
	const aside = $derived([
		...(earlierOpen > 0
			? [
					{
						full: `${countOf(earlierOpen, 'earlier comment', 'earlier comments')} open`,
						short: `${String(earlierOpen)} open`
					}
				]
			: []),
		...(questions > 0
			? [
					{
						full: `${countOf(questions, 'question', 'questions')} on other versions`,
						short: countOf(questions, 'question', 'questions')
					}
				]
			: []),
		...(notesWaiting > 0
			? [
					{
						full: `${countOf(notesWaiting, 'agent note', 'agent notes')} waiting`,
						short: countOf(notesWaiting, 'note', 'notes')
					}
				]
			: [])
	]);
	const counted = $derived(
		describeDraft({
			comments: (comments.saved ?? []).filter((c) => c.kind === 'comment' && c.replyTo === null)
				.length,
			flags: comments.flagCount,
			replies: (comments.saved ?? []).filter((c) => c.replyTo !== null).length,
			resolutions: comments.resolutions.length,
			beingWritten: comments.writing.filter((w) => w.editing === undefined && w.worthKeeping).length
		})
	);
	const canJump = $derived(
		expanded && own && loaded && open && (counted !== '' || aside.length > 0)
	);
	const over = $derived(Math.max(0, comments.overallText.length - MAX_OVERALL_REVIEW_LENGTH));
	const showWarning = $derived(own && loaded && unsaved && (!expanded || !open));
	const needsAttention = $derived(
		unsaved && !writing.saving && (writing.problem !== '' || writing.changedElsewhere || over > 0)
	);
	const blocked = $derived(writing.saving || !open || over > 0 || !unsaved);

	// Asked to take the keyboard, as by its key: the box takes it once it is
	// drawn, as soon as the draft is read, once for each press. A bar drawn
	// again, as when the reviewer comes back to the Delve, answers nothing asked
	// before it was drawn.
	// On a closed Delve there is no box:
	// the request is let go, so the box does not take the keyboard unasked later.
	let given = untrack(() => writing.focusAsked);
	$effect(() => {
		const asked = writing.focusAsked;
		if (asked === given) return;
		if (!open) {
			given = asked;
			return;
		}
		if (!expanded || input === undefined) return;
		given = asked;
		// Its body scrolls within itself, and the page keeps clear of it wherever it is.
		input.focus({ preventScroll: true });
		revealInFooter(input);
	});

	async function save(): Promise<void> {
		if (blocked) return;
		await comments.saveOverall();
	}

	async function putAway(): Promise<void> {
		onexpand(false);
		await tick();
		toggle?.focus();
	}

	/**
	 * Escape anywhere in the footer puts it away, but in a field, in a dialog
	 * it opened, such as the question before deleting, or in a box with words
	 * in it, which keeps them: there Escape is theirs.
	 */
	function onFooterKey(event: KeyboardEvent): void {
		// Kept only for the focus the key moves at once, never for a later click.
		const page = { x: window.scrollX, y: window.scrollY };
		pageBeforeKey = page;
		requestAnimationFrame(() => {
			if (pageBeforeKey === page) pageBeforeKey = undefined;
		});
		if (event.key !== 'Escape' || event.defaultPrevented || !expanded) return;
		const target = event.target;
		if (!(target instanceof Element)) return;
		if (
			target instanceof HTMLTextAreaElement ||
			target instanceof HTMLInputElement ||
			target instanceof HTMLSelectElement ||
			target.closest('dialog, [role="dialog"], [role="alertdialog"]') !== null
		)
			return;
		const box = target.closest('form');
		if (
			box !== null &&
			[...box.querySelectorAll('textarea')].some((field) => field.value.trim() !== '')
		)
			return;
		event.preventDefault();
		void putAway();
	}

	/**
	 * The keyboard moving within the footer scrolls only the footer's body.
	 * A browser, bringing what takes it into view, may scroll the page too,
	 * as Chromium did while the footer was sticky and had its place at the
	 * page's end; fixed, it no longer does there, and this is kept for a
	 * browser that still might: the page is put back before it is drawn. So is focus coming back into the page from
	 * the browser's own controls, as Shift+Tab gives the footer's last
	 * control (dd-daq.81): a scroll margin keeps the page still for the
	 * head, but the browser cuts what it brings into view down to the
	 * body's scrolling box first.
	 */
	function keepPage(event: FocusEvent): void {
		const target = event.target;
		const page = pageBeforeKey ?? (event.relatedTarget === null ? pageBeforeEntry : undefined);
		pageBeforeKey = undefined;
		pageBeforeEntry = undefined;
		if (!(target instanceof Element) || page === undefined) return;
		const putBack = (): void => {
			if (window.scrollY === page.y || !target.isConnected) return;
			window.scrollTo(page.x, page.y);
			revealInFooter(target);
		};
		putBack();
		requestAnimationFrame(putBack);
	}

	/** Where the page was scrolled when a key was last pressed in the footer, as Tab is. */
	let pageBeforeKey: { x: number; y: number } | undefined;

	/**
	 * Where the page was scrolled when focus may next come into it from
	 * nothing: as the window takes the focus back from the browser's own
	 * controls, or as Tab is pressed with nothing focused. The browser
	 * scrolls to what focus reaches before saying where it went, so it is
	 * kept from before. The next focus takes it, and any scroll forgets it,
	 * so a later click is never put back to it.
	 */
	let pageBeforeEntry: { x: number; y: number } | undefined;
	$effect(() => {
		const keep = (): void => {
			pageBeforeEntry = { x: window.scrollX, y: window.scrollY };
		};
		const keepForTab = (event: KeyboardEvent): void => {
			const focused = document.activeElement;
			if (event.key === 'Tab' && (focused === null || focused === document.body)) keep();
		};
		const forget = (): void => {
			pageBeforeEntry = undefined;
		};
		window.addEventListener('focus', keep);
		window.addEventListener('keydown', keepForTab, true);
		window.addEventListener('scroll', forget, { passive: true });
		// On the document, so it runs after keepPage, which Svelte hears at the app's root below it.
		document.addEventListener('focusin', forget);
		return () => {
			window.removeEventListener('focus', keep);
			window.removeEventListener('keydown', keepForTab, true);
			window.removeEventListener('scroll', forget);
			document.removeEventListener('focusin', forget);
		};
	});

	function onKey(event: KeyboardEvent): void {
		if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
			event.preventDefault();
			void save();
		} else if (event.key === 'Escape' && !unsaved) {
			// Nothing unsaved: Escape puts the bar away. With words not saved, only Discard does.
			event.preventDefault();
			void putAway();
		}
	}
</script>

<!-- The dock's room at the foot of the page, so the end of the diff scrolls clear of it;
	none on a narrow window, where it is under the bars at the top. -->
<div class="dock-room" style:height="{height}px" aria-hidden="true"></div>
<section
	class="bar"
	data-overall-review
	class:expanded
	class:navigation-only={navigationOnly}
	aria-labelledby="{ids}-heading"
	aria-busy={own && !loaded && comments.problem === ''}
	bind:offsetHeight={height}
>
	<div role="presentation" onkeydown={onFooterKey} onfocusin={keepPage}>
		<div class="head">
			<h2 id="{ids}-heading" class="visually-hidden">
				{navigationOnly ? 'Review navigation' : 'Your review'}
			</h2>
			{#if !navigationOnly}
				<button
					type="button"
					class="toggle quiet tool"
					aria-expanded={expanded}
					aria-controls="{ids}-body"
					aria-keyshortcuts="v"
					aria-describedby="{ids}-line-words{showWarning ? ` ${ids}-unsaved` : ''}"
					bind:this={toggle}
					onclick={() => {
						onexpand(!expanded);
					}}
				>
					<span class="chevron" aria-hidden="true"></span>
					Your review
				</button>
				<!-- "Not saved" stands apart from what the line says, so on a narrow window, where
					the rest is one row said shortly and cut short at its end, it never gives way. The
					toggle is described by both, so a reader who Tabs on to the way on has heard them.
					A wide window draws each part in its place. -->
				{#if showWarning}<span class="unsaved" id="{ids}-unsaved"> Not saved </span>{/if}
				<span class="line-words" class:jumpable={canJump} id="{ids}-line-words">
					{#if asOf !== undefined}
						<span class="muted">As of review {asOf}</span>
					{/if}
					{#if own && loaded && counted !== ''}<span>{counted}</span>{/if}
					<span class="teaser muted">
						{#if own && loaded && !expanded && teaser !== undefined}<VisibleText
								text={teaser}
							/>{/if}
					</span>
					{#each aside as said (said.full)}<span class="muted aside">
							<span class="full">{said.full}</span><span class="short" aria-hidden="true">
								{said.short}
							</span>
						</span>{/each}
				</span>
				{#if canJump}
					<button type="button" class="jump small quiet" onclick={jumpWithinReview}>
						<span>{pastEditor ? 'Overview' : 'Comments'}</span>
						<svg
							aria-hidden="true"
							width="18"
							height="18"
							viewBox="0 0 20 20"
							fill="none"
							stroke="currentColor"
							stroke-width="1.6"
							stroke-linejoin="round"
						>
							{#if pastEditor}
								<path d="M10 17V3m-7 7 7-7 7 7" />
							{:else}
								<path
									d="M4 3h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9l-5 3v-3a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"
								/>
							{/if}
						</svg>
					</button>
				{/if}
				<!-- Open, finishing is in the body, beside the overall review: one way to it at a time,
					offered here again once the body is scrolled past it. -->
				{#if own && loaded && open && comments.finishable && !(expanded && finishInView)}
					<button type="button" class:narrow-secondary={next !== undefined} onclick={onfinish}>
						Finish review
					</button>
				{/if}
			{/if}
			{#if next === 'finish'}
				<button
					type="button"
					class="primary narrow-next"
					class:put-away={expanded}
					onclick={onfinish}
				>
					Finish review
				</button>
			{:else if next !== undefined}
				<button
					type="button"
					class="narrow-next"
					class:primary={!expanded || navigationOnly}
					aria-keyshortcuts="n"
					onclick={onnext}
				>
					{next === 'start' ? 'Start reviewing' : 'Next unread'}
				</button>
			{/if}
		</div>
		<!-- Kept drawn while put away, so nothing in it, such as a post under way, is lost. -->
		<div
			class="body"
			class:github
			id="{ids}-body"
			hidden={!expanded || navigationOnly}
			data-footer-body
			bind:this={body}
			bind:offsetHeight={bodyHeight}
		>
			<!-- What the reviewer writes and finishes first, then what they said along the way: on a
				wide window side by side, in that order, so the keyboard reads it as it is drawn. -->
			<div class="layout" class:columns={own && loaded}>
				<div class="main">
					{#if asOf !== undefined}
						<!-- Nothing is written or finished as of a finished review. -->
					{:else if comments.problem !== '' && !loaded}
						<p class="problem" role="alert">{comments.problem}</p>
						<div class="actions">
							<button type="button" onclick={() => void comments.load()}>Try again</button>
						</div>
					{:else if loaded && !open}
						<h3>Your overall review</h3>
						<div class="closed">
							<p class="muted">Reopen this Delve to edit or finish the review.</p>
							<div class="other">
								{#if isWritten(comments.overall?.body ?? '')}<CommentWords
										words={comments.overall?.body ?? ''}
									/>{:else}<p>No overall review.</p>{/if}
							</div>
							{#if unsaved}
								<p class="muted">Unsaved draft. Reopen the Delve to save changes.</p>
								<div class="other"><CommentWords words={comments.overallText} /></div>
								<div class="actions">
									<button
										type="button"
										onclick={() => {
											comments.discardOverall();
										}}
									>
										Discard changes
									</button>
								</div>
							{/if}
						</div>
					{:else if loaded}
						<form
							class="overall"
							aria-busy={writing.saving}
							onsubmit={(event) => {
								event.preventDefault();
								void save();
							}}
						>
							<!-- Headed in the reviewer's own words, which say who speaks, as "You" does on a comment. -->
							<div class="editor-head">
								<h3><label for="{ids}-words">Your overall review</label></h3>
								<span id="{ids}-hint" class="hint muted" role="status">
									{#if needsAttention}
										Not saved
									{:else if unsaved}
										{#if writing.saving && reviewSync.visible}<SyncSpinner />{/if}Saving…
									{:else if isWritten(comments.overallText)}
										Draft saved
									{:else}
										Private draft
									{/if}
								</span>
							</div>
							<!-- No limit on the field itself: it would cut a long paste short without a word. -->
							<textarea
								id="{ids}-words"
								rows="4"
								placeholder="Summarise your feedback or next steps…"
								aria-describedby={over > 0 ? `${ids}-hint ${ids}-over` : `${ids}-hint`}
								bind:this={input}
								bind:value={
									() => comments.overallText, (text: string) => (comments.overallText = text)
								}
								onkeydown={onKey}></textarea>
							{#if over > 0}
								<p class="problem" id="{ids}-over" role="status">
									{over === 1 ? '1 character' : `${formatCount(over)} characters`} too long: an overall
									review holds up to {formatCount(MAX_OVERALL_REVIEW_LENGTH)}. Shorten it to save.
								</p>
							{/if}
							{#if writing.changedElsewhere && writing.base !== undefined}
								<div class="muted">
									<p>Saved elsewhere. “Use my draft” overwrites this version.</p>
									<div class="other">
										{#if writing.base.body === ''}<p>
												Nothing: it was emptied.
											</p>{:else}<CommentWords words={writing.base.body} />{/if}
									</div>
								</div>
							{/if}
							{#if writing.problem !== ''}
								<p class="problem" role="alert">{writing.problem}</p>
							{/if}
							{#if needsAttention}
								<div class="actions">
									{#if over === 0}
										<button type="submit" class="small" aria-disabled={blocked}>
											{writing.changedElsewhere ? 'Use my draft' : 'Retry save'}
										</button>
									{/if}
									<button
										type="button"
										class="small quiet"
										onclick={() => {
											comments.discardOverall();
										}}
									>
										Discard changes
									</button>
								</div>
							{/if}
						</form>
					{/if}
					{#if own && loaded}{@render finishing?.()}{/if}
				</div>
				<div class="side" bind:this={side}>
					{#if own && loaded}{@render drafts?.()}{/if}
					{@render earlier?.()}
					{@render notes?.()}
				</div>
			</div>
		</div>
	</div>
</section>

<style>
	/* On a wide window, held at the foot of the window, across it, with nothing showing beneath
	   it. Fixed, not sticky, so taps land where it is drawn. On a narrow window it is under the
	   bars at the top instead (below), since Firefox for Android draws what is fixed at the foot
	   away from it as its toolbar hides and shows (dd-daq.99, Mozilla bug 2007959). On a wide
	   window its room in the page is kept by `.dock-room`, before it, as tall as it. */
	.bar {
		position: fixed;
		right: 0;
		bottom: 0;
		left: 0;
		z-index: 3;
		border-top: 1px solid var(--color-border);
		background: var(--color-subtle);
	}

	.dock-room {
		flex: none;
	}

	.head {
		position: relative;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-4) var(--space-16);
		min-height: 2.75rem;
		box-sizing: border-box;
		padding: var(--space-4) var(--space-24);
	}

	/* Always on the screen, so never scrolled to: a scroll margin takes back the room the page
	   keeps for the footer at its foot (`--dock-room`, see `setScrollPadding` in the Delve's
	   page), and Tab from the diff to the toggle leaves the page where it is. On a narrow
	   window, under the bars at the top, it takes back the room kept for the bars, which
	   counts it (`--bars-height`). */
	.head :global(*) {
		scroll-margin-bottom: calc(-1 * var(--dock-room));
	}

	/* A quiet button: its words, not its edge, line up with the page's edge. */
	.toggle {
		margin-left: calc(-1 * var(--space-12));
		font-weight: var(--weight-semibold);
	}

	/* The preview and counts are part of the toggle's hit area. Keep the
	   navigation and finish buttons above it as independent controls. */
	.toggle::after {
		content: '';
		position: absolute;
		inset: 0;
	}
	.head > button:not(.toggle) {
		position: relative;
		z-index: 1;
	}
	.toggle[aria-expanded='true'] {
		color: var(--color-accent);
		background: var(--color-chosen);
	}
	.jump {
		display: none;
	}
	.expanded {
		box-shadow: var(--shadow);
	}

	.chevron {
		margin-top: var(--space-4);
		transform: rotate(-135deg);
	}

	[aria-expanded='true'] .chevron {
		margin-top: calc(-1 * var(--space-4));
		transform: rotate(45deg);
	}

	.teaser {
		flex: 1 1 0;
		min-width: 0;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
	}

	.unsaved {
		color: var(--color-attention);
		font-weight: var(--weight-semibold);
	}

	/* On a wide window its parts are the line's own, each in its place: "Not saved" after
	   what the draft holds. */
	.line-words {
		display: contents;
	}

	.head > .unsaved {
		order: 1;
	}

	.aside > .short {
		display: none;
	}

	.line-words > .teaser,
	.line-words > .aside,
	.line-words ~ button {
		order: 2;
	}

	/* The whole footer stays under about 60% of the window, so the diff is never swallowed. */
	.body {
		box-sizing: border-box;
		max-height: calc(60vh - 2.75rem);
		overscroll-behavior: contain;
		scrollbar-gutter: stable;
		overflow-y: auto;
		border-top: 1px solid var(--color-border);
		background: var(--color-background);
		padding: var(--space-12) var(--space-24) var(--space-16);
	}

	/* Keep the editor still when the draft becomes finishable, or a save
	   changes the controls below it. The phone panel opens down instead. */
	@media (min-width: 60.001rem) {
		.body:has(.overall) {
			height: 20rem;
		}
		.body.github:has(.overall) {
			height: 26rem;
		}
	}

	/* One column, readable however wide the window is; with the reviewer's draft, two on a wide
	   window: the overall review and finishing it, then the comments and what else was said,
	   each column as wide as the other and their tops in line. */
	.layout {
		display: grid;
		max-width: 60rem;
	}

	.layout.columns {
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		gap: var(--space-16) var(--space-32);
		align-items: start;
		max-width: 96rem;
	}

	.main > :global(*),
	.side > :global(*) {
		box-sizing: border-box;
		max-width: none;
	}

	.main > :global(:first-child),
	.side > :global(:first-child) {
		margin-top: 0;
	}

	.bar.navigation-only,
	.narrow-next {
		display: none;
	}

	@media (max-width: 60rem) {
		.bar.navigation-only {
			display: block;
		}

		.jump {
			display: inline-flex;
			margin-inline-start: auto;
		}
		.line-words.jumpable {
			position: absolute;
			width: 1px;
			height: 1px;
			clip-path: inset(50%);
		}
		.layout.columns {
			grid-template-columns: minmax(0, 1fr);
		}

		/* On a narrow window it is under the bars at the top, held there with them by the page
		   (dd-daq.99): Firefox for Android draws what is fixed at the window's foot away from it as
		   its toolbar hides and shows. Its line takes its room in the page; open, its body opens
		   down over the page from there, its foot within the window. */
		.bar {
			position: relative;
			right: auto;
			bottom: auto;
			left: auto;
			border-top: 0;
			border-bottom: 1px solid var(--color-border);
		}

		.dock-room {
			display: none;
		}

		.head :global(*) {
			scroll-margin-top: calc(-1 * var(--bars-height));
			scroll-margin-bottom: 0;
		}

		/* One row, so the bars take as little of the screen as they can: what it says gives
		   way, cut short at its end, and the toggle and the way on never do. The overall
		   review's first words are left for its box in the open dock. */
		.head {
			flex-wrap: nowrap;
		}

		.head > :not(.line-words, .jump) {
			flex: none;
			white-space: nowrap;
		}

		.line-words {
			display: block;
			flex: 1 1 0;
			min-width: 0;
			overflow: hidden;
			white-space: nowrap;
			text-overflow: ellipsis;
		}

		.line-words > * {
			margin-inline-end: var(--space-12);
		}

		/* Still read out in full; the shorter words are only seen. */
		.aside > .full {
			position: absolute;
			width: 1px;
			height: 1px;
			margin: -1px;
			overflow: hidden;
			clip-path: inset(50%);
		}

		.aside > .short {
			display: inline;
		}

		.body {
			position: absolute;
			top: 100%;
			right: 0;
			left: 0;
			max-height: min(
				calc(60vh - 2.75rem),
				calc(100dvh - var(--dock-top, 0px) - var(--dock-head, 2.75rem) - var(--space-16))
			);
			border-bottom: 1px solid var(--color-border);
			box-shadow: var(--shadow);
		}

		/* Points down to open the bar, which grows downwards, and up to put it away. */
		.chevron {
			margin-top: calc(-1 * var(--space-4));
			transform: rotate(45deg);
		}

		[aria-expanded='true'] .chevron {
			margin-top: var(--space-4);
			transform: rotate(-135deg);
		}

		.navigation-only .head {
			justify-content: flex-end;
		}

		.narrow-next:not(.put-away) {
			display: inline-flex;
		}

		.narrow-secondary {
			display: none;
		}
	}

	@media (pointer: coarse) {
		.head button,
		.body :global(button) {
			min-height: 2.75rem;
		}
	}

	.jump svg {
		display: none;
	}
	@media (max-width: 24rem) {
		.jump span {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
		}
		.jump svg {
			display: block;
		}
		.head:has(.jump) {
			padding-inline: var(--space-8);
			column-gap: var(--space-4);
		}
	}
	@media (max-width: 48rem) {
		.head,
		.body {
			padding-inline: var(--space-16);
		}

		.head {
			column-gap: var(--space-8);
			padding-block: var(--space-2);
		}

		.head button {
			padding-inline: var(--space-8);
		}

		.toggle {
			margin-left: calc(-1 * var(--space-8));
		}

		/* A phone has no room for the overall review's first words; they are in its box. */
		.line-words > .teaser {
			display: none;
		}
	}

	form,
	.closed {
		display: grid;
		gap: var(--space-8);
	}

	.overall {
		padding: var(--space-12);
		border: 1px solid var(--color-border);
		border-bottom: 0;
		border-radius: var(--radius) var(--radius) 0 0;
	}

	h3 {
		margin: 0;
	}

	textarea {
		width: 100%;
		box-sizing: border-box;
	}

	.editor-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-4) var(--space-12);
	}

	.hint {
		font-size: var(--size-small);
	}
	textarea::placeholder {
		color: var(--color-muted);
	}

	p,
	.actions {
		margin: 0;
	}

	.other {
		padding-left: var(--space-12);
		border-left: 3px solid var(--color-border);
		color: var(--color-text);
	}
</style>
