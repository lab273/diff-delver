<!--
	The keyboard shortcuts, listed: each a faster way to a control the page also
	shows. Escape or Close puts it away and focus goes back where it was.
-->
<script lang="ts">
	import { SHORTCUTS } from './keys.ts';

	let { open = $bindable(false) }: { open?: boolean } = $props();

	let dialog: HTMLDialogElement | undefined = $state();

	$effect(() => {
		if (dialog === undefined) return;
		if (open && !dialog.open) dialog.showModal();
		else if (!open && dialog.open) dialog.close();
	});
</script>

<dialog
	bind:this={dialog}
	aria-labelledby="shortcuts-heading"
	oncancel={() => {
		// Escape: put away at once, not when the close event comes a moment later, so
		// a key pressed straight after works on the page.
		open = false;
	}}
	onclose={() => {
		open = false;
	}}
>
	<h2 id="shortcuts-heading">Keyboard shortcuts</h2>
	<p>
		Each does what a button on the page does. They work anywhere on the page except while you type
		in a field, and act on the file and line you are on: click a line to be on it.
	</p>
	<dl>
		{#each SHORTCUTS as shortcut (shortcut.action)}
			<div>
				<dt>
					{#each [...shortcut.keys, ...(shortcut.chords ?? [])] as key, i (key)}{#if i > 0}<span
								class="or"
							>
								or
							</span>{/if}<kbd>
							{key}
						</kbd>{/each}
				</dt>
				<dd>{shortcut.does}</dd>
			</div>
		{/each}
		<div>
			<dt><kbd>Tab</kbd></dt>
			<dd>Move to the next control, as everywhere</dd>
		</div>
	</dl>
	<div class="actions">
		<button
			type="button"
			onclick={() => {
				open = false;
			}}
		>
			Close
		</button>
	</div>
</dialog>

<style>
	dialog {
		max-width: 34rem;
	}

	dl {
		margin: 0;
		display: grid;
		gap: var(--space-4);
	}

	dl > div {
		display: grid;
		grid-template-columns: 8.5rem 1fr;
		gap: var(--space-12);
		align-items: baseline;
	}

	dt {
		text-align: right;
	}

	dd {
		margin: 0;
	}

	.or {
		color: var(--color-muted);
	}
</style>
