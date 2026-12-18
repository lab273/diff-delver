<!-- Shared review row. Keep change totals visible and storage details one tap away. -->
<script lang="ts">
	import PullRequestBadge from '#lib/ui/PullRequestBadge.svelte';
	import { resolve } from '$app/paths';
	import { navigating } from '$app/state';
	import SyncSpinner from '#lib/ui/SyncSpinner.svelte';
	import type { DiffSummary } from '#lib/api/schemas.ts';
	import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
	import type { Timestamp } from '#lib/core/timestamp.tiny.ts';
	import { describeTimeAgo, possiblyStale } from '#lib/core/time-ago.ts';
	import DiffSize from '#lib/ui/DiffSize.svelte';
	import VisibleText from '#lib/ui/VisibleText.svelte';
	import ProgressBar from '#lib/ui/viewer/ProgressBar.svelte';
	import { hasUnsavedWords } from '#lib/ui/viewer/kept-comments.ts';

	let {
		diff,
		now,
		folder
	}: {
		diff: DiffSummary;
		now: Timestamp;
		/** Its repository's folder, when its name alone does not say which repository it is. */
		folder: AbsolutePath | undefined;
	} = $props();

	const opening = $derived(
		navigating.to?.route.id === '/diffs/[id]' && navigating.to.params?.id === diff.id
	);
	const stale = $derived(diff.state.kind !== 'closed' && possiblyStale(diff.lastActivityAt, now));
</script>

<div class="line">
	<a class="title" aria-busy={opening} href={resolve('/diffs/[id]', { id: diff.id })}>
		{diff.title}
	</a>
	{#if diff.state.kind === 'closed'}<span class="chip">Delve closed</span>{/if}
</div>
<p class="details muted">
	<span>
		{diff.repository}
		{#if folder !== undefined}
			<span class="folder">(<VisibleText text={folder} />)</span>
		{/if}
	</span>
	{#if diff.pullRequest !== null}
		<span class="pull">
			{#if diff.pullRequest.status !== null}
				<PullRequestBadge status={diff.pullRequest.status} />
			{/if}
			<a
				aria-label={diff.pullRequest.text}
				href={diff.pullRequest.address}
				target="_blank"
				rel="external noopener noreferrer"
			>
				GitHub <svg
					aria-hidden="true"
					width="12"
					height="12"
					viewBox="0 0 12 12"
					fill="none"
					stroke="currentColor"
					stroke-width="1.4"
				>
					<path d="M2 10 10 2M3 2h7v7" />
				</svg>
			</a>
		</span>
	{/if}
	<span class="activity">
		<span class:hidden={opening} class:stale>
			{#if stale}Possibly stale ·
			{/if}Last active {describeTimeAgo(diff.lastActivityAt, now)}
		</span>
		{#if opening}
			<span class="opening" role="status"><SyncSpinner /> Loading Delve…</span>
		{/if}
	</span>
</p>
<div class="progress">
	{#snippet size()}
		<span class="size">
			<span>{diff.size.files === 1 ? '1 file' : `${String(diff.size.files)} files`}</span>
			<DiffSize added={diff.size.added} removed={diff.size.removed} tests={diff.size.tests} />
		</span>
	{/snippet}
	{#if diff.binaryText !== null || diff.disk !== null}
		<details>
			<summary class="muted">{@render size()}</summary>
			<div class="extra muted">
				{#if diff.binaryText !== null}<span>{diff.binaryText}</span>{/if}
				{#if diff.disk !== null}<span title={diff.disk.inFull}>{diff.disk.text}</span>{/if}
			</div>
		</details>
	{:else}
		<span class="muted">{@render size()}</span>
	{/if}
	<p>{diff.progressText}</p>
	{#if diff.progress.reviewed > 0}
		<div class="meter">
			<ProgressBar
				tally={{ units: diff.progress.counted, reviewed: diff.progress.reviewed }}
				label="Reviewed: {diff.title}"
				text={diff.progressText}
			/>
		</div>
	{/if}
</div>
{#if hasUnsavedWords(diff.id)}
	<p class="unsaved">Unsaved draft. Open to resume.</p>
{/if}

<style>
	.pull {
		display: inline-flex;
		gap: var(--space-8);
		align-items: center;
	}
	.stale {
		color: var(--color-attention);
		font-weight: var(--weight-semibold);
	}
	summary {
		cursor: pointer;
	}
	.extra {
		display: grid;
		overflow-wrap: anywhere;
		margin-top: var(--space-4);
	}
	details[open] {
		flex-basis: 100%;
	}
	.line {
		display: flex;
		align-items: center;
		gap: var(--space-8);
	}

	.title {
		overflow-wrap: anywhere;
		font-weight: var(--weight-semibold);
	}

	.details {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-4) var(--space-12);
		margin: var(--space-4) 0 0;
	}

	.folder {
		overflow-wrap: anywhere;
	}

	/* Keep the timestamp's space so the list stays still while the link opens. */
	.activity {
		display: inline-grid;
	}
	.activity > span {
		grid-area: 1 / 1;
	}
	.hidden {
		visibility: hidden;
	}
	.opening {
		display: flex;
		align-items: center;
		gap: var(--space-4);
		color: var(--color-accent);
		font-weight: var(--weight-semibold);
	}

	/* Apart as in a Delve's bar, so "all tests" never reads on from "1 file". */
	.size {
		display: inline-flex;
		align-items: baseline;
		gap: var(--space-8);
	}

	.progress {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-4) var(--space-12);
		margin-top: var(--space-4);
	}

	.progress p {
		margin: 0;
	}

	.meter {
		flex: 1 1 5rem;
		max-width: 6rem;
	}

	.unsaved {
		margin: var(--space-4) 0 0;
	}

	.unsaved {
		color: var(--color-attention);
		font-weight: var(--weight-semibold);
	}
	@media (pointer: coarse) {
		.title {
			display: inline-flex;
			align-items: center;
			min-height: 2.75rem;
		}
	}
</style>
