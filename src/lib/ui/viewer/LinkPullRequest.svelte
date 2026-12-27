<!-- Linking changes the Delve's source without replacing its saved review. -->
<script lang="ts">
	import Modal from '#lib/ui/Modal.svelte';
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
	let dialog = $state<HTMLDialogElement>();
	let field = $state<HTMLInputElement>();
	let address = $state('');
	let busy = $state(false);
	let problem = $state('');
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

<Modal
	bind:open
	bind:dialog
	onshow={() => field?.focus()}
	title="Link a GitHub pull request"
	size="compact"
	description="link-help"
	dismiss={busy ? 'Close' : 'Cancel'}
>
	<p id="link-help">
		This Delve will follow the pull request instead of local changes. The files before and after
		must match version {summary.version}. Your progress and drafts stay here. Nothing is posted.
	</p>
	<form id="link-pull-request" onsubmit={link}>
		<label for="pull-address">Pull request address</label>
		<input
			id="pull-address"
			bind:this={field}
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
	</form>
	{#snippet actions()}<button
			form="link-pull-request"
			class="primary"
			type="submit"
			aria-disabled={busy}
		>
			{busy ? 'Checking files…' : 'Link pull request'}
		</button>
	{/snippet}
</Modal>

<style>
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
</style>
