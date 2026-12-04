<!--
	The agent's notes on the version shown, in the dock and apart from the
	reviewer's own comments: how many wait, how many were dismissed and how many
	promoted, and the way to bring dismissed ones back. They are drawn at their
	lines, where View (and `a`) hides or shows them all. It also says how many
	notes an earlier version holds that were not carried to this one, since
	their code changed: often the code a note was right about.
-->
<script lang="ts">
	import { revealInFooter } from './footer-scroll.ts';
	import { countOf } from '#lib/core/viewer/words.ts';
	import { wordsOf, type Said } from './said.ts';

	let {
		waiting,
		dismissed,
		promoted,
		earlier,
		act,
		onrestore
	}: {
		/** Notes neither dismissed nor promoted. */
		waiting: number;
		dismissed: number;
		/** Promoted into a review: comments of the reviewer's by now. */
		promoted: number;
		/** What to say of notes on an earlier version that were not carried to this one, or null. */
		earlier: string | null;
		/** Whether dismissed notes can be brought back here: the Delve is open, and this browser may write. */
		act: boolean;
		/** Brings dismissed notes back; why it was refused, or undefined. */
		onrestore: () => Promise<Said | undefined>;
	} = $props();

	let refused = $state.raw<Said>();
	const problem = $derived(wordsOf(refused));
	let busy = $state(false);
	let heading = $state<HTMLElement>();
</script>

<section class="notes" aria-label="Agent notes">
	<h3 tabindex="-1" bind:this={heading}>Agent notes</h3>
	{#if waiting + dismissed + promoted > 0}
		<p>
			{waiting === 0 ? 'None waiting' : `${countOf(waiting, 'note', 'notes')} waiting`}{dismissed >
			0
				? `, ${String(dismissed)} dismissed`
				: ''}{promoted > 0 ? `, ${String(promoted)} promoted` : ''}.
			<span class="muted">None goes in your review unless you promote it.</span>
		</p>
	{/if}
	{#if earlier !== null}<p class="earlier">{earlier}</p>{/if}
	{#if act && dismissed > 0}
		<p class="actions">
			<button
				type="button"
				class="small"
				disabled={busy}
				onclick={async () => {
					busy = true;
					refused = await onrestore();
					busy = false;
					// The button goes once nothing is dismissed: the heading above it takes the keyboard.
					if (refused === undefined && heading !== undefined) {
						heading.focus({ preventScroll: true });
						revealInFooter(heading);
					}
				}}
			>
				Bring back dismissed notes
			</button>
		</p>
	{/if}
	{#if problem !== ''}<p class="problem" role="alert">{problem}</p>{/if}
</section>

<style>
	.notes {
		margin-block: var(--space-12);
	}

	p {
		margin: 0;
		max-width: var(--measure);
	}

	p + .earlier,
	.problem,
	.actions {
		margin-top: var(--space-8);
	}
</style>
