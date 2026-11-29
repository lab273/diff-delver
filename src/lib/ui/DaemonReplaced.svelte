<!--
	Says, in place, when the daemon answering this page now runs another version
	than the one that served it, or no longer lets it in (`daemon-watch.svelte.ts`).
	The page's scripts are the old version's, so it offers to reload; reloading
	asks first, as leaving does, when words typed are not saved
	(`kept-comments.ts`).
-->
<script lang="ts">
	import type { DaemonWatch } from './daemon-watch.svelte.ts';
	import Notice from './Notice.svelte';

	let { daemon }: { daemon: DaemonWatch } = $props();
</script>

{#if daemon.state !== 'same'}
	<Notice heading={daemon.heading}>
		<p>{daemon.explanation}</p>
		{#snippet actions()}
			<button
				type="button"
				onclick={() => {
					location.reload();
				}}
			>
				Reload the page
			</button>
		{/snippet}
	</Notice>
{/if}
