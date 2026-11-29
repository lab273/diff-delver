<!--
	The keyboard shortcuts, listed: each a faster way to a control the page also
	shows. Escape or Close puts it away and focus goes back where it was.
-->
<script lang="ts">
	import { SHORTCUT_PURPOSES, SHORTCUTS } from './keys.ts';

	let { open = $bindable(false) }: { open?: boolean } = $props();

	let dialog: HTMLDialogElement | undefined = $state();
	let heading: HTMLHeadingElement | undefined = $state();

	$effect(() => {
		if (dialog === undefined) return;
		if (open && !dialog.open) {
			dialog.showModal();
			// Not Close, at the foot: taking the focus there would scroll the first keys out of sight.
			heading?.focus();
			dialog.scrollTop = 0;
		} else if (!open && dialog.open) dialog.close();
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
	<h2 id="shortcuts-heading" tabindex="-1" bind:this={heading}>Keyboard shortcuts</h2>
	<p class="muted">
		Each does what a button on the page does. They work anywhere on the page except while you type,
		and act on the file and line you are on: click a line to be on it.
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
							<dd>Move to the next control, as everywhere</dd>
						</div>
					{/if}
				</dl>
			</section>
		{/each}
	</div>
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
		width: min(72rem, calc(100% - var(--space-32)));
	}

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
