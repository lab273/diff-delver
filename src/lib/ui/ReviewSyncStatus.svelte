<!-- A tab can keep saving one Delve while the reviewer reads another. -->
<script lang="ts">
	import { reviewSync } from './review-sync.svelte.ts';
	import SyncSpinner from './SyncSpinner.svelte';

	const count = $derived(reviewSync.pending);
	const retryAt = $derived(reviewSync.retryAt);
	let seconds = $state(0);
	$effect(() => {
		const due = retryAt;
		if (due === undefined) return;
		const update = (): void => {
			seconds = Math.max(1, Math.ceil((due - Date.now()) / 1000));
		};
		update();
		const timer = setInterval(update, 1000);
		return () => {
			clearInterval(timer);
		};
	});

	function online(): void {
		reviewSync.retryNow();
	}
	function warn(event: BeforeUnloadEvent): void {
		if (reviewSync.writing || reviewSync.retryAt !== undefined) event.preventDefault();
	}
</script>

<svelte:window ononline={online} onbeforeunload={warn} />

{#if reviewSync.visible || reviewSync.successful}
	<div class="sync" class:success={reviewSync.successful} data-review-sync>
		{#if reviewSync.successful}
			<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
				<path d="m2 8 4 4 8-8" fill="none" stroke="currentColor" stroke-width="2" />
			</svg>
		{:else}
			<SyncSpinner />
		{/if}
		<span role="status">
			{#if reviewSync.successful}
				Sync successful
			{:else if count === 0}
				Finishing sync…
			{:else}
				{count}
				{count === 1 ? 'action' : 'actions'} still {reviewSync.writing ? 'syncing…' : 'loading…'}
				{#if retryAt !== undefined}
					<span aria-hidden="true">
						Retrying in {seconds}
						{seconds === 1 ? 'second' : 'seconds'}
					</span>
					<span class="visually-hidden">Retrying automatically.</span>
				{/if}
			{/if}
		</span>
		{#if retryAt !== undefined}
			<button type="button" onclick={online}>Retry now</button>
		{/if}
	</div>
{/if}

<style>
	.sync {
		position: fixed;
		z-index: 5;
		bottom: max(
			var(--dock-room, var(--space-16)),
			calc(env(safe-area-inset-bottom) + var(--space-8))
		);
		left: 50%;
		transform: translateX(-50%);
		display: flex;
		align-items: center;
		gap: var(--space-12);
		width: max-content;
		max-width: calc(100% - var(--space-24));
		box-sizing: border-box;
		padding: var(--space-8) var(--space-12);
		color: var(--color-accent);
		background: var(--color-background);
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		box-shadow: var(--shadow);
		pointer-events: none;
	}
	.sync > span {
		color: var(--color-text);
	}
	.success {
		color: var(--color-added);
	}
	button {
		pointer-events: auto;
		flex: none;
	}
</style>
