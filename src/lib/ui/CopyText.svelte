<!--
	Text to copy, shown exactly as it will be pasted, with a button that copies
	it: a command, an entry for a settings file, a sentence. It comes from the
	machine or the repository (folders, a Delve's title), so it is drawn as text
	with what cannot be seen written out (`VisibleText`), line by line, since a
	line break in it is meant; what is copied is the text itself.
-->
<script lang="ts">
	import type { TextToCopy } from '#lib/core/agent-setup/text-to-copy.tiny.ts';
	import VisibleText from '#lib/ui/VisibleText.svelte';

	let {
		text,
		label,
		copied
	}: {
		text: TextToCopy;
		/** The button's words: "Copy the command". */
		label: string;
		/** What is said once it is copied: where to paste it. */
		copied: string;
	} = $props();
	let status = $state('');
	const lines = $derived(text.split('\n'));

	async function copy(): Promise<void> {
		try {
			await navigator.clipboard.writeText(text);
			status = copied;
		} catch {
			status = 'Could not copy: select the text and copy it yourself.';
		}
	}
</script>

<div class="copy card">
	<pre><code
			>{#each lines as line, i (i)}{i > 0 ? '\n' : ''}<VisibleText text={line} />{/each}</code
		></pre>
	<button type="button" class="small" onclick={copy}>{label}</button>
</div>
<p class="status muted" role="status">{status}</p>

<style>
	.copy {
		display: flex;
		align-items: flex-start;
		justify-content: space-between;
		gap: var(--space-16);
		padding: var(--space-8) var(--space-8) var(--space-8) var(--space-12);
		background: var(--color-subtle);
	}

	pre {
		min-width: 0;
		margin: 0;
		padding: var(--space-2) 0;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	button {
		flex: none;
	}

	.status {
		margin: var(--space-4) 0 0;
	}

	/* Nothing said yet: it takes no room, and stays on the page to be said into. */
	.status:empty {
		margin: 0;
	}
</style>
