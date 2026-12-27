<!-- Compact declaration counts shared by every level of the structural navigator. -->
<script lang="ts">
	import type { DeclarationRowView } from '#lib/api/schemas.ts';
	import { summaryOf } from './structure.ts';
	let { rows }: { rows: readonly DeclarationRowView[] } = $props();
	const counts = $derived(summaryOf(rows));
</script>

{#if rows.length}
	<span class="counts">
		{#if counts.type}<span class="added">
				{counts.type} new {counts.type === 1 ? 'type' : 'types'}
			</span>{/if}
		{#if counts.fn}<span class="added">
				{counts.fn} new {counts.fn === 1 ? 'function' : 'functions'}
			</span>{/if}
		{#if counts.other}<span class="added">
				{counts.other}
				{counts.type || counts.fn ? 'other ' : ''}{counts.other === 1 ? 'addition' : 'additions'}
			</span>{/if}
		{#if counts.edited}<span>{counts.edited} edited</span>{/if}
		{#if counts.renamed}<span>{counts.renamed} renamed</span>{/if}
		{#if counts.moved}<span>{counts.moved} moved</span>{/if}
		{#if counts.removed}<span class="removed">{counts.removed} removed</span>{/if}
	</span>
{/if}

<style>
	.counts {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-4) var(--space-12);
		font-size: var(--size-small);
		font-weight: var(--weight-regular);
		color: var(--color-text);
		font-variant-numeric: tabular-nums;
		margin-block: var(--space-4);
	}
	.added {
		color: var(--color-added);
		font-weight: var(--weight-semibold);
	}
	.removed {
		color: var(--color-removed);
	}
</style>
