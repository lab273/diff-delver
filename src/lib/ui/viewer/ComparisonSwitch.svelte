<!-- The pinned whole diff / changes since switch, shared by the outline and phone bar. -->
<script lang="ts">
	import type { Timestamp } from '#lib/core/timestamp.tiny.ts';
	import { describeSinceChoice, startOfChoice } from '#lib/core/since/since-choices.ts';
	import { describeSinceStart, sinceStartText } from '#lib/core/since/since-view.ts';
	import type { ChangesSince } from './changes-since.svelte.ts';
	import type { Viewer } from './viewer.svelte.ts';

	let { viewer, changes, now }: { viewer: Viewer; changes: ChangesSince; now: Timestamp } =
		$props();
	const start = $derived(changes.selected(viewer));
</script>

{#if start !== undefined}
	<div class="switch" role="group" aria-label="Diff range">
		<button
			type="button"
			aria-pressed={viewer.since === undefined}
			onclick={() => {
				changes.set(undefined);
			}}
		>
			Whole diff
		</button>
		<button
			type="button"
			aria-pressed={viewer.since !== undefined}
			onclick={() => {
				changes.set(start);
			}}
		>
			Since {describeSinceStart(start)}
		</button>
		{#if viewer.sinceChoices.length > 1}
			<label title="Choose comparison">
				<select
					aria-label="Choose comparison"
					value={sinceStartText(start)}
					onchange={(event) => {
						const choice = viewer.sinceChoices[event.currentTarget.selectedIndex];
						if (choice !== undefined) changes.set(startOfChoice(choice));
					}}
				>
					{#each viewer.sinceChoices as choice (sinceStartText(startOfChoice(choice)))}
						<option value={sinceStartText(startOfChoice(choice))}>
							{describeSinceChoice(choice, now)}
						</option>
					{/each}
				</select>
			</label>
		{/if}
	</div>
{/if}

<style>
	.switch {
		display: flex;
		flex-wrap: nowrap;
		align-items: stretch;
		background: var(--color-subtle);
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		font-size: var(--size-small);
		min-width: 0;
	}
	button,
	label {
		background: transparent;
		border: 0;
		box-shadow: none;
		font: inherit;
		color: inherit;
		margin: 0;
		padding: var(--space-4) var(--space-8);
		flex: 1 1 auto;
		min-width: 0;
		min-height: 2rem;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	button[aria-pressed='true'] {
		color: var(--color-accent);
		background: var(--color-chosen);
		box-shadow: inset 0 0 0 1px var(--color-accent);
		font-weight: var(--weight-semibold);
	}
	label {
		position: relative;
		display: grid;
		place-items: center;
		flex: none;
		width: 2rem;
		padding: 0;
		border-left: 1px solid var(--color-border);
	}
	label::after {
		content: '';
		width: 0.45rem;
		height: 0.45rem;
		border: solid currentColor;
		border-width: 0 2px 2px 0;
		transform: translateY(-2px) rotate(45deg);
	}
	select {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		opacity: 0;
		cursor: pointer;
	}
	label:hover,
	button[aria-pressed='false']:hover {
		background: var(--color-hover);
	}
	label:focus-within {
		outline: 2px solid var(--color-accent);
	}
	@media (max-width: 60rem) {
		button,
		label {
			min-height: 2.625rem;
		}
		label {
			width: 2.75rem;
		}
		button {
			padding-inline: var(--space-4);
		}
	}
</style>
