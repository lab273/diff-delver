<!--
	A newer release of diff delver is out (DESIGN 2, "Upgrades"): a small
	dialog, drawn once by the layout and opened from the words beside the build
	or a Delve's More menu (`release-notice.svelte.ts`), with which release it
	is and a link to what it brings on GitHub, the one command that upgrades
	the copy npx keeps, and the switch that stops diff delver asking. Turned
	off, the words beside the build go; the dialog stays open, saying so, until
	it is closed, and the list of Delves offers to turn it on again. Closed,
	the keyboard goes back to what opened it, or, when turning it off took that
	away, to the Delve bar's More button, the list's offer to turn it on again,
	or the header's link to Your Delves, whichever the page has.
-->
<script lang="ts">
	import { textToCopy } from '#lib/core/agent-setup/text-to-copy.tiny.ts';
	import { UPGRADE_COMMAND } from '#lib/core/cli/upgrade.ts';
	import { newerReleaseWords, releasePageAddress } from '#lib/core/releases/newer-release.ts';
	import CopyText from './CopyText.svelte';
	import { releaseNotice } from './release-notice.svelte.ts';
	import { CHECK_RELEASES_OFFER, YOUR_DELVES_LINK } from './page-ids.ts';
	import { MORE_MENU } from './viewer/bar-ids.ts';
	import { handFocusTo } from './viewer/hand-focus.ts';

	const notice = releaseNotice();

	let dialog: HTMLDialogElement | undefined = $state();
	let heading: HTMLHeadingElement | undefined = $state();
	/** What had the keyboard when the dialog opened, which the browser gives it back to. */
	let opener: Element | null = null;

	$effect(() => {
		if (dialog === undefined) return;
		if (notice.dialogOpen && !dialog.open) {
			opener = document.activeElement;
			dialog.showModal();
			heading?.focus();
		} else if (!notice.dialogOpen && dialog.open) dialog.close();
	});

	const close = (): void => {
		notice.dialogOpen = false;
	};

	/** Closed: when what opened it has gone, as the words beside the build go once asking is off, a control that stays. */
	const closed = (): void => {
		close();
		if (opener?.isConnected === true) return;
		opener = null;
		const stays = [MORE_MENU, CHECK_RELEASES_OFFER, YOUR_DELVES_LINK]
			.map((id) => document.getElementById(id))
			.find((element) => element !== null);
		handFocusTo(stays ?? undefined);
	};

	const newer = $derived(notice.read.newer);
	const running = $derived(notice.read.running);
</script>

<dialog
	bind:this={dialog}
	aria-labelledby="newer-release-heading"
	oncancel={close}
	onclose={closed}
>
	{#if newer !== null}
		<h2 id="newer-release-heading" tabindex="-1" bind:this={heading}>
			{newerReleaseWords(newer)}
		</h2>
		<p>
			{running === null ? '' : `This is diff delver ${running}. `}To move to {newer}, run this in a
			terminal:
		</p>
		<CopyText
			text={textToCopy(UPGRADE_COMMAND)}
			label="Copy the command"
			copied="Copied. Paste it into a terminal."
		/>
		<p class="muted">
			It replaces the copy of diff delver that npx keeps with the newest release. The next
			diff-delver command runs it, and pages left open offer to reload. Run another way, as from a
			clone, diff delver says what to do instead.
		</p>
		<p>
			<a href={releasePageAddress(newer)} rel="external">What {newer} brings, on GitHub</a>
		</p>
	{/if}
	<label class="tick">
		<input
			type="checkbox"
			checked={notice.read.checking}
			onchange={(event) => void notice.setChecking(event.currentTarget.checked)}
		/>
		Check for new releases
	</label>
	<p class="muted" aria-live="polite">
		{#if notice.problem !== ''}
			{notice.problem}
		{:else if notice.read.checking}
			Once a day, diff delver asks GitHub which release is the newest, sending nothing about you or
			your code.
		{:else}
			diff delver no longer asks GitHub about new releases. The page Your Delves offers to turn it
			on again.
		{/if}
	</p>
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

	.tick {
		margin-top: var(--space-8);
	}
</style>
