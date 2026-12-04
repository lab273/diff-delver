<!--
	Opening the page being read on another device of the person's tailnet
	(DESIGN 9.2, "Where the address is shown"), from what the header or a
	Delve's bar says of the tailnet, the list of Delves and a Delve's More
	menu while diff delver is on for the tailnet, drawn once by the layout and
	opened through its watch (`tailnetWatch().dialogOpen`): a small dialog
	with the page's address there, written out to type on the other device,
	and a button that copies it. The address never holds an entry code
	(`page-on-tailnet.ts`): the tailnet needs none. While it is starting there,
	the dialog says so, and shows the address once the watch reads that it
	serves; while it is on but cannot serve there, it says so and why instead.
-->
<script lang="ts">
	import { page } from '$app/state';
	import { textToCopy } from '#lib/core/agent-setup/text-to-copy.tiny.ts';
	import { pageOnTailnet } from '#lib/core/tailscale/page-on-tailnet.ts';
	import {
		ADDRESS_ONCE_SERVING,
		NOT_ON_YOUR_TAILNET,
		STARTING_ON_YOUR_TAILNET,
		WHO_CAN_REACH
	} from '#lib/core/tailscale/tailnet-state.ts';
	import CopyText from './CopyText.svelte';
	import { tailnetWatch } from './tailnet-watch.svelte.ts';

	const tailnet = tailnetWatch();

	let dialog: HTMLDialogElement | undefined = $state();
	let heading: HTMLHeadingElement | undefined = $state();

	$effect(() => {
		if (dialog === undefined) return;
		if (tailnet.dialogOpen && !dialog.open) {
			dialog.showModal();
			heading?.focus();
		} else if (!tailnet.dialogOpen && dialog.open) dialog.close();
	});

	const close = (): void => {
		tailnet.dialogOpen = false;
	};
</script>

<dialog
	bind:this={dialog}
	aria-labelledby="another-device-heading"
	oncancel={close}
	onclose={close}
>
	{#if tailnet.state.kind === 'serving'}
		<h2 id="another-device-heading" tabindex="-1" bind:this={heading}>Open on another device</h2>
		<p>On another device of your tailnet, open this address in a browser:</p>
		<CopyText
			text={textToCopy(pageOnTailnet(tailnet.state.address, page.url))}
			label="Copy the address"
			copied="Copied. Paste it into a browser on the other device, or type it there."
		/>
		<p class="muted">
			{WHO_CAN_REACH} The other device needs no code: being on your tailnet lets it in.
		</p>
	{:else if tailnet.state.kind === 'starting'}
		<h2 id="another-device-heading" tabindex="-1" bind:this={heading}>
			{STARTING_ON_YOUR_TAILNET}
		</h2>
		<p>{ADDRESS_ONCE_SERVING}</p>
	{:else}
		<h2 id="another-device-heading" tabindex="-1" bind:this={heading}>{NOT_ON_YOUR_TAILNET}</h2>
		{#if tailnet.state.kind === 'not-serving'}
			<p>{tailnet.state.reason}</p>
			<p class="muted">
				diff delver goes on serving on this computer, and tries again every minute. To stop it
				trying, run <code>diff-delver tailscale off</code>.
			</p>
		{:else}
			<p>
				diff delver is no longer served on your tailnet. To serve it there again, run
				<code>diff-delver --tailscale</code>.
			</p>
		{/if}
	{/if}
	<div class="actions">
		<button type="button" onclick={close}>Close</button>
	</div>
</dialog>

<style>
	dialog {
		width: min(38rem, calc(100% - var(--space-32)));
	}

	p {
		margin: var(--space-12) 0 var(--space-8);
	}
</style>
