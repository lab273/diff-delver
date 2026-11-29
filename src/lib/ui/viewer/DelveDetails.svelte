<!--
	A Delve's details, from its bar's More menu: what the bar has no room for,
	and what is as usual so nothing else says it: its exact size, its version,
	when it was last active and checked, and what one change is.
-->
<script lang="ts">
	import type { DiffSummary } from '#lib/api/schemas.ts';
	import type { BuildWords } from '#lib/core/build-identity.ts';
	import { describeTimeAgo } from '#lib/core/time-ago.ts';
	import type { Timestamp } from '#lib/core/timestamp.tiny.ts';
	import { describeChanges } from '#lib/core/viewer/words.ts';

	let {
		open = $bindable(false),
		summary,
		now,
		status,
		build
	}: {
		open?: boolean;
		summary: DiffSummary;
		now: Timestamp;
		/** What the last check for changes found. */
		status: string;
		build: BuildWords | undefined;
	} = $props();

	let dialog: HTMLDialogElement | undefined = $state();
	let heading: HTMLHeadingElement | undefined = $state();

	$effect(() => {
		if (dialog === undefined) return;
		if (open && !dialog.open) {
			dialog.showModal();
			heading?.focus();
		} else if (!open && dialog.open) dialog.close();
	});
</script>

<dialog
	bind:this={dialog}
	aria-labelledby="details-heading"
	oncancel={() => {
		open = false;
	}}
	onclose={() => {
		open = false;
	}}
>
	<h2 id="details-heading" tabindex="-1" bind:this={heading}>Details</h2>
	<dl>
		<div>
			<dt>Delve</dt>
			<dd>{summary.title}</dd>
		</div>
		<div>
			<dt>Repository</dt>
			<dd>{summary.repository}<br /><span class="path muted">{summary.directory}</span></dd>
		</div>
		{#if summary.pullRequest !== null}
			<div>
				<dt>On GitHub</dt>
				<dd>
					<a href={summary.pullRequest.address} target="_blank" rel="external noopener noreferrer">
						{summary.pullRequest.address}
					</a>
				</dd>
			</div>
		{/if}
		<div>
			<dt>Size</dt>
			<dd>
				{summary.sizeText}{#if summary.binaryText !== null}<br />{summary.binaryText}{/if}
			</dd>
		</div>
		<div>
			<dt>To review</dt>
			<dd>
				{describeChanges(summary.progress.counted)}{summary.progress.ignored > 0
					? `, and ${describeChanges(summary.progress.ignored)} ignored, not counted`
					: ''}<br /><span class="muted">
					Each added line, removed line and change to a file itself, such as a rename, is one
					change.
				</span>
			</dd>
		</div>
		<div>
			<dt>Version</dt>
			<dd>{summary.version}</dd>
		</div>
		<div>
			<dt>Last active</dt>
			<dd>{describeTimeAgo(summary.lastActivityAt, now)}</dd>
		</div>
		{#if status !== ''}
			<div>
				<dt>Checked</dt>
				<dd>{status}</dd>
			</div>
		{/if}
		{#if build !== undefined}
			<div>
				<dt>diff delver</dt>
				<dd>{build.full}</dd>
			</div>
		{/if}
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
		width: min(38rem, calc(100% - var(--space-32)));
	}

	dl {
		display: grid;
		gap: var(--space-8);
		margin: var(--space-12) 0 0;
	}

	dl > div {
		display: grid;
		grid-template-columns: 7rem 1fr;
		gap: var(--space-12);
	}

	dt {
		color: var(--color-muted);
	}

	dd {
		margin: 0;
		overflow-wrap: anywhere;
	}
</style>
