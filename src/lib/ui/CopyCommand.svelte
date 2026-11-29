<!--
	A command to run, shown as code with a button that copies it.
-->
<script lang="ts">
	let { command, label }: { command: string; label: string } = $props();
	let status = $state('');

	async function copy(): Promise<void> {
		try {
			await navigator.clipboard.writeText(command);
			status = 'Copied. Paste it into a terminal, in your repository.';
		} catch {
			status = 'Could not copy: select the command and copy it yourself.';
		}
	}
</script>

<div class="command card">
	<code>{command}</code>
	<button type="button" onclick={copy}>{label}</button>
</div>
<p class="status muted" role="status">{status}</p>

<style>
	.command {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-16);
		padding: var(--space-8) var(--space-8) var(--space-8) var(--space-12);
		background: var(--color-subtle);
	}

	code {
		overflow-wrap: anywhere;
	}

	button {
		flex: none;
	}

	.status {
		min-height: 1lh;
		margin: var(--space-4) 0 var(--space-8);
	}
</style>
