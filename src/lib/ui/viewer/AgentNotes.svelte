<!--
	The agent's notes on the version shown, in the dock and apart from the
	reviewer's own comments: how many wait and how many were dismissed, and the
	way to bring dismissed ones back. They are drawn at their lines, where View
	(and `a`) hides or shows them all. Drawn only when the agent left notes on
	this version; else it says what there is of an earlier version's.
-->
<script lang="ts">
	import { revealInFooter } from './footer-scroll.ts';
	import { countOf } from '#lib/core/viewer/words.ts';

	let {
		waiting,
		dismissed,
		earlier,
		act,
		onrestore
	}: {
		/** Notes neither dismissed nor promoted. */
		waiting: number;
		dismissed: number;
		/** On a version with no notes, what to say of an earlier version's. */
		earlier: string | null;
		/** Whether dismissed notes can be brought back here: the Delve is open, and this browser may write. */
		act: boolean;
		/** Brings dismissed notes back; what went wrong, in words, or undefined. */
		onrestore: () => Promise<string | undefined>;
	} = $props();

	let problem = $state('');
	let busy = $state(false);
	let heading = $state<HTMLElement>();
</script>

<section class="notes" aria-label="Agent notes">
	<h3 tabindex="-1" bind:this={heading}>Agent notes</h3>
	<p>
		{#if waiting + dismissed === 0 && earlier !== null}
			{earlier}
		{:else}
			{waiting === 0 ? 'None waiting' : `${countOf(waiting, 'note', 'notes')} waiting`}{dismissed >
			0
				? `, ${String(dismissed)} dismissed`
				: ''}. <span class="muted">None goes in your review unless you promote it.</span>
		{/if}
	</p>
	{#if act && dismissed > 0}
		<p class="actions">
			<button
				type="button"
				class="small"
				disabled={busy}
				onclick={async () => {
					busy = true;
					problem = (await onrestore()) ?? '';
					busy = false;
					// The button goes once nothing is dismissed: the heading above it takes the keyboard.
					if (problem === '' && heading !== undefined) {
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

	.problem,
	.actions {
		margin-top: var(--space-8);
	}
</style>
