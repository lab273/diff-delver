<!--
	One Delve as a list shows it: its title, a link to it, whether it is open,
	its repository (with its folder, when another repository has the same name),
	for a pull request's Delve a link to the pull request on GitHub (not in the
	panel, whose links are all to other Delves),
	when it was last active, its size with its tests apart and its binary
	files, what it takes on disk once measured, with what it shares on hover,
	how far its review has
	got, and whether something being written on it in this tab, a comment or the
	overall review, is not saved yet.
	The list of Delves and the panel on a Delve's page both draw this, so a Delve
	is described in one way.
-->
<script lang="ts">
	import PullRequestBadge from '#lib/ui/PullRequestBadge.svelte';
	import { resolve } from '$app/paths';
	import type { DiffSummary } from '#lib/api/schemas.ts';
	import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
	import type { Timestamp } from '#lib/core/timestamp.tiny.ts';
	import { describeTimeAgo } from '#lib/core/time-ago.ts';
	import DiffSize from '#lib/ui/DiffSize.svelte';
	import VisibleText from '#lib/ui/VisibleText.svelte';
	import ProgressBar from '#lib/ui/viewer/ProgressBar.svelte';
	import { hasUnsavedWords } from '#lib/ui/viewer/kept-comments.ts';

	let {
		diff,
		now,
		folder,
		pullRequestLink = true
	}: {
		diff: DiffSummary;
		now: Timestamp;
		/** Its repository's folder, when its name alone does not say which repository it is. */
		folder: AbsolutePath | undefined;
		/** Whether a pull request's Delve shows its link to GitHub. */
		pullRequestLink?: boolean;
	} = $props();
</script>

<div class="line">
	<a class="title" href={resolve('/diffs/[id]', { id: diff.id })}>{diff.title}</a>
	{#if diff.state.kind === 'closed'}<span class="chip">Closed</span>{/if}
</div>
<p class="details muted">
	<span>
		{diff.repository}
		{#if folder !== undefined}
			<span class="folder">(<VisibleText text={folder} />)</span>
		{/if}
	</span>
	{#if pullRequestLink && diff.pullRequest !== null}
		{#if diff.pullRequest.status !== null}
			<PullRequestBadge status={diff.pullRequest.status} />
		{/if}
		<span>
			<a href={diff.pullRequest.address} target="_blank" rel="external noopener noreferrer">
				{diff.pullRequest.text}
			</a>
		</span>
	{/if}
	<span>Last active {describeTimeAgo(diff.lastActivityAt, now)}</span>
	<span class="size">
		<span>{diff.size.files === 1 ? '1 file' : `${String(diff.size.files)} files`}</span>
		<DiffSize added={diff.size.added} removed={diff.size.removed} tests={diff.size.tests} />
	</span>
	{#if diff.binaryText !== null}
		<span>{diff.binaryText}</span>
	{/if}
	{#if diff.disk !== null}
		<span title={diff.disk.inFull}>{diff.disk.text}</span>
	{/if}
</p>
<div class="progress">
	<p>{diff.progressText}</p>
	{#if diff.progress.counted > 0}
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
		gap: 0 var(--space-12);
		margin: var(--space-2) 0 0;
	}

	.folder {
		overflow-wrap: anywhere;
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
		max-width: 10rem;
	}

	.unsaved {
		margin: var(--space-2) 0 0;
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
