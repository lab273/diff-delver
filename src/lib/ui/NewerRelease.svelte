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
	import Modal from '#lib/ui/Modal.svelte';
	import { textToCopy } from '#lib/core/agent-setup/text-to-copy.tiny.ts';
	import { UPGRADE_COMMAND } from '#lib/core/cli/upgrade.ts';
	import { newerReleaseWords, releasePageAddress } from '#lib/core/releases/newer-release.ts';
	import CopyText from './CopyText.svelte';
	import { releaseNotice } from './release-notice.svelte.ts';
	import { CHECK_RELEASES_OFFER, YOUR_DELVES_LINK } from './page-ids.ts';
	import { MORE_MENU } from './viewer/bar-ids.ts';
	import { handFocusTo } from './viewer/hand-focus.ts';

	const notice = releaseNotice();

	/** Closed: when what opened it has gone, as the words beside the build go once asking is off, a control that stays. */
	const closed = (opener: Element | null): void => {
		if (opener?.isConnected === true) return;

		const stays = [MORE_MENU, CHECK_RELEASES_OFFER, YOUR_DELVES_LINK]
			.map((id) => document.getElementById(id))
			.find((element) => element !== null);
		handFocusTo(stays ?? undefined);
	};

	const newer = $derived(notice.read.newer);
	const running = $derived(notice.read.running);
</script>

<Modal
	title={newer === null ? 'Updates' : newerReleaseWords(newer)}
	bind:open={notice.dialogOpen}
	onclosed={closed}
>
	{#if newer !== null}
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
			Updates the cached npx package. Run diff-delver again to use the new version. Other
			installations show upgrade instructions instead.
		</p>
		<p>
			<a href={releasePageAddress(newer)} rel="external">Release notes for {newer} on GitHub</a>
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
			Daily GitHub check. No code or account details sent.
		{:else}
			Update checks disabled. Re-enable in Your Delves.
		{/if}
	</p>
</Modal>

<style>
	p {
		margin: 0 0 var(--space-8);
	}

	.tick {
		margin-top: var(--space-8);
	}
</style>
