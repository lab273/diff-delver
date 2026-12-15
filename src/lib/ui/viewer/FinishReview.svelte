<!--
	Finishing a review (DESIGN 8.6): one press of "Finish and copy" finishes the
	draft's overall review and saved comments as the Delve's next review and puts it on the
	clipboard, as Markdown written for a language model, the same text an
	agent reads with `get_review`. What it will hand over can be read first, in
	place. Each finished review can be copied again, or read, afterwards.

	On a pull request's Delve, the main button finishes it, posts it to the
	pull request as one GitHub review and copies it: published as the kind
	chosen, Comment to start with, or, with the tick box, as a draft only the
	reviewer sees on GitHub until they submit it there. "Finish and copy
	only" hands it over without posting it. Before posting, it says how many
	comments go in the review's text, since GitHub shows no lines for them,
	and "Show what will be posted" shows the review's text as GitHub will
	have it, and which comments go on their lines and which in the text. A
	finished review says where it was posted, with a link to it on GitHub.

	An empty draft can be finished too (DESIGN 6.3), as a mark of where the
	reviewer got to: its button is "Finish review", which copies and posts
	nothing, and the review it makes is one the changes since can start from.
	On a pull request's Delve it can also be finished as an approval posted to
	GitHub with no words, "Finish and approve on GitHub", which is still
	offered on the version the newest review marks, unless that review
	approved it. It is not offered while the newest review, on any version,
	was posted as a draft, whose kind is chosen when it is submitted on
	GitHub, which takes no other review until then.

	GitHub does not let anyone approve their own pull request, or request
	changes on it, so where the person signed in to GitHub opened it, the panel
	offers neither, and says why once. It asks the daemon whether they did
	when it is shown and whenever the person comes back to the page, so
	signing in as someone else meanwhile is seen; while that cannot be known,
	both are offered, and GitHub's refusal says why.

	It asks the daemon for what finishing would hand over only when that is
	opened, or on a pull request's Delve, to say what goes in the text, and
	again when the draft changes; finishing sends
	the comments the page shows, so nothing written in another tab is handed
	over unseen.
-->
<script lang="ts">
	import { resolve } from '$app/paths';
	import { tick } from 'svelte';
	import { describeApiError } from '#lib/api/client.ts';
	import type {
		FinishedReviewView,
		JustFinishedView,
		ReviewPreviewView
	} from '#lib/api/schemas.ts';
	import { textToCopy } from '#lib/core/agent-setup/text-to-copy.tiny.ts';
	import { NO_EDITS } from '#lib/core/edit-count.tiny.ts';
	import type { ReportId } from '#lib/core/report-id.tiny.ts';
	import { nextReviewNumber } from '#lib/core/review-number.tiny.ts';
	import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';
	import { describeTimeAgo } from '#lib/core/time-ago.ts';
	import type { Timestamp } from '#lib/core/timestamp.tiny.ts';
	import { describeReviewContents, isWritten } from '#lib/core/review/overall-review.ts';
	import { describeCommentLines } from '#lib/core/review/draft-comment.ts';
	import PathText from '#lib/ui/PathText.svelte';
	import {
		describePostedAs,
		gitHubReviewKindName,
		GITHUB_REVIEW_KINDS
	} from '#lib/core/github/github-review.ts';
	import type { GitHubPosting } from '#lib/core/github/github-review.ts';
	import type { GitHubReviewKind } from '#lib/core/github/posted-as.ts';
	import {
		OWN_PULL_REQUEST_WORDS,
		type PullRequestAuthorship
	} from '#lib/core/github/authorship.ts';
	import { pullRequestShortName, type PullRequestRef } from '#lib/core/github/pull-request.ts';
	import VisibleText from '#lib/ui/VisibleText.svelte';
	import { revealInFooter } from './footer-scroll.ts';
	import { reviewSync } from '#lib/ui/review-sync.svelte.ts';
	import { pageClient } from '#lib/ui/client.ts';
	import type { Comments } from './comments.svelte.ts';
	import { refusalOf, Said, wordsOf } from './said.ts';

	let {
		id,
		pullRequest,
		comments,
		version,
		open,
		onfinished
	}: {
		id: ReportId;
		/** The pull request the Delve follows, to post the review to; undefined for other Delves. */
		pullRequest: PullRequestRef | undefined;
		comments: Comments;
		/** The version the page shows. */
		version: RevisionNumber;
		/** Whether the Delve is open. */
		open: boolean;
		/** After a review is finished: the threads of earlier reviews the page shows change with it. */
		onfinished?: () => void;
	} = $props();

	let reviews = $state.raw<readonly FinishedReviewView[]>();
	let now = $state.raw<Timestamp>();
	let previewOpen = $state(false);
	let preview = $state.raw<ReviewPreviewView>();
	let previewProblem = $state('');
	/** Which finish is under way: posting to GitHub, copying only, or copying only anyway. */
	let pressed = $state<'post' | 'copy' | 'anyway'>();
	/**
	 * The review whose earlier post GitHub could not be asked about, when
	 * finishing and copying it only was refused so: it may then be finished
	 * and copied anyway.
	 */
	let unchecked = $state<number>();
	const finishing = $derived(pressed !== undefined);
	/** Whether what will be posted to GitHub is shown. */
	let postedOpen = $state(false);
	let refused = $state.raw<Said>();
	const problem = $derived(wordsOf(refused));
	let said = $state('');
	/** The finished review whose text is shown, by number. */
	let reading = $state<number>();
	// Svelte lets go of each of these with null once its element is gone.
	const copyButtons: Record<number, HTMLButtonElement | null | undefined> = $state({});
	let saidBox = $state<HTMLElement | null>();
	let problemBox = $state<HTMLElement | null>();
	let previewBox = $state<HTMLElement | null>();
	let postedBox = $state<HTMLElement | null>();

	// What is opened to read, and what it holds once it comes, is brought into
	// view within the draft's footer, which scrolls within itself.
	$effect(() => {
		const shown = postedOpen ? postedBox : previewOpen ? previewBox : undefined;
		// Read, so the effect runs again when what it shows arrives.
		const arrived = [preview, previewProblem];
		// Svelte lets go of a box with null once it is gone, as when finishing empties the draft.
		if (shown === undefined || shown === null || arrived.length === 0) return;
		void tick().then(() => {
			if (shown.isConnected) revealInFooter(shown);
		});
	});

	/** Brings what was just said, or went wrong, into view within the footer. */
	async function showOutcome(): Promise<void> {
		await tick();
		const box = problem !== '' ? problemBox : saidBox;
		if (box !== undefined && box !== null && box.isConnected) revealInFooter(box);
	}
	const previewId = $props.id();
	const postedId = `${previewId}-posted`;
	/** What the review is posted to GitHub as: Comment to start with. */
	let kind = $state<GitHubReviewKind>('comment');
	/** Whether it is posted as a draft on GitHub, its kind then set aside. */
	let asDraft = $state(false);
	/** Whether the person signed in to GitHub opened the pull request, as last asked. */
	let authorship = $state<PullRequestAuthorship>('unknown');
	/** Their own pull request, which GitHub lets them only comment on. */
	const ownPullRequest = $derived(pullRequest !== undefined && authorship === 'you');
	/** The kind posted: on one's own pull request, always a comment. */
	const postedKind = $derived<GitHubReviewKind>(ownPullRequest ? 'comment' : kind);

	const saved = $derived(comments.saved ?? []);
	const overall = $derived(comments.overall);
	const overallEdits = $derived(overall?.edits);
	const written = $derived(isWritten(overall?.body ?? ''));
	const resolutions = $derived(comments.resolutions);
	/** Something to finish: an overall review, a comment, or an earlier comment resolved or reopened. */
	const drafted = $derived(saved.length > 0 || written || resolutions.length > 0);
	const contents = $derived(
		describeReviewContents({
			comments: comments.commentCount,
			flags: comments.flagCount,
			overall: written,
			resolutions: resolutions.length
		})
	);
	/** The newest finished review, once they are read. */
	const newest = $derived(reviews?.at(-1));
	const next = $derived(nextReviewNumber(newest?.number));
	/** Whether the newest finished review is on the version shown, so an empty finish there marks nothing new. */
	const markedHere = $derived(newest !== undefined && newest.version === version);
	/**
	 * On a pull request's Delve, whether an empty draft may be finished as an
	 * approval on GitHub: not while the newest review, on whatever version, was
	 * posted as a draft, since GitHub takes no other review until that is
	 * submitted there, nor when the newest review approved the version shown.
	 */
	const emptyApprovalOffered = $derived(
		!ownPullRequest &&
			newest?.posted?.as !== 'draft' &&
			!(markedHere && newest?.posted?.as === 'approve')
	);
	/** Why no approval is offered, said once in the panel, on one's own pull request. */
	const ownWords = $derived(ownPullRequest ? ` ${OWN_PULL_REQUEST_WORDS}` : '');
	/** What an empty draft's row says, in one piece so it is drawn as one run of text. */
	const emptyLead = $derived(
		`Your draft is empty. Finish review ${String(next)} with no comments to mark where you got to${
			pullRequest !== undefined && emptyApprovalOffered
				? `, or as an approval of ${pullRequestShortName(pullRequest)} on GitHub`
				: ''
		}.${ownWords}`
	);
	const overallPending = $derived(comments.overallUnsaved);
	const waiting = $derived(overallPending || reviewSync.pendingFor(id));
	const unsaved = $derived(comments.writing.some((w) => w.worthKeeping));
	/** The draft's comments and their words, so what finishing would hand over is read again when they change. */
	const draftKey = $derived(
		[
			...saved.map((c) => `${String(c.id)}:${String(c.edits)}`),
			...resolutions.map((r) => `t${String(r.thread)}:${String(r.resolved)}`)
		].join(',')
	);
	/** What finishing would hand over is wanted: shown, or on a pull request's Delve, to count what goes in the text. */
	const wanted = $derived(previewOpen || postedOpen || (pullRequest !== undefined && drafted));
	/** The comments that go on their lines on GitHub, and those in the review's text, as last read. */
	const onLines = $derived(new Set(preview?.github?.onLines ?? []));
	const previewed = $derived(
		(preview?.comments ?? []).flatMap((shown) => saved.filter((c) => c.id === shown.id))
	);
	const inText = $derived(previewed.filter((c) => c.kind === 'comment' && !onLines.has(c.id)));
	/** Flags go in the review's text on GitHub, never on lines. */
	const flagsInText = $derived(previewed.filter((c) => c.kind === 'flag'));
	const lineComments = $derived(previewed.filter((c) => onLines.has(c.id)));

	async function loadReviews(): Promise<void> {
		const read = await pageClient().reviews(id);
		if (!read.ok) {
			refused = new Said(describeApiError(read.error));
			return;
		}
		reviews = read.value.reviews;
		now = read.value.now;
	}

	/**
	 * Whether the person signed in to GitHub opened the pull request; left as
	 * it was when that cannot be asked, and unknown when GitHub cannot say.
	 */
	async function loadAuthorship(): Promise<void> {
		if (pullRequest === undefined) return;
		const read = await pageClient().pullRequestAuthorship(id);
		if (read.ok) authorship = read.value.author;
	}

	// Read once, and again whenever the person comes back to the page, since
	// another tab may have finished a review meanwhile, or they may have signed
	// in to GitHub as someone else.
	$effect(() => {
		const read = (): void => {
			if (document.visibilityState !== 'visible') return;
			void loadReviews();
			void loadAuthorship();
		};
		read();
		window.addEventListener('focus', read);
		document.addEventListener('visibilitychange', read);
		return () => {
			window.removeEventListener('focus', read);
			document.removeEventListener('visibilitychange', read);
		};
	});

	/** What finishing would hand over, read again whenever the draft changes while it is shown. */
	$effect(() => {
		// Read again when the overall review or a comment changes too.
		const key = draftKey;
		if (!open || !wanted || overallEdits === undefined) return;
		let current = true;
		void pageClient()
			.previewReview(id, version)
			.then((read) => {
				if (!current || key !== draftKey) return;
				if (read.ok) {
					preview = read.value;
					previewProblem = '';
				} else previewProblem = describeApiError(read.error);
			});
		return () => {
			current = false;
		};
	});

	async function copy(text: string): Promise<boolean> {
		try {
			await navigator.clipboard.writeText(textToCopy(text));
			return true;
		} catch {
			return false;
		}
	}

	/**
	 * Copies text that is still to come, asking for the clipboard now, while the
	 * press that asked is fresh: a browser may refuse a copy made only once a
	 * round trip has ended. Where the clipboard cannot take text to come, it is
	 * copied when it comes. Nothing is copied when it does not come.
	 */
	async function copyWhenReady(text: Promise<string | undefined>): Promise<boolean> {
		if (typeof ClipboardItem === 'function' && typeof navigator.clipboard.write === 'function') {
			try {
				const blob = text.then((t) => {
					if (t === undefined) throw new Error('Nothing to copy');
					return new Blob([textToCopy(t)], { type: 'text/plain' });
				});
				await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob })]);
				return true;
			} catch {
				// Refused, or nothing came: copied the plain way below, if it came.
			}
		}
		const came = await text;
		return came === undefined ? false : copy(came);
	}

	/**
	 * Finishes the draft and copies it, and, with `post`, posts it to the pull
	 * request first, as `posting`, the kind chosen unless given; with `anyway`,
	 * without looking on GitHub for an earlier post of it. An empty draft is
	 * finished and not copied, and posted only as an approval.
	 */
	async function finish(
		post: boolean,
		anyway = false,
		posting: GitHubPosting = { kind: postedKind, draft: asDraft }
	): Promise<void> {
		if (finishing || waiting) return;
		comments.setOverallSavePaused(true);
		pressed = post ? 'post' : anyway ? 'anyway' : 'copy';
		const empty = !drafted;
		try {
			// What was said, or refused, stays until finishing says something else, so the card,
			// and the dock it is in, keep their height while the button says it is finishing: a
			// card shorter for the while would leave the page wherever its scroll was when the
			// dock grew back, short of its end or not, as soon or late as the answer came.
			const overallShown = comments.overall?.edits ?? NO_EDITS;
			const request = pageClient().finishReview(id, {
				version,
				comments: saved.map((c) => ({ id: c.id, edits: c.edits })),
				overall: overallShown,
				resolutions: resolutions.map((r) => ({ thread: r.thread, resolved: r.resolved })),
				// The review it means to finish, once the finished ones are read, so two tabs make one.
				...(reviews === undefined ? {} : { review: next }),
				...(post && pullRequest !== undefined ? { github: posting } : {}),
				...(anyway ? { forgetEarlierPost: true as const } : {})
			});
			const copying = empty
				? Promise.resolve(false)
				: copyWhenReady(request.then((r) => (r.ok ? r.value.text : undefined)));
			const finished = await request;
			if (!finished.ok) {
				// Whatever went wrong, show the draft and the reviews as they are now.
				await Promise.all([comments.load(), loadReviews()]);
				const { error } = finished;
				// Cleared first, so the same refusal again is said again.
				said = '';
				refused = undefined;
				await tick();
				refused = comments.refused(refusalOf(error));
				unchecked =
					error.kind === 'refused' && error.reason === 'EarlierPostUnchecked' ? next : undefined;
				await showOutcome();
				return;
			}
			const review = finished.value;
			const copied = await copying;
			if (copied) noteCopied(review.number);
			await comments.reviewFinished(overallShown);
			onfinished?.();
			// The card changes once, with what finishing says, not a step before the draft is read
			// again and a step after: its height then changes but once (see above). The reviews may
			// have been read again meanwhile, as when the window took the focus, with this one in.
			reviews = [...(reviews ?? []).filter((r) => r.number !== review.number), review];
			now = review.submittedAt;
			previewOpen = false;
			postedOpen = false;
			preview = undefined;
			refused = undefined;
			unchecked = undefined;
			said = empty
				? emptyFinishedWords(review)
				: `${finishedWords(review, copied)}${postedInTextWords(review)}`;
			await tick();
			const again = copyButtons[review.number];
			if (again !== undefined && again !== null && again.isConnected) {
				again.focus({ preventScroll: true });
				revealInFooter(again);
			}
			await showOutcome();
		} finally {
			pressed = undefined;
			comments.setOverallSavePaused(false);
		}
	}

	/** What finishing did, in words: finished, posted and copied. */
	function finishedWords(review: JustFinishedView, copied: boolean): string {
		const n = String(review.number);
		const posted = review.posted;
		if (review.earlier !== null) {
			const kept = review.earlier.draftKept
				? ` What you added or changed since is still in your draft, for review ${String(review.number + 1)}.`
				: '';
			return `Your earlier post of review ${n} had reached GitHub, so it was not posted again: review ${n} is finished as it was posted then${copied ? ', and copied' : ''}.${kept}`;
		}
		if (posted === null) {
			return copied
				? `Review ${n} is finished and copied. Paste it to your agent, or ask your agent to act on your review in diff delver.`
				: `Review ${n} is finished, but this browser would not let diff delver copy it. Press “Copy review ${n}” to try again, or show it and copy the text yourself.`;
		}
		const where =
			posted.as === 'draft'
				? `posted to GitHub as a draft, which only you can see there until you submit it`
				: `posted to GitHub ${describePostedAs(posted.as)}`;
		return copied
			? `Review ${n} is finished, ${where}, and copied.`
			: `Review ${n} is finished and ${where}, but this browser would not let diff delver copy it. Press “Copy review ${n}” to try again.`;
	}

	/** What finishing an empty draft did, in words. */
	function emptyFinishedWords(review: JustFinishedView): string {
		const n = String(review.number);
		// An earlier post of this review that went unanswered, and was found on GitHub, is finished
		// as it was posted then, though the draft was emptied since: it is no empty review.
		if (review.earlier !== null) return finishedWords(review, false);
		const finished =
			review.posted === null
				? `Review ${n} is finished, with no comments: a mark of where you got to.`
				: `Review ${n} is finished with no comments, as a mark of where you got to, and posted to GitHub ${describePostedAs(review.posted.as)}.`;
		return `${finished} Once this Delve is updated, you can show only the changes since review ${n}.`;
	}

	/** What went in the review's text on GitHub, when anything did. */
	function postedInTextWords(review: FinishedReviewView): string {
		const count = review.posted?.inText ?? 0;
		if (count === 0) return '';
		return count === 1
			? ' 1 comment is on lines GitHub does not show, so it is in the review’s text on GitHub.'
			: ` ${String(count)} comments are on lines GitHub does not show, so they are in the review’s text on GitHub.`;
	}

	/** Before posting: how many comments will go in the review's text, when any will. */
	function inTextWords(count: number, total: number): string {
		if (count === 0) return '';
		if (total === 1) {
			return 'Your comment is on lines GitHub does not show, so it goes in the review’s text.';
		}
		return count === 1
			? `1 of your ${String(total)} comments is on lines GitHub does not show, so it goes in the review’s text.`
			: `${String(count)} of your ${String(total)} comments are on lines GitHub does not show, so they go in the review’s text.`;
	}

	/** Before posting: that the flags go in the review's text, under their own heading, never on lines. */
	function flagsInTextWords(count: number): string {
		if (count === 0) return '';
		return count === 1
			? 'Your flag goes in the review’s text, under “Flagged for another look”, not on its lines.'
			: `Your ${String(count)} flags go in the review’s text, under “Flagged for another look”, not on their lines.`;
	}

	/** Notes a copy in the review's delivery log; a copy not noted is still a copy. */
	function noteCopied(number: FinishedReviewView['number']): void {
		void pageClient().noteCopied(id, number);
	}

	async function copyAgain(review: FinishedReviewView): Promise<void> {
		const copied = await copy(review.text);
		if (copied) noteCopied(review.number);
		said = copied
			? `Review ${String(review.number)} copied.`
			: `This browser would not let diff delver copy review ${String(review.number)}. Show it and copy the text yourself.`;
		await showOutcome();
	}

	function linesOf(text: string): readonly string[] {
		return text.replace(/\n$/, '').split('\n');
	}
</script>

{#if open || drafted || (reviews?.length ?? 0) > 0}
	<section class="finish card" id="finish-review" tabindex="-1" aria-label="Finish review">
		<!-- Kept while finishing, muted, so the card keeps its height without it reading as the
			outcome; the button says what is under way. Not marked busy, so the outcome written
			into it, or the refusal, is announced as it comes. -->
		<p class="said" class:earlier={finishing} role="status" bind:this={saidBox}>{said}</p>
		{#if open && !finishing && reviewSync.visible && reviewSync.pendingFor(id)}
			<p class="note muted">Wait for your changes to sync before finishing this review.</p>
		{:else if drafted && open && overallPending}
			<p class="note muted" role="status">
				{comments.overallWriting.problem === '' && !comments.overallWriting.changedElsewhere
					? 'Your overall review needs to save before you finish.'
					: 'Keep or discard the unsaved overall review above before you finish.'}
			</p>
		{/if}
		{#if drafted && !open}
			<p class="lead">
				Once it is reopened, {contents} can be finished as review {next}.
			</p>
		{:else if drafted && pullRequest !== undefined}
			<p class="lead">
				Finishing makes {contents} review {next}. It is posted to {pullRequestShortName(
					pullRequest
				)} on GitHub as one review from your GitHub account, and copied, ready to paste to your agent.
			</p>
			<p
				class="note in-text muted"
				aria-busy={preview === undefined && previewProblem === '' ? 'true' : undefined}
			>
				{[
					inTextWords(inText.length, previewed.length - flagsInText.length),
					flagsInTextWords(flagsInText.length)
				]
					.filter((words) => words !== '')
					.join(' ')}
			</p>
			{#if unsaved}
				<p class="note muted">
					Save any comments you are still writing to include them in this review.
				</p>
			{/if}
			{#if ownPullRequest}
				<!-- GitHub takes only a comment from the pull request's author: nothing to choose. -->
				<p class="note muted">
					{asDraft
						? 'As a draft, only you can see the review on GitHub until you submit it there, as a comment:'
						: 'It is posted as a comment:'} GitHub does not let you approve your own pull request, or
					request changes on it.
				</p>
			{:else}
				<fieldset class="kind" disabled={finishing || asDraft}>
					<legend class="label">Post to GitHub as</legend>
					{#each GITHUB_REVIEW_KINDS as each (each)}
						<label class="tick">
							<input type="radio" name="{previewId}-kind" value={each} bind:group={kind} />
							{gitHubReviewKindName(each)}
						</label>
					{/each}
				</fieldset>
			{/if}
			<label class="draft tick">
				<input type="checkbox" bind:checked={asDraft} disabled={finishing} />
				Post as a draft on GitHub
			</label>
			{#if asDraft && !ownPullRequest}
				<p class="note muted">
					As a draft, only you can see the review on GitHub until you submit it there. GitHub asks
					then whether it is a comment, an approval or a request for changes, so that is not chosen
					here.
				</p>
			{/if}
			<div class="actions">
				<button
					type="button"
					class="primary"
					id="finish-and-copy"
					disabled={finishing || waiting}
					onclick={() => finish(true)}
				>
					{pressed === 'post' ? 'Posting…' : 'Finish and post to GitHub'}
				</button>
				<button type="button" disabled={finishing || waiting} onclick={() => finish(false)}>
					{pressed === 'copy' ? 'Finishing…' : 'Finish and copy only'}
				</button>
			</div>
			<!-- What finishing hands over, to read first: apart from the actions, since it changes nothing. -->
			<div class="disclosures">
				<button
					type="button"
					class="small quiet"
					aria-expanded={postedOpen}
					aria-controls={postedId}
					onclick={() => (postedOpen = !postedOpen)}
				>
					Show what will be posted
				</button>
				<button
					type="button"
					class="small quiet"
					aria-expanded={previewOpen}
					aria-controls={previewId}
					onclick={() => (previewOpen = !previewOpen)}
				>
					Show what will be copied
				</button>
			</div>
			<div id={postedId} hidden={!postedOpen} bind:this={postedBox}>
				{#if postedOpen}
					{#if previewProblem !== ''}
						<p role="alert">{previewProblem}</p>
					{:else if preview?.github == null}
						<p role="status">Preparing what will be posted…</p>
					{:else}
						<div class="text card" role="region" aria-label="What will be posted to GitHub">
							<pre><code
									>{#each linesOf(preview.github.body) as line, i (i)}{i > 0
											? '\n'
											: ''}<VisibleText text={line} />{/each}</code
								></pre>
						</div>
						<p class="note muted">
							This is the review’s text as posted, written in Markdown, which GitHub shows
							formatted. It ends with a mark GitHub does not show, made when it is posted, so diff
							delver can find it there again.
						</p>
						{#if lineComments.length > 0}
							<h4>On their lines on GitHub</h4>
							<ul class="placed">
								{#each lineComments as c (c.id)}
									<li><PathText path={c.anchor.path} />, {describeCommentLines(c.anchor)}</li>
								{/each}
							</ul>
						{/if}
						{#if inText.length > 0}
							<h4>In the review’s text, since GitHub does not show their lines</h4>
							<ul class="placed">
								{#each inText as c (c.id)}
									<li><PathText path={c.anchor.path} />, {describeCommentLines(c.anchor)}</li>
								{/each}
							</ul>
						{/if}
						{#if flagsInText.length > 0}
							<h4>Flagged for another look, in the review’s text</h4>
							<ul class="placed">
								{#each flagsInText as c (c.id)}
									<li><PathText path={c.anchor.path} />, {describeCommentLines(c.anchor)}</li>
								{/each}
							</ul>
						{/if}
					{/if}
				{/if}
			</div>
			<div id={previewId} hidden={!previewOpen} bind:this={previewBox}>
				{#if previewOpen}
					{#if previewProblem !== ''}
						<p role="alert">{previewProblem}</p>
					{:else if preview === undefined}
						<p role="status">Preparing what will be copied…</p>
					{:else}
						<div class="text card" role="region" aria-label="What will be copied">
							<pre><code
									>{#each linesOf(preview.text) as line, i (i)}{i > 0 ? '\n' : ''}<VisibleText
											text={line}
										/>{/each}</code
								></pre>
						</div>
					{/if}
				{/if}
			</div>
		{:else if drafted}
			<p class="lead">
				Finishing makes {contents} review {next}. It is copied, ready to paste to your agent, which
				can also read it from diff delver.
			</p>
			{#if unsaved}
				<p class="note muted">
					Save any comments you are still writing to include them in this review.
				</p>
			{/if}
			<div class="actions">
				<button
					type="button"
					class="primary"
					id="finish-and-copy"
					disabled={finishing || waiting}
					onclick={() => finish(false)}
				>
					{finishing ? 'Finishing…' : 'Finish and copy'}
				</button>
			</div>
			<div class="disclosures">
				<button
					type="button"
					class="small quiet"
					aria-expanded={previewOpen}
					aria-controls={previewId}
					onclick={() => (previewOpen = !previewOpen)}
				>
					Show what will be copied
				</button>
			</div>
			<div id={previewId} hidden={!previewOpen} bind:this={previewBox}>
				{#if previewOpen}
					{#if previewProblem !== ''}
						<p role="alert">{previewProblem}</p>
					{:else if preview === undefined}
						<p role="status">Preparing what will be copied…</p>
					{:else}
						<div class="text card" role="region" aria-label="What will be copied">
							<pre><code
									>{#each linesOf(preview.text) as line, i (i)}{i > 0 ? '\n' : ''}<VisibleText
											text={line}
										/>{/each}</code
								></pre>
						</div>
					{/if}
				{/if}
			</div>
		{:else if open && newest !== undefined && markedHere}
			<!-- Finishing an empty draft again on the version the newest review is on would add nothing,
			     but approving the pull request on GitHub would, unless that review approved it or a
			     draft waits there. -->
			{#if pullRequest !== undefined && emptyApprovalOffered}
				<div class="actions empty">
					<p class="lead">
						Your draft is empty. Review {newest.number} marks where you got to on this version. To approve
						{pullRequestShortName(pullRequest)} on GitHub, finish review {next} with no comments as an
						approval.
					</p>
					<button
						type="button"
						id="finish-and-copy"
						disabled={finishing || waiting}
						onclick={() => finish(true, false, { kind: 'approve', draft: false })}
					>
						{pressed === 'post' ? 'Posting…' : 'Finish and approve on GitHub'}
					</button>
				</div>
			{:else}
				<p class="lead">
					Your draft is empty. Review {newest.number} marks where you got to on this version.{ownWords}
				</p>
			{/if}
		{:else if open}
			<!-- Nothing drafted: one short line and the way to finish, so the dock stays small. Not the
			     main button: a first-time reader's next step is reading (DESIGN 8.6). -->
			<div class="actions empty">
				<p class="lead">
					{emptyLead}
				</p>
				<button
					type="button"
					id="finish-and-copy"
					disabled={finishing || waiting}
					onclick={() => finish(false)}
				>
					{pressed === 'copy' ? 'Finishing…' : 'Finish review'}
				</button>
				{#if pullRequest !== undefined && emptyApprovalOffered}
					<button
						type="button"
						disabled={finishing || waiting}
						onclick={() => finish(true, false, { kind: 'approve', draft: false })}
					>
						{pressed === 'post' ? 'Posting…' : 'Finish and approve on GitHub'}
					</button>
				{/if}
				<button
					type="button"
					class="small quiet"
					aria-expanded={previewOpen}
					aria-controls={previewId}
					onclick={() => (previewOpen = !previewOpen)}
				>
					Show the review’s text
				</button>
			</div>
			<div class="empty-text" id={previewId} hidden={!previewOpen} bind:this={previewBox}>
				{#if previewOpen}
					{#if previewProblem !== ''}
						<p role="alert">{previewProblem}</p>
					{:else if preview === undefined}
						<p role="status">Preparing the review’s text…</p>
					{:else}
						<div class="text card" role="region" aria-label="The review’s text">
							<pre><code
									>{#each linesOf(preview.text) as line, i (i)}{i > 0 ? '\n' : ''}<VisibleText
											text={line}
										/>{/each}</code
								></pre>
						</div>
					{/if}
				{/if}
			</div>
		{:else}
			<p class="lead">
				Your draft is empty. Once this Delve is reopened, you can finish review {next}.
			</p>
		{/if}
		{#if problem !== ''}
			<p class="problem" class:earlier={finishing} role="alert" bind:this={problemBox}>
				{problem}
			</p>
		{/if}
		{#if unchecked !== undefined && unchecked === next && open}
			<div class="actions">
				<button type="button" disabled={finishing || waiting} onclick={() => finish(false, true)}>
					{pressed === 'anyway'
						? 'Finishing…'
						: `${drafted ? 'Finish and copy anyway' : 'Finish anyway'} — review ${String(next)} may already be on GitHub`}
				</button>
			</div>
		{/if}
		{#if reviews !== undefined && reviews.length > 0}
			<h3>Finished reviews</h3>
			<p class="note muted">
				<a href={resolve('/diffs/[id]/history', { id })}>History of this Delve</a>: every version
				and review, what each review handed over, and the Delve as it stood then.
			</p>
			<ul class="reviews bare">
				{#each [...reviews].reverse() as review (review.number)}
					<li>
						<span>
							Review {review.number}: {describeReviewContents(review, 'listed')}, finished
							{now === undefined ? '' : describeTimeAgo(review.submittedAt, now)} on version {review.version}
						</span>
						<button
							type="button"
							class="small"
							bind:this={copyButtons[review.number]}
							onclick={() => copyAgain(review)}
						>
							Copy review {review.number}
						</button>
						<button
							type="button"
							class="small quiet"
							aria-expanded={reading === review.number}
							onclick={() => (reading = reading === review.number ? undefined : review.number)}
						>
							Show review {review.number}
						</button>
						{#if review.posted !== null}
							<p class="posted">
								{review.posted.as === 'draft'
									? 'Posted as a draft —'
									: `Posted to GitHub ${describePostedAs(review.posted.as)} —`}
								<a href={review.posted.address} target="_blank" rel="external noopener noreferrer">
									open review {review.number} on GitHub
								</a>{review.posted.as === 'draft' ? ' to submit it' : ''}
							</p>
						{/if}
						{#if reading === review.number}
							<div
								class="text card"
								role="region"
								aria-label="Review {review.number} as it was copied"
							>
								<pre><code
										>{#each linesOf(review.text) as line, i (i)}{i > 0 ? '\n' : ''}<VisibleText
												text={line}
											/>{/each}</code
									></pre>
							</div>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
	</section>
{/if}

<style>
	.finish {
		margin-block: var(--space-12);
		padding: var(--space-12) var(--space-16);
	}

	/* One space between its parts, none for what is hidden or says nothing yet. */
	.finish > :global(*) {
		margin: 0;
	}

	.finish > :global(* + *) {
		margin-top: var(--space-8);
	}

	.finish > .said:empty + :global(*),
	.finish > :global([hidden] + *) {
		margin-top: 0;
	}

	.lead,
	.note,
	.problem,
	.said {
		max-width: var(--measure);
	}

	.said.earlier,
	.problem.earlier {
		color: var(--color-muted);
	}

	.said:empty,
	.posted {
		margin: 0;
	}

	.kind {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-4) var(--space-16);
		border: none;
		padding: 0;
	}

	.kind legend {
		padding: 0;
		margin-bottom: var(--space-4);
	}

	.kind:disabled label {
		color: var(--color-muted);
	}

	/* Reading what finishing hands over is a lesser thing than finishing: under the actions, quiet,
	   their words in line with the card's. */
	.disclosures {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-4) var(--space-8);
		margin-inline-start: calc(-1 * var(--space-8));
	}

	.text {
		margin: var(--space-8) 0 0;
		max-height: 24rem;
		overflow: auto;
		background: var(--color-subtle);
		padding: var(--space-8) var(--space-12);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	.text pre {
		margin: 0;
		white-space: inherit;
	}

	h3 {
		margin-top: var(--space-8);
	}

	h4 {
		margin: var(--space-8) 0 var(--space-4);
	}

	.reviews li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-4) var(--space-8);
		margin-top: var(--space-8);
	}

	li .text,
	.posted {
		flex-basis: 100%;
	}

	.empty .lead {
		margin: 0;
	}

	/* The empty draft's row ends in a quiet button, which draws no space of its own below it, so
	   what follows its hidden text keeps the space between the card's parts. */
	.finish > .empty-text[hidden] + :global(*) {
		margin-top: var(--space-8);
	}

	.in-text:empty {
		display: none;
	}

	.placed {
		margin: 0;
		padding-left: var(--space-16);
	}
</style>
