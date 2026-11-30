<!--
	The head of one section of a diff: its name, how far it has got and the tick
	of all of it; for a section's tests shown apart, the way to its code; why a
	tick of it did not happen, and then the agent's summary and, set apart from
	it, what it says to look for, where it says so (DESIGN
	7.4); or what the group is and, for what is not sorted, how to have an agent sort
	it; and the reviewer's questions for the agent about the section.
-->
<script lang="ts">
	import type { TallyView } from '#lib/api/schemas.ts';
	import { countOf, describeTally } from '#lib/core/viewer/words.ts';
	import AgentMarkdown from './AgentMarkdown.svelte';
	import AgentRequest from './AgentRequest.svelte';
	import type { Comments } from './comments.svelte.ts';
	import SortWithAgent from './SortWithAgent.svelte';
	import TickRefused from './TickRefused.svelte';
	import { done, partly, showTally, type GroupInfo, type Viewer } from './viewer.svelte.ts';

	let {
		viewer,
		group,
		comments,
		refusal,
		readOnly,
		writable,
		canReview,
		started,
		helpOpen = $bindable(),
		ontick,
		ongroup,
		onshownewer
	}: {
		viewer: Viewer;
		group: GroupInfo;
		comments: Comments;
		/** Why a tick of it, sent in another sorting, did not happen. */
		refusal: string | undefined;
		/** Whether its tick is only shown, as on the Delve as of a finished review. */
		readOnly: boolean;
		/** Whether the Delve is open and shown as it is now. */
		writable: boolean;
		canReview: boolean;
		/** Whether an agent's first sections arrived while the page was open. */
		started: boolean;
		/** Whether how to have an agent sort the Delve is shown. */
		helpOpen: boolean;
		ontick: (group: GroupInfo, reviewed: boolean) => Promise<void>;
		/** Goes to a group's heading. */
		ongroup: (group: GroupInfo) => void;
		onshownewer: () => void;
	} = $props();

	const tally = $derived(viewer.groupTally(group));
	/** The reviewer's questions for the agent about the section it stands for, on this version. */
	const questions = $derived(
		viewer.requests.filter(
			(r) =>
				r.version === viewer.version &&
				r.anchor.kind === 'section' &&
				r.anchor.section === group.section
		)
	);
	/** For a section's tests shown apart, the section, when it is listed. */
	const code = $derived(
		group.key.kind === 'tests'
			? viewer.groupWithKey({ kind: 'section', section: group.key.section })
			: undefined
	);

	/** How far it has got, after its name: "all reviewed", "2 of 5 changes reviewed". */
	function groupProgress(of: TallyView): string {
		return done(of) ? 'all reviewed' : describeTally(of);
	}
</script>

<div class="group-head">
	<h2 id="{group.anchor}-heading" tabindex="-1">{group.name}</h2>
	<span class="muted">
		{countOf(group.count, 'file', 'files')}{group.key.kind === 'ignored'
			? ', not counted'
			: `, ${groupProgress(tally)}`}
	</span>
	{#if code !== undefined}
		<a
			href="#{code.anchor}"
			aria-label="Go to its code: {code.name}"
			onclick={(event) => {
				event.preventDefault();
				ongroup(code);
			}}
		>
			Go to its code
		</a>
	{/if}
	{#if group.key.kind !== 'ignored' && tally.units > 0}
		<label class="tick label">
			<input
				type="checkbox"
				aria-label="All reviewed: {group.name}"
				disabled={readOnly}
				checked={done(tally)}
				indeterminate={partly(tally)}
				onchange={async (event) => {
					const box = event.currentTarget;
					await ontick(group, box.checked);
					if (box.isConnected) showTally(box, viewer.groupTally(group));
				}}
			/>
			All reviewed
		</label>
	{/if}
</div>
{#if refusal !== undefined}
	<TickRefused message={refusal} behind={false} {onshownewer} />
{:else if viewer.refused?.kind === 'group' && viewer.refused.key === group.id}
	{@const refused = viewer.refused}
	<TickRefused message={refused.message} behind={refused.behind} {onshownewer} />
{/if}
{#if group.summary !== null}
	<div
		id="{group.anchor}-summary"
		class="group-summary"
		role="region"
		aria-label="Agent summary: {group.name}"
		tabindex="-1"
	>
		<AgentMarkdown markdown={group.summary} kind="summary" />
	</div>
{/if}
{#if group.lookFor !== null}
	<!-- Without a summary it is the section's writing to read, and takes the keyboard in its place. -->
	<div
		data-look-for={group.anchor}
		id="{group.anchor}-{group.summary === null ? 'summary' : 'look-for'}"
		class="group-summary"
		role="region"
		aria-label="Agent: what to look for in {group.name}"
		tabindex="-1"
	>
		<AgentMarkdown markdown={group.lookFor} kind="look for" />
	</div>
{/if}
{#if group.key.kind === 'uncategorised'}
	<div class="unsorted" class:can-sort={writable}>
		<p class="muted">
			{viewer.sorted
				? started
					? 'The agent has not placed these, so they are listed here.'
					: 'The agent did not place these, so they are listed here.'
				: 'No agent has sorted this diff into sections, so every file is listed here.'}
		</p>
		{#if writable}
			<SortWithAgent id={viewer.id} bind:open={helpOpen} {started} />
		{/if}
	</div>
{:else if group.key.kind === 'ignored'}
	<p class="explain muted">
		These need no review and are not counted; each says why. Open one to read it.
	</p>
{/if}
{#each questions as request (request.id)}
	<AgentRequest {request} {viewer} {comments} act={canReview && writable} />
{/each}

<style>
	.group-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-4) var(--space-12);
		margin-bottom: var(--space-4);
	}

	.group-head h2 {
		margin: 0;
		scroll-margin-top: var(--space-16);
	}

	.group-head .tick {
		margin-left: auto;
	}

	/* No wider than the words in it, so the focus ring is not either. */
	.group-summary {
		max-width: var(--measure);
	}

	/* Clear of the heading's focus ring. */
	.group-head + .group-summary {
		margin-top: var(--space-8);
	}

	.explain {
		margin-bottom: var(--space-12);
	}

	/* Short, on a line with the one thing to do about it. */
	.unsorted {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 0 var(--space-4);
		margin-bottom: var(--space-12);
	}

	.unsorted p {
		margin: 0;
	}

	@media (max-width: 40rem) {
		/* The heading and sort button already say what happened and what to do. */
		.unsorted.can-sort p {
			display: none;
		}
	}
</style>
