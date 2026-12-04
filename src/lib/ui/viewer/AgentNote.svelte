<!--
	One agent note (DESIGN 5), drawn under the last of its lines: marked as the
	agent's, with its label, its lines and the agent's words, rendered through
	the sanitiser as all agent text is. It is drawn quieter than the reviewer's
	own comments and flags, since it comes after their reading.

	While the Delve is open, a browser that may write the draft can dismiss it
	with one press (the dock brings dismissed notes back), or
	promote it into the review: a comment of the reviewer's own on the same
	lines, quoting the agent's words, which they can then edit. On a closed
	Delve it is only read.
-->
<script lang="ts">
	import type { AgentNoteView } from '#lib/api/schemas.ts';
	import { noteLabelWords } from '#lib/core/review/agent-note.ts';
	import { describeCommentLines } from '#lib/core/review/draft-comment.ts';
	import AgentMarkdown from './AgentMarkdown.svelte';
	import { wordsOf, type Said } from './said.ts';

	let {
		note,
		explain = false,
		act,
		ondismiss,
		onpromote
	}: {
		note: AgentNoteView;
		/** Says what a note is, as on the first one that waits. */
		explain?: boolean;
		/** Whether it can be dismissed or promoted here: the Delve is open, and this browser may write the draft. */
		act: boolean;
		/** Dismisses it; why it was refused, or undefined. */
		ondismiss: () => Promise<Said | undefined>;
		/** Promotes it into the draft; why it was refused, or undefined. */
		onpromote: () => Promise<Said | undefined>;
	} = $props();

	const lines = $derived(describeCommentLines(note.anchor));
	const label = $derived(noteLabelWords(note.label));
	let busy = $state(false);
	let refused = $state.raw<Said>();
	const problem = $derived(wordsOf(refused));

	async function run(action: () => Promise<Said | undefined>): Promise<void> {
		if (busy) return;
		busy = true;
		refused = await action();
		busy = false;
	}
</script>

<article
	class="note card agent-voice"
	tabindex="-1"
	data-agent-note={note.id}
	aria-label="Agent note on {lines}: {label}"
>
	<p class="where muted">
		<strong class="voice-name">Agent</strong>
		<span class="chip">{label}</span>
		<span>{lines}</span>
	</p>
	<AgentMarkdown markdown={note.text} />
	{#if explain}
		<p class="explain muted">
			A pointer from the agent. It is not in your review unless you promote it.
		</p>
	{/if}
	{#if problem !== ''}<p class="problem" role="alert">{problem}</p>{/if}
	{#if act}
		<p class="actions">
			<button
				type="button"
				class="small"
				disabled={busy}
				aria-label="Promote the agent note on {lines}, {note.label}, to your review"
				onclick={() => run(onpromote)}
			>
				Promote to review
			</button>
			<button
				type="button"
				class="small quiet"
				disabled={busy}
				aria-label="Dismiss the agent note on {lines}, {note.label}"
				onclick={() => run(ondismiss)}
			>
				Dismiss
			</button>
		</p>
	{/if}
</article>

<style>
	.explain {
		margin: 0;
		font-size: var(--size-small);
	}

	.note {
		max-width: var(--measure);
		margin: var(--space-8) var(--space-12);
		padding: var(--space-8) var(--space-12);
		font-family: var(--font-body);
		font-size: var(--size-body);
		line-height: 1.5;
		scroll-margin-top: var(--clear-top);
	}

	p {
		margin: 0;
	}

	.where {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0 var(--space-8);
		font-size: var(--size-small);
	}

	.note :global(.agent-prose) {
		margin-block: var(--space-4) 0;
	}

	.problem,
	.actions {
		margin-top: var(--space-8);
	}
</style>
