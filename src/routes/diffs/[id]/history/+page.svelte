<!--
	A Delve's history (DESIGN 6.4): its versions and finished reviews in the
	order they happened. Each version says when it arrived and what it brought;
	each review when it was finished and on which version, what it held, how far
	the review had got, how it was handed over and where its comments stand
	today, with the way to read it and to see the Delve as it stood then. Each
	earlier version, and each review finished on one, offers Compare with now:
	the Delve as it is, showing the changes since it (DESIGN 6.5).
-->
<script lang="ts">
	import { resolve } from '$app/paths';
	import { describeApiError } from '#lib/api/client.ts';
	import { describeUnitProgress } from '#lib/core/reports/describe-report.ts';
	import { describeExactTime } from '#lib/core/history/history-words.ts';
	import { describeTimeAgo } from '#lib/core/time-ago.ts';
	import ReviewAccess from '#lib/ui/ReviewAccess.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head>
	<title>
		{data.history.ok ? `History of ${data.history.value.title}` : 'History'} – diff delver
	</title>
</svelte:head>

{#if !data.history.ok}
	<h1 tabindex="-1">History</h1>
	{#if !data.canReview}
		<ReviewAccess diff={data.id} what="comments" />
	{:else}
		<p>{describeApiError(data.history.error)}</p>
	{/if}
	<p><a href={resolve('/diffs/[id]', { id: data.id })}>Back to the Delve</a></p>
{:else}
	{@const history = data.history.value}
	<h1 tabindex="-1">History of {history.title}</h1>
	<p class="lead muted">
		Versions and finished reviews, oldest first.
		<a href={resolve('/diffs/[id]', { id: data.id })}>Back to the Delve</a>
	</p>
	<ol class="timeline bare" aria-label="Versions and reviews">
		{#each history.entries as entry (entry.kind === 'version' ? `v${entry.version}` : `r${entry.review.number}`)}
			{#if entry.kind === 'version'}
				<li class="version" aria-labelledby="version-{entry.version}">
					<h2 id="version-{entry.version}">
						Version {entry.version}{entry.version === history.version ? ', the current one' : ''}
					</h2>
					<p class="muted">
						Arrived {describeTimeAgo(entry.arrivedAt, history.now)}
						<span>({describeExactTime(entry.arrivedAt)})</span>
					</p>
					<p>{entry.text}</p>
					{#if entry.version < history.version}
						<p class="links">
							<a
								href="{resolve('/diffs/[id]', { id: data.id })}?since=version-{entry.version}"
								aria-label="Compare with now: the changes since version {entry.version}"
							>
								Compare with now
							</a>
						</p>
					{/if}
				</li>
			{:else}
				{@const review = entry.review}
				<li class="review" aria-labelledby="review-{review.number}">
					<h2 id="review-{review.number}">Review {review.number}</h2>
					<p class="muted">
						Finished {describeTimeAgo(review.submittedAt, history.now)} on version {review.version}
						<span>({describeExactTime(review.submittedAt)})</span>
					</p>
					<p>
						Held {entry.held}.
						{describeUnitProgress(review.progress)} then.
					</p>
					{#if entry.today !== null}
						<p>{entry.today}.</p>
					{/if}
					{#if entry.deliveries.length > 0}
						<ul class="deliveries" aria-label="How review {review.number} was handed over">
							{#each entry.deliveries as delivery (delivery)}
								<li>{delivery}</li>
							{/each}
						</ul>
					{/if}
					<p class="links">
						<a
							href={resolve('/diffs/[id]/reviews/[review]', {
								id: data.id,
								review: String(review.number)
							})}
						>
							Read review {review.number}
						</a>
						<a href="{resolve('/diffs/[id]', { id: data.id })}?review={review.number}">
							See the Delve as of review {review.number}
						</a>
						{#if review.version < history.version}
							<a
								href="{resolve('/diffs/[id]', { id: data.id })}?since=review-{review.number}"
								aria-label="Compare with now: the changes since review {review.number}"
							>
								Compare with now
							</a>
						{/if}
					</p>
				</li>
			{/if}
		{/each}
	</ol>
	{#if !history.entries.some((e) => e.kind === 'review')}
		<p>
			No review is finished yet. When you finish one with “Finish and copy” on the Delve’s page, it
			is listed here.
		</p>
	{/if}
{/if}

<style>
	.lead {
		margin-bottom: var(--space-16);
	}

	.timeline {
		padding-left: var(--space-16);
		border-left: 2px solid var(--color-border);
		max-width: var(--measure);
	}

	.timeline > li {
		position: relative;
		margin: 0 0 var(--space-24);
		padding-left: var(--space-12);
	}

	.timeline > li::before {
		content: '';
		position: absolute;
		left: calc(-1 * var(--space-16) - 6px);
		top: 0.45rem;
		width: 10px;
		height: 10px;
		border-radius: var(--radius-round);
		background: var(--color-border);
	}

	.timeline > li.review::before {
		background: var(--color-accent);
	}

	h2 {
		margin: 0;
	}

	p {
		margin: var(--space-4) 0;
	}

	.deliveries {
		margin: var(--space-4) 0;
		padding-left: var(--space-16);
	}

	.links {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-4) var(--space-16);
	}
</style>
