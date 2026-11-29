<!--
	What needs attention on a Delve's page, short, in its bar (DESIGN 8.2): the
	notice that matters most (`core/viewer/delve-notices.ts`), with its one
	action, and how many more there are. Pressing its words opens what each says
	in full, with everything that can be done about it, over the page, so it
	takes no room from the code; Escape, or a press elsewhere, puts it away. A
	normal state shows nothing: whether it was checked, and the notice there is,
	are only read out, politely.
-->
<script lang="ts">
	import { resolve } from '$app/paths';
	import { describeTimeAgo } from '#lib/core/time-ago.ts';
	import type { ChangeCheckResponse, DiffPage, NextSourceOffer } from '#lib/api/schemas.ts';
	import type { DelveNotice, NoticeKind } from '#lib/core/viewer/delve-notices.ts';
	import { countOf } from '#lib/core/viewer/words.ts';
	import ReviewAccess from '#lib/ui/ReviewAccess.svelte';
	import type { DaemonWatch } from '#lib/ui/daemon-watch.svelte.ts';
	import { NOTICE_WORDS } from './bar-ids.ts';

	let {
		notices,
		page,
		check,
		status,
		problem,
		busy,
		daemon,
		pullRequest,
		onshownewer,
		onupdate,
		onsetopen,
		onopennext,
		oncheck
	}: {
		notices: readonly DelveNotice[];
		page: DiffPage;
		check:
			| { readonly kind: 'checking' }
			| ChangeCheckResponse
			| { readonly kind: 'failed'; readonly message: string };
		/** What the last check found, or what is under way, read out. */
		status: string;
		/** Why what the person asked for did not work. */
		problem: string;
		/** Something asked for is under way: a button pressed meanwhile does nothing. */
		busy: boolean;
		daemon: DaemonWatch;
		/** Whether the Delve follows a pull request, so it speaks of it and not of files. */
		pullRequest: boolean;
		onshownewer: () => void;
		onupdate: () => void;
		onsetopen: (open: boolean) => void;
		onopennext: (next: NextSourceOffer) => void;
		/** Checks for changes again. */
		oncheck: () => void;
	} = $props();

	let open = $state(false);
	let whole = $state<HTMLElement>();
	/** Turns comments on, as the notice in full offers to. */
	let access = $state<{ turnOn: () => Promise<void> }>();
	const first = $derived(notices[0]);
	const summary = $derived(page.summary);

	$effect(() => {
		if (first === undefined) open = false;
	});
	// Why something did not work is said at once: the person has just asked for it.
	$effect(() => {
		if (problem !== '') open = true;
	});

	function putAway(): void {
		if (!open) return;
		const within = whole?.contains(document.activeElement) === true;
		open = false;
		if (within) document.getElementById(NOTICE_WORDS)?.focus({ preventScroll: true });
	}

	/** Does what a button in full asks, with the notices put away: what comes of it is in the bar. */
	function act(action: () => void): void {
		putAway();
		action();
	}

	function reload(): void {
		location.reload();
	}

	/** Turns comments on, with what came of it shown in full. */
	async function turnOn(): Promise<void> {
		open = true;
		await access?.turnOn();
	}

	function heading(kind: NoticeKind): string {
		switch (kind) {
			case 'problem':
				return 'That did not work';
			case 'daemon':
				return daemon.heading;
			case 'as-of':
				return page.asOf === null ? '' : `As of review ${String(page.asOf.review)}`;
			case 'newer':
				return 'This Delve has a newer version';
			case 'closed':
				return 'This Delve is closed';
			case 'changed':
				return pullRequest ? 'The pull request has changed' : 'Your files have changed';
			case 'nothing-left':
				return 'Nothing is left to review here';
			case 'comments-off':
				return 'Comments are off in this browser';
			case 'check-failed':
				return 'Could not check for changes';
			case 'left-out':
				return 'Some files could not be included';
		}
	}

	/** A press anywhere else puts it away. */
	function pressedAnywhere(event: PointerEvent): void {
		if (open && event.target instanceof Node && whole?.contains(event.target) !== true)
			open = false;
	}
</script>

<svelte:window onpointerdown={pressedAnywhere} />

<p class="visually-hidden" role="status">{status}</p>
{#if first !== undefined}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="notices"
		bind:this={whole}
		onkeydown={(event) => {
			if (event.key !== 'Escape' || !open) return;
			event.preventDefault();
			putAway();
		}}
	>
		<div class="short {first.tone}">
			<button
				type="button"
				class="words quiet tool"
				id={NOTICE_WORDS}
				aria-expanded={open}
				aria-controls="delve-notices"
				onclick={() => (open = !open)}
			>
				<span class="clip">{first.words}</span>{#if notices.length > 1}<span class="rest">
						and {countOf(notices.length - 1, 'more', 'more')}
					</span>{/if}
			</button>
			{@render shortAction(first.kind)}
		</div>
		<!-- Kept drawn while put away: what turning comments on came to, and noticing that they are, goes on. -->
		<div class="full card" id="delve-notices" hidden={!open}>
			{#each notices as notice (notice.kind)}
				{#if notice.kind === 'comments-off'}
					<ReviewAccess diff={summary.id} what="comments" plain bind:this={access} />
				{:else}
					<section class="notice" aria-label={heading(notice.kind)}>
						<h2>{heading(notice.kind)}</h2>
						{@render explanation(notice.kind)}
					</section>
				{/if}
			{/each}
		</div>
	</div>
{/if}

{#snippet shortAction(kind: NoticeKind)}
	{#if kind === 'daemon'}
		<button type="button" class="act quiet tool" onclick={reload}>Reload</button>
	{:else if kind === 'as-of'}
		<a class="act" href={resolve('/diffs/[id]', { id: summary.id })}>Back to the current version</a>
	{:else if kind === 'newer'}
		<button type="button" class="act quiet tool" aria-disabled={busy} onclick={onshownewer}>
			Show it
		</button>
	{:else if kind === 'closed'}
		<button
			type="button"
			class="act quiet tool"
			aria-disabled={busy}
			onclick={() => {
				onsetopen(true);
			}}
		>
			Reopen
		</button>
	{:else if kind === 'changed'}
		<button type="button" class="act quiet tool" aria-disabled={busy} onclick={onupdate}>
			{busy ? 'Updating…' : 'Update'}
		</button>
	{:else if kind === 'nothing-left' && check.kind === 'nothing-left'}
		{@const next = check.next}
		{#if next === null}
			<button
				type="button"
				class="act quiet tool"
				aria-disabled={busy}
				onclick={() => {
					onsetopen(false);
				}}
			>
				Close it
			</button>
		{:else}
			<button
				type="button"
				class="act quiet tool"
				aria-disabled={busy}
				title={next.offer}
				onclick={() => {
					onopennext(next);
				}}
			>
				<span class="clip">{next.offer}</span>
			</button>
		{/if}
	{:else if kind === 'comments-off'}
		<button type="button" class="act quiet tool" onclick={turnOn}>Turn on</button>
	{:else if kind === 'check-failed'}
		<button type="button" class="act quiet tool" onclick={oncheck}>Check again</button>
	{/if}
{/snippet}

{#snippet explanation(kind: NoticeKind)}
	{#if kind === 'problem'}
		<p role="alert">{problem}</p>
	{:else if kind === 'daemon'}
		<p>{daemon.explanation}</p>
		<div class="actions">
			<button type="button" onclick={reload}>Reload the page</button>
		</div>
	{:else if kind === 'as-of' && page.asOf !== null}
		{@const past = page.asOf}
		<p>
			This is the Delve as it stood when you finished review {past.review}
			{describeTimeAgo(past.submittedAt, page.now)}: version {summary.version}, with what you had
			marked as reviewed then, your comments and questions for the agent as they stood, and the
			agent’s notes and answers written by then. Its overview, section summaries and sorting are as
			they are today. Nothing can be changed here.
		</p>
		<div class="actions">
			{#if first?.kind !== 'as-of'}
				<a href={resolve('/diffs/[id]', { id: summary.id })}>Back to the current version</a>
			{/if}
			<a
				href={resolve('/diffs/[id]/reviews/[review]', {
					id: summary.id,
					review: String(past.review)
				})}
			>
				Read review {past.review}
			</a>
		</div>
	{:else if kind === 'newer' && check.kind === 'updated'}
		<p>
			It was updated to version {check.version} while this page was open, so what you see here, version
			{summary.version}, is out of date.
		</p>
		<div class="actions">
			<button
				type="button"
				aria-disabled={busy}
				onclick={() => {
					act(onshownewer);
				}}
			>
				Show the new version
			</button>
		</div>
	{:else if kind === 'closed' && summary.state.kind === 'closed'}
		<p>{summary.state.reason} You can still read it.</p>
		<div class="actions">
			<button
				type="button"
				aria-disabled={busy}
				onclick={() => {
					act(() => {
						onsetopen(true);
					});
				}}
			>
				Reopen this Delve
			</button>
		</div>
	{:else if kind === 'changed' && check.kind === 'changed'}
		<p>
			{check.reason}
			{check.files === 0
				? 'None of the changes this diff shows are different, so updating brings nothing new to review.'
				: `Update to see the ${countOf(check.files, 'file', 'files')} that changed as they are now. Lines you marked as reviewed stay marked, unless they or the lines close to them changed.`}
		</p>
		<div class="actions">
			<button
				type="button"
				aria-disabled={busy}
				onclick={() => {
					act(onupdate);
				}}
			>
				Update
			</button>
		</div>
	{:else if kind === 'nothing-left' && check.kind === 'nothing-left'}
		{@const next = check.next}
		<p>{check.reason}</p>
		<div class="actions">
			{#if next !== null}
				<button
					type="button"
					aria-disabled={busy}
					onclick={() => {
						act(() => {
							onopennext(next);
						});
					}}
				>
					{next.offer}
				</button>
			{/if}
			<button
				type="button"
				class={next === null ? '' : 'quiet'}
				aria-disabled={busy}
				onclick={() => {
					act(() => {
						onsetopen(false);
					});
				}}
			>
				Close this Delve
			</button>
		</div>
	{:else if kind === 'check-failed' && check.kind === 'failed'}
		<p>{check.message}</p>
		<div class="actions">
			<button
				type="button"
				onclick={() => {
					act(oncheck);
				}}
			>
				Check again
			</button>
		</div>
	{:else if kind === 'left-out'}
		<ul>
			{#each page.leftOut as reason (reason)}
				<li>{reason}</li>
			{/each}
		</ul>
	{/if}
{/snippet}

<style>
	.notices {
		flex: 0 1 auto;
		min-width: 0;
	}

	.short {
		display: flex;
		align-items: center;
		min-width: 0;
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		background: var(--color-background);
	}

	.short.attention {
		border-color: var(--color-attention-border);
		background: var(--color-attention-background);
	}

	.short.danger {
		border-color: var(--color-danger-border);
		background: var(--color-danger-background);
	}

	.words,
	.act {
		min-width: 0;
		padding: var(--space-2) var(--space-8);
		border: 0;
		border-radius: var(--radius-small);
		white-space: nowrap;
	}

	/* The one thing to do about it: a link's colour, so among the words it is seen to be a control. */
	.act,
	.act.quiet.tool {
		color: var(--color-accent);
		font-weight: var(--weight-semibold);
	}

	.act.quiet.tool:has(.clip) {
		max-width: 14rem;
	}

	.clip {
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.rest {
		flex: none;
		color: var(--color-muted);
	}

	.full {
		position: absolute;
		top: 100%;
		right: var(--space-24);
		z-index: 1;
		box-sizing: border-box;
		width: min(32rem, calc(100vw - var(--space-32)));
		max-height: calc(100vh - 5rem);
		overflow-y: auto;
		box-shadow: var(--shadow);
	}

	.full > :global(section) {
		padding: var(--space-12) var(--space-16);
	}

	.full > :global(section + section) {
		border-top: 1px solid var(--color-border);
	}

	.full :global(h2) {
		font-size: var(--size-body);
	}

	.full :global(p) {
		margin: 0;
	}

	ul {
		margin: 0;
		padding-left: var(--space-16);
	}

	@media (max-width: 48rem) {
		.full {
			right: var(--space-16);
		}
	}
</style>
