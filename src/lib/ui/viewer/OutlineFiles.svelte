<!--
	The files of a section in the outline, each with how far it has got, a page
	of them at a time, the page with the one being read first. Each goes to its
	part of the diff. Before them, its panel of Declarations changed, where it
	is a step to read (DESIGN 8.7), marked read or not, which goes to it.
-->
<script lang="ts">
	import type { PartIndex } from '#lib/core/part-index.tiny.ts';
	import { shownPath } from '#lib/core/shown-path.tiny.ts';
	import { reviewState, shortNames } from '#lib/core/viewer/outline.ts';
	import Mark from '#lib/ui/Mark.svelte';
	import type { GroupInfo, Viewer } from './viewer.svelte.ts';
	import type { PartState } from './part-state.ts';

	let {
		viewer,
		group,
		reading,
		readingDeclarations,
		ongo,
		ondeclarations
	}: {
		viewer: Viewer;
		group: GroupInfo;
		/** The part being read, when it is in this section. */
		reading: PartIndex | undefined;
		readingDeclarations: boolean;
		ongo: (at: PartIndex) => void;
		/** Goes to its panel of Declarations changed. */
		ondeclarations: () => void;
	} = $props();

	const panel = $derived(viewer.declarationsStep(group));
	const panelUnread = $derived(viewer.panelUnread(group));

	const PAGE_SIZE = 30;
	let page = $state(0);
	const lastPage = $derived(Math.max(0, Math.ceil(group.count / PAGE_SIZE) - 1));
	const current = $derived(Math.min(page, lastPage));
	const first = $derived(current * PAGE_SIZE);
	const end = $derived(Math.min(first + PAGE_SIZE, group.count));
	const parts = $derived(viewer.parts.slice(group.first + first, group.first + end));
	const names = $derived(shortNames(parts.map(({ part }) => shownPath(part.path))));

	// Reading on from file to file turns the page with them.
	$effect(() => {
		if (reading !== undefined) page = Math.max(0, Math.floor((reading - group.first) / PAGE_SIZE));
	});

	/** Which part of its file it is, in words, or nothing for the whole of it. */
	function whichPart({ part }: PartState): string {
		return [
			...(part.step === null ? [] : [`Step ${String(part.step)}`]),
			...(part.of > 1 ? [`Part ${String(part.position)} of ${String(part.of)}`] : [])
		].join(' ');
	}

	function described(state: PartState): string {
		if (state.part.group.kind === 'ignored') return '';
		switch (reviewState(state.part.tally)) {
			case 'done':
				return ', reviewed';
			case 'part':
				return ', partly reviewed';
			case 'none':
				return ', not reviewed';
		}
	}
</script>

<ul class="bare">
	{#if panel && current === 0}
		<li>
			<a
				href="#{group.anchor}-declarations"
				class:done={!panelUnread}
				aria-current={readingDeclarations ? 'location' : undefined}
				aria-label="Declarations changed{panelUnread ? ', not read' : ', read'}"
				onclick={(event) => {
					if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
					event.preventDefault();
					ondeclarations();
				}}
			>
				<span class="mark"><Mark shape={panelUnread ? 'ring' : 'tick'} /></span>
				<span class="name">Declarations changed</span>
			</a>
		</li>
	{/if}
	{#each parts as state, i (state.key)}
		{@const which = whichPart(state)}
		{@const path = shownPath(state.part.path)}
		{@const done = reviewState(state.part.tally)}
		<li>
			<a
				href="#part-{state.index}"
				class:done={done === 'done'}
				title={path}
				aria-label="{path}{which === '' ? '' : ` ${which}`}{described(state)}"
				aria-current={reading === state.index ? 'location' : undefined}
				onclick={(event) => {
					if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
					event.preventDefault();
					ongo(state.index);
				}}
			>
				<span class="mark">
					<Mark
						shape={state.part.group.kind === 'ignored'
							? 'dash'
							: done === 'done'
								? 'tick'
								: done === 'part'
									? 'half'
									: 'ring'}
					/>
				</span>
				<span class="name path">{names[i]}</span>
				{#if which !== ''}<span class="which muted">{which}</span>{/if}
			</a>
		</li>
	{/each}
</ul>
{#if lastPage > 0}
	<div class="pages">
		<button
			type="button"
			class="small quiet"
			aria-label="Previous files"
			aria-disabled={current === 0}
			onclick={() => {
				if (current > 0) page = current - 1;
			}}
		>
			Previous
		</button>
		<span class="muted" aria-live="polite">{first + 1}–{end} of {group.count}</span>
		<button
			type="button"
			class="small quiet"
			aria-label="Next files"
			aria-disabled={current === lastPage}
			onclick={() => {
				if (current < lastPage) page = current + 1;
			}}
		>
			Next
		</button>
	</div>
{/if}

<style>
	ul {
		margin-block: var(--space-2) var(--space-4);
	}

	a {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-start;
		gap: 0 var(--space-8);
		padding: var(--space-2) var(--space-8) var(--space-2) var(--space-24);
		border-radius: var(--radius);
		color: inherit;
		text-decoration: none;
	}

	a:hover {
		background: var(--color-hover);
	}

	a:focus-visible {
		outline-offset: -2px;
	}

	.done {
		color: var(--color-muted);
	}

	a[aria-current] {
		background: var(--color-chosen);
		box-shadow: inset 3px 0 var(--color-accent);
		color: inherit;
	}

	[aria-current] .name {
		font-weight: var(--weight-semibold);
	}

	.mark {
		display: flex;
		flex: none;
		align-items: center;
		height: var(--line-code);
	}

	.name {
		flex: 1 1 5rem;
		min-width: 0;
	}

	.which {
		font-size: var(--size-small);
		line-height: var(--line-code);
	}

	.pages {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--space-4);
		margin-bottom: var(--space-4);
		padding-left: var(--space-16);
		font-size: var(--size-small);
	}
</style>
