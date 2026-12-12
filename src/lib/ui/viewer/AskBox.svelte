<!--
	The one Ask box (DESIGN 7.2): opened from the menu under lines, or with
	`q` on a line. It asks about the lines, or, chosen in it, their whole file
	or their section, so the reviewer never picks a kind of request first. The
	two ready-made questions ask at once; anything else is typed. It says
	whether an agent is connected, so the reviewer knows the question goes to
	one now or waits to be copied as a prompt.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	import { MAX_QUESTION_LENGTH, READY_QUESTIONS } from '#lib/core/review/agent-request.ts';
	import { formatCount } from '#lib/core/viewer/words.ts';
	import type { AskDraft } from './comments.svelte.ts';
	import { revealAsKeyboardOpens } from './footer-scroll.ts';
	import { Said, wordsOf } from './said.ts';
	import { reveal } from './page-reveal.ts';
	import { reviewerMessage } from '#lib/core/reviewer-message.tiny.ts';

	type About = 'lines' | 'file' | 'section';

	let {
		draft,
		lines,
		section,
		connected,
		onask,
		onclose
	}: {
		/** What is being written, kept by the tab. */
		draft: AskDraft;
		/** The lines, in words: "After, lines 3–5". */
		lines: string;
		/** The title of the section the lines are read in, or undefined when they are in none. */
		section: string | undefined;
		connected: boolean;
		/** Asks; why it was not asked, or undefined once it is. */
		onask: (about: About, question: string) => Promise<Said | undefined>;
		onclose: () => void;
	} = $props();

	let asking = $state(false);
	let refused = $state.raw<Said>();
	const problem = $derived(wordsOf(refused));
	let input = $state<HTMLTextAreaElement>();
	let form = $state<HTMLFormElement>();
	const ids = $props.id();
	const over = $derived(Math.max(0, draft.text.length - MAX_QUESTION_LENGTH));
	const choices = $derived<readonly { value: About; label: string }[]>([
		{ value: 'lines', label: lines },
		{ value: 'file', label: 'The whole file' },
		...(section === undefined
			? []
			: [{ value: 'section' as const, label: `The section “${section}”` }])
	]);

	onMount(() => {
		if (form !== undefined) reveal(form);
		// Words kept from before go on where they were left; else the ready-made questions come first.
		if (draft.worthKeeping) input?.focus({ preventScroll: true });
		else
			form?.querySelector<HTMLButtonElement>('button[data-ready]')?.focus({ preventScroll: true });
	});

	async function ask(text: string): Promise<void> {
		if (asking) return;
		if (text.trim() === '' || text.length > MAX_QUESTION_LENGTH) {
			refused = new Said(
				reviewerMessage(
					text.trim() === ''
						? 'Write a question, or choose one of the ready-made ones.'
						: 'Shorten the question to ask it.'
				)
			);
			input?.focus();
			return;
		}
		asking = true;
		refused = await onask(draft.about, text);
		asking = false;
	}

	function onKey(event: KeyboardEvent): void {
		// With words written, only Discard throws them away.
		if (event.key === 'Escape' && !draft.worthKeeping) {
			event.preventDefault();
			event.stopPropagation();
			onclose();
		}
	}
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<form
	class="ask card reviewer-voice"
	aria-label="Ask the agent"
	data-writing-comment
	bind:this={form}
	onkeydown={onKey}
	onsubmit={(event) => {
		event.preventDefault();
		void ask(draft.text);
	}}
>
	<p class="where muted"><strong class="voice-name">You</strong> · Ask the agent</p>
	<fieldset>
		<legend class="label">About</legend>
		{#each choices as choice (choice.value)}
			<label class="tick">
				<input type="radio" name="{ids}-about" value={choice.value} bind:group={draft.about} />
				{choice.label}
			</label>
		{/each}
	</fieldset>
	<div class="actions">
		{#each READY_QUESTIONS as ready, r (r)}
			<button
				type="button"
				class="small"
				data-ready
				aria-disabled={asking}
				onclick={() => ask(ready)}
			>
				{ready.replace(/\.$/, '')}
			</button>
		{/each}
	</div>
	<label class="own">
		<span class="label">Or ask in your own words</span>
		<textarea
			rows="2"
			aria-describedby={over > 0 ? `${ids}-over` : undefined}
			bind:this={input}
			bind:value={draft.text}
			readonly={asking}
			use:revealAsKeyboardOpens={() => (form === undefined ? [] : [form])}></textarea>
	</label>
	{#if over > 0}
		<p class="problem" id="{ids}-over" role="status">
			{over === 1 ? '1 character' : `${formatCount(over)} characters`} too long: a question holds up to
			{formatCount(MAX_QUESTION_LENGTH)}.
		</p>
	{/if}
	{#if problem !== ''}<p class="problem" role="alert">{problem}</p>{/if}
	<p class="muted">
		{connected
			? 'Agent connected: it gets your question at once, and its answer appears here.'
			: 'No agent connected: your question waits here. Copy it as a prompt and paste it to your agent, or ask your agent to listen for your questions in diff delver and it gets them here.'}
	</p>
	<div class="actions">
		<button type="submit" class="primary" aria-disabled={asking}>
			{asking ? 'Asking…' : 'Ask'}
		</button>
		<button type="button" class="quiet" onclick={onclose}>
			{draft.worthKeeping ? 'Discard' : 'Cancel'}
		</button>
	</div>
</form>

<style>
	.ask {
		display: grid;
		gap: var(--space-8);
		max-width: var(--measure);
		margin: var(--space-8) var(--space-12);
		scroll-margin-block: var(--clear-top) var(--space-12);
		padding: var(--space-8) var(--space-12);
		font-family: var(--font-body);
		font-size: var(--size-body);
		line-height: 1.5;
	}

	p,
	.actions {
		margin: 0;
	}

	fieldset {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-4) var(--space-16);
		margin: 0;
		padding: 0;
		border: 0;
	}

	legend {
		float: left;
		margin-right: var(--space-8);
		padding: 0;
	}

	.own {
		display: grid;
		gap: var(--space-4);
	}
</style>
