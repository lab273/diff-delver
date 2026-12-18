<!-- Linking changes the Delve's source without replacing its saved review. -->
<script lang="ts">
	import { describeApiError } from '#lib/api/client.ts';
	import { LinkPullRequestSchema, type DiffSummary } from '#lib/api/schemas.ts';
	import { pageClient } from '#lib/ui/client.ts';

	let {
		summary,
		open = $bindable(false),
		onlinked,
		onfailure
	}: {
		summary: DiffSummary;
		open: boolean;
		onlinked: () => void;
		onfailure: (message: string) => void;
	} = $props();
	let dialog: HTMLDialogElement | undefined = $state();
	let address = $state('');
	let busy = $state(false);
	let problem = $state('');
	$effect(() => {
		if (dialog === undefined) return;
		if (open && !dialog.open) dialog.showModal();
		else if (!open && dialog.open) dialog.close();
	});

	async function link(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		if (busy) return;
		const request = { version: summary.version, address };
		const parsed = LinkPullRequestSchema.safeParse(request);
		if (!parsed.success) {
			problem = parsed.error.issues[0]?.message ?? 'Check the pull request address.';
			return;
		}
		problem = '';
		busy = true;
		const shown = dialog;
		const result = await pageClient().linkPullRequest(summary.id, request);
		busy = false;
		if (!shown?.isConnected) return;
		if (result.ok) {
			open = false;
			onlinked();
		} else {
			problem = describeApiError(result.error);
			if (!open) onfailure(problem);
		}
	}
</script>

<dialog
	bind:this={dialog}
	aria-labelledby="link-heading"
	aria-describedby="link-help"
	oncancel={() => (open = false)}
>
	<h2 id="link-heading">Link a GitHub pull request</h2>
	<p id="link-help">
		This Delve will follow the pull request instead of local changes. The files before and after
		must match version {summary.version}. Your progress and drafts stay here. Nothing is posted.
	</p>
	<form onsubmit={link}>
		<label for="pull-address">Pull request address</label>
		<input
			id="pull-address"
			type="text"
			inputmode="url"
			autocomplete="off"
			autocapitalize="none"
			spellcheck="false"
			placeholder="https://github.com/owner/repo/pull/123"
			bind:value={address}
			readonly={busy}
			oninput={() => (problem = '')}
		/>
		{#if busy}<p role="status">You can close this window. Linking will continue.</p>{/if}
		{#if problem}<p role="alert">{problem}</p>{/if}
		<div class="actions">
			<button type="button" onclick={() => (open = false)}>{busy ? 'Close' : 'Cancel'}</button>
			<button class="primary" type="submit" aria-disabled={busy}>
				{busy ? 'Checking files…' : 'Link pull request'}
			</button>
		</div>
	</form>
</dialog>

<style>
	dialog {
		width: min(32rem, calc(100% - var(--space-32)));
	}
	p {
		margin: 0;
		overflow-wrap: anywhere;
	}
	form {
		margin-top: var(--space-16);
	}
	label {
		font-weight: var(--weight-semibold);
	}
	input {
		display: block;
		width: 100%;
		margin-top: var(--space-4);
		font-size: var(--size-large);
	}
	[role='status'] {
		margin-top: var(--space-8);
	}
	[role='alert'] {
		padding: var(--space-8);
		background: var(--color-danger-background);
		border-radius: var(--radius);
		margin-top: var(--space-8);
	}
	.actions {
		margin-top: var(--space-16);
	}
</style>
