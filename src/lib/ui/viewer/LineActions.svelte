<!--
	The three things a reviewer can do to code (DESIGN 8.1), as the small menu
	under lines offers them: Comment, Flag and Ask, each named for what it is
	on. Drawn by the menu under a line's number (`PartLines.svelte`) and the
	one under a row of Declarations changed (`Declarations.svelte`), which add
	what else they offer after them.
-->
<script lang="ts">
	let {
		words,
		active = false,
		onraise
	}: {
		/** What the buttons act on, in words: "After, line 4", "function total". */
		words: string;
		active?: boolean;
		onraise: (kind: 'comment' | 'flag' | 'ask') => void | Promise<void>;
	} = $props();
</script>

{#if active}
	<strong class="voice-name">Comment</strong>
{:else}
	<button
		type="button"
		class="small"
		data-raise="comment"
		aria-label="Comment on {words}"
		onclick={() => {
			void onraise('comment');
		}}
	>
		Comment
	</button>
{/if}
<button
	type="button"
	class="small quiet tool"
	data-raise="flag"
	aria-label="Flag {words} to look at again"
	onclick={() => {
		void onraise('flag');
	}}
>
	Flag
</button>
<button
	type="button"
	class="small quiet tool"
	data-raise="ask"
	aria-label="Ask the agent about {words}"
	onclick={() => {
		void onraise('ask');
	}}
>
	Ask
</button>
