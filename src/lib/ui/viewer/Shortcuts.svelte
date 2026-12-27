<!--
	The keyboard shortcuts, listed: each a faster way to a control the page also
	shows. Escape or Close puts it away and focus goes back where it was.
-->
<script lang="ts">
	import Modal from '#lib/ui/Modal.svelte';
	import { SHORTCUT_PURPOSES, SHORTCUTS } from './keys.ts';

	let { open = $bindable(false) }: { open?: boolean } = $props();
</script>

<Modal bind:open title="Keyboard shortcuts" size="wide">
	<p class="muted">
		Click a line to select it. Use ↑ or ↓ to move and Shift to extend the selection. Shortcuts pause
		while typing.
	</p>
	<div class="purposes">
		{#each SHORTCUT_PURPOSES as { purpose, heading: named } (purpose)}
			<section aria-labelledby="shortcuts-{purpose}">
				<h3 id="shortcuts-{purpose}">{named}</h3>
				<dl>
					{#each SHORTCUTS.filter((s) => s.purpose === purpose) as shortcut (shortcut.action)}
						<div>
							<dt>
								{#each [...shortcut.keys, ...(shortcut.chords ?? [])] as key, i (key)}{#if i > 0}<span
											class="muted"
										>
											or
										</span>{/if}<kbd>{key}</kbd>{/each}
							</dt>
							<dd>{shortcut.does}</dd>
						</div>
					{/each}
					{#if purpose === 'read'}
						<div>
							<dt><kbd>Tab</kbd></dt>
							<dd>Next control</dd>
						</div>
					{/if}
				</dl>
			</section>
		{/each}
	</div>
</Modal>

<style>
	.purposes {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(min(22rem, 100%), 1fr));
		gap: var(--space-16) var(--space-32);
		margin-top: var(--space-16);
	}

	h3 {
		margin-bottom: var(--space-8);
	}

	dl {
		margin: 0;
		display: grid;
		gap: var(--space-4);
	}

	dl > div {
		display: grid;
		grid-template-columns: 4rem 1fr;
		gap: var(--space-12);
		align-items: baseline;
	}

	dt {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0 var(--space-4);
	}

	dd {
		margin: 0;
	}
</style>
