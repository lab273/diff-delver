<!-- The state GitHub last reported, separate from whether the Delve is open. -->
<script lang="ts">
	import type { PullRequestStatus } from '#lib/core/github/pull-request.ts';
	let { status }: { status: PullRequestStatus } = $props();
	const labels = { draft: 'Draft', open: 'Open', closed: 'Closed', merged: 'Merged' };
</script>

<span class="pull-status {status}" title="Pull request on GitHub">
	<svg
		width="16"
		height="16"
		viewBox="0 0 16 16"
		aria-hidden="true"
		fill="none"
		stroke="currentColor"
		stroke-width="1.5"
		stroke-linecap="round"
		stroke-linejoin="round"
	>
		<circle cx="3.5" cy="3" r="1.75" />
		<circle cx="3.5" cy="13" r="1.75" />
		<path d="M3.5 5v6" />
		{#if status === 'merged'}
			<circle cx="12.5" cy="10" r="1.75" />
			<path d="M3.5 5c0 3 3 5 7 5" />
		{:else}
			<circle cx="12.5" cy="13" r="1.75" />
			{#if status === 'open'}
				<path d="M12.5 11V5a2 2 0 0 0-2-2H8m2-2L8 3l2 2" />
			{:else if status === 'closed'}
				<path d="M12.5 11V9M10 1.5l5 5m0-5-5 5" />
			{:else}
				<path d="M12.5 2v.25m0 3v.25m0 3v.25" />
			{/if}
		{/if}
	</svg>
	{labels[status]}
</span>
