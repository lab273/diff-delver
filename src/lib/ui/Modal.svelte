<!--
	Native dialogs own the focus trap, the backdrop and which layer receives Escape.
	Browsing keeps Close in the header. Decisions put Cancel first in the footer.
	The code views supply named return controls and their own scrolling regions.
-->
<script lang="ts">
	import { untrack, type Snippet } from 'svelte';

	let {
		open = $bindable(true),
		dialog = $bindable(),
		heading = $bindable(),
		title,
		size = 'normal',
		description,
		busy,
		tools,
		returns,
		actions,
		dismiss = actions ? 'Cancel' : 'Close',
		children,
		oncancel,
		onclosed,
		onshow
	}: {
		open?: boolean;
		dialog?: HTMLDialogElement | undefined;
		heading?: HTMLHeadingElement | undefined;
		title: string | Snippet;
		size?: 'compact' | 'normal' | 'wide' | 'reader' | 'sheet';
		description?: string;
		busy?: boolean;
		tools?: Snippet;
		returns?: Snippet;
		actions?: Snippet | undefined;
		dismiss?: string;
		children: Snippet;
		oncancel?: (event: Event) => void;
		onclosed?: (opener: Element | null) => void;
		onshow?: (element: HTMLDialogElement) => void;
	} = $props();

	const id = $props.id();
	let opener: Element | null = null;
	let body: HTMLDivElement | undefined = $state();
	let cancel: HTMLButtonElement | undefined = $state();

	$effect(() => {
		const panel = dialog;
		if (!panel || open === panel.open) return;
		if (!open) {
			panel.close();
			return;
		}
		opener = document.activeElement;
		panel.showModal();
		untrack(() => {
			if (body) body.scrollTop = 0;
			// Forms can focus their field in onshow. Confirmations start on Cancel.
			if (!returns) (cancel ?? heading)?.focus();
			onshow?.(panel);
		});
	});

	function dismissDialog(): void {
		if (!dialog?.open) return;
		if (Reflect.has(dialog, 'requestClose')) dialog.requestClose();
		else if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close();
	}

	// Older browsers target the top dialog itself for a click on its backdrop.
	// Both ends must be outside, so selecting text or dragging out never dismisses it.
	function backdrop(panel: HTMLDialogElement): { destroy: () => void } | undefined {
		if (Reflect.has(panel, 'closedBy')) return;
		function outside(event: MouseEvent): boolean {
			if (event.target !== panel) return false;
			const box = panel.getBoundingClientRect();
			return (
				event.clientX < box.left ||
				event.clientX >= box.right ||
				event.clientY < box.top ||
				event.clientY >= box.bottom
			);
		}
		let startedOutside = false;
		function start(event: PointerEvent): void {
			startedOutside = event.isPrimary && event.button === 0 && outside(event);
		}
		function click(event: MouseEvent): void {
			const dismiss = startedOutside && outside(event);
			startedOutside = false;
			if (dismiss) dismissDialog();
		}
		panel.addEventListener('pointerdown', start);
		panel.addEventListener('click', click);
		return {
			destroy() {
				panel.removeEventListener('pointerdown', start);
				panel.removeEventListener('click', click);
			}
		};
	}
</script>

<dialog
	bind:this={dialog}
	use:backdrop
	closedby="any"
	class={size}
	aria-labelledby={id}
	aria-describedby={description}
	aria-busy={busy}
	oncancel={(event) => {
		if (oncancel) oncancel(event);
		else open = false;
	}}
	onclose={(event) => {
		// A queued close from an earlier opening must not dismiss a reopened dialog.
		if (event.currentTarget.open) return;
		open = false;
		onclosed?.(opener);
	}}
>
	<header>
		<h2 {id} bind:this={heading} tabindex="-1">
			{#if typeof title === 'string'}{title}{:else}{@render title()}{/if}
		</h2>
		{#if returns}
			<div class="returns">{@render returns()}</div>
		{:else if !actions}
			{@render tools?.()}
			<button type="button" class="quiet tool" onclick={dismissDialog}>{dismiss}</button>
		{/if}
	</header>
	{#if size === 'reader' || size === 'sheet'}
		{@render children()}
	{:else}
		<div class="body" bind:this={body}>{@render children()}</div>
	{/if}
	{#if actions}
		<footer>
			{#if !returns}
				<button type="button" class="quiet tool" bind:this={cancel} onclick={dismissDialog}>
					{dismiss}
				</button>
			{/if}
			{@render actions()}
		</footer>
	{/if}
</dialog>

<style>
	dialog {
		width: min(38rem, calc(100% - var(--space-32)));
		max-height: calc(100dvh - var(--space-32));
		padding: 0;
		overflow-wrap: anywhere;
	}
	dialog[open] {
		display: flex;
		flex-direction: column;
	}
	.compact {
		width: min(32rem, calc(100% - var(--space-32)));
	}
	.wide {
		width: min(72rem, calc(100% - var(--space-32)));
	}
	.reader {
		width: min(80rem, calc(100% - var(--space-32)));
	}
	.sheet {
		width: min(48rem, calc(100% - var(--space-32)));
	}
	header,
	footer,
	.returns {
		display: flex;
		flex: none;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-8);
	}
	header,
	footer {
		padding: var(--space-12) var(--space-16);
	}
	header {
		border-bottom: 1px solid var(--color-border);
	}
	h2 {
		flex: 1;
		margin: 0 auto 0 0;
		min-width: 0;
	}
	h2:focus {
		outline: none;
	}
	.reader h2,
	.sheet h2 {
		flex: 1 1 auto;
		font-size: var(--size-body);
	}
	.returns {
		margin-left: auto;
		max-width: 100%;
	}
	.body {
		overflow: auto;
		overscroll-behavior: contain;
		padding: var(--space-16);
	}
	footer {
		justify-content: flex-end;
		border-top: 1px solid var(--color-border);
	}
	.sheet footer {
		flex-wrap: nowrap;
	}
	.sheet footer :global(button) {
		min-width: 0;
		overflow-wrap: anywhere;
	}
	@media (pointer: coarse), (max-width: 40rem) {
		header :global(button),
		footer :global(button) {
			min-height: 2.75rem;
		}
	}
	@media (max-width: 40rem) {
		.sheet footer :global(button) {
			flex: 1;
		}
		.sheet {
			width: 100%;
			max-width: 100%;
			max-height: 60vh;
			margin: auto 0 0;
			border-bottom-left-radius: 0;
			border-bottom-right-radius: 0;
		}
	}
</style>
