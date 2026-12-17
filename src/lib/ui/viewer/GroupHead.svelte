<!--
	The head of one section of a diff: its name, how far it has got and the tick
	of all of it; for a section's tests shown apart, the way to its code; why a
	tick of it did not happen, and then the agent's summary and, set apart from
	it, what it says to look for, where it says so (DESIGN
	7.4), and its cross-references under "See also", each a link to its lines
	where they are read (DESIGN 4.3); or what the group is and, for what is not sorted, how to have an agent sort
	it; then, under all of that, Declarations changed, the declarations its lines change, found by
	diff delver from the code (DESIGN 8.7), a panel drawn as a file is; and
	the reviewer's questions for the agent about the section.
-->
<script lang="ts">
	import SyncSpinner from '#lib/ui/SyncSpinner.svelte';
	import { reviewSync } from '#lib/ui/review-sync.svelte.ts';
	import type { CrossReferenceView, TallyView } from '#lib/api/schemas.ts';
	import type { LineNumber } from '#lib/core/line-number.tiny.ts';
	import type { Side } from '#lib/core/side.tiny.ts';
	import { shownPath } from '#lib/core/shown-path.tiny.ts';
	import { describeNotShown, describeReference } from '#lib/core/viewer/cross-references.ts';
	import { countOf, describeTally } from '#lib/core/viewer/words.ts';
	import AgentMarkdown from './AgentMarkdown.svelte';
	import AgentRequest from './AgentRequest.svelte';
	import Declarations from './Declarations.svelte';
	import type { PeekAsk } from './peek.ts';
	import type { EscapedPath } from '#lib/core/path-bytes.ts';
	import type { Comments } from './comments.svelte.ts';
	import SortWithAgent from './SortWithAgent.svelte';
	import TickRefused from './TickRefused.svelte';
	import {
		done,
		groupName,
		partly,
		showTally,
		type GroupInfo,
		type Viewer
	} from './viewer.svelte.ts';

	import type { ReadingLine } from './reading-line.svelte.ts';

	let {
		onfiles,
		reading,
		viewer,
		group,
		comments,
		refusal,
		readOnly,
		writable,
		shown,
		started,
		helpOpen = $bindable(),
		ontick,
		ongroup,
		onreference,
		ondeclaration,
		onpeek,
		onshownewer
	}: {
		onfiles: (() => void) | undefined;
		reading: ReadingLine;
		viewer: Viewer;
		group: GroupInfo;
		comments: Comments;
		/** Why a tick of it, sent in another sorting, did not happen. */
		refusal: string | undefined;
		/** Whether its tick is only shown, as on the Delve as of a finished review. */
		readOnly: boolean;
		/** Whether the Delve is open and shown as it is now. */
		writable: boolean;
		/** Whether it is on the screen: not while the files are listed by file. */
		shown: boolean;
		/** Whether an agent's first sections arrived while the page was open. */
		started: boolean;
		/** Whether how to have an agent sort the Delve is shown. */
		helpOpen: boolean;
		ontick: (group: GroupInfo, reviewed: boolean) => Promise<void>;
		/** Goes to a group's heading. */
		ongroup: (group: GroupInfo) => void;
		/** Goes to the lines of one of its cross-references. */
		onreference: (reference: CrossReferenceView) => void;
		/**
		 * Goes to the lines of a row of Declarations changed, or of what holds
		 * it, then does there what `c`, `f` or `q` does on a line.
		 */
		ondeclaration: (
			path: EscapedPath,
			at: { readonly side: Side; readonly line: LineNumber },
			then?: 'comment' | 'flag' | 'ask'
		) => void;
		/** Peeks at where a name in a header of Declarations changed is defined. */
		onpeek: (ask: PeekAsk) => void;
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

	/** Where a cross-reference's lines are read, as the page names it. */
	function homeOf(reference: CrossReferenceView): string {
		const home = reference.home.group;
		const title =
			home.kind === 'section' || home.kind === 'tests' ? viewer.sectionTitle(home.section) : null;
		return viewer.groupWithKey(home)?.name ?? groupName(home, title);
	}

	/** The address of the part a cross-reference goes to, or of its group. */
	function anchorOf(reference: CrossReferenceView): string {
		const { group, step } = reference.home;
		const part = viewer.partOf(group, reference.path, step);
		return part === undefined ? (viewer.groupWithKey(group)?.anchor ?? '') : `part-${String(part)}`;
	}

	/** Declarations changed, in the order the group is read. */
	const declared = $derived(viewer.groupDeclarations(group));
	/** The files of the group whose code could not be read, named in a quiet line. */
	const unread = $derived(viewer.groupUnread(group));
	const unreadWords = $derived(pathWords(unread));
	/** The files of the group whose code was not read yet. */
	const pending = $derived(viewer.groupPending(group));
	const pendingWords = $derived(pathWords(pending));

	/** Some files by name: three at most, the rest counted. */
	function pathWords(paths: readonly EscapedPath[]): string {
		return paths.length <= 3
			? paths.map((path) => shownPath(path)).join(', ')
			: `${paths
					.slice(0, 2)
					.map((path) => shownPath(path))
					.join(', ')} and ${String(paths.length - 2)} more files`;
	}
	/** How far it has got, after its name: "all reviewed", "2 of 5 changes reviewed". */
	function groupProgress(of: TallyView): string {
		return done(of) ? 'all reviewed' : describeTally(of);
	}
</script>

{#snippet counts()}
	{countOf(group.count, 'file', 'files')}{group.key.kind === 'ignored'
		? ', not counted'
		: `, ${groupProgress(tally)}`}
{/snippet}

<div class="group-head" class:sortable={group.key.kind === 'uncategorised' && writable}>
	<h2 id="{group.anchor}-heading" tabindex="-1">{group.name}</h2>
	<span class="muted tally">{@render counts()}</span>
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
				aria-busy={viewer.savingGroups.has(group.id) || undefined}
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
			{#if viewer.savingGroups.has(group.id) && reviewSync.visible}<SyncSpinner />{/if}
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
{#if group.references.length > 0}
	<div class="see-also">
		<p class="label" id="{group.anchor}-see-also">See also</p>
		<ul class="bare" aria-labelledby="{group.anchor}-see-also">
			{#each group.references as reference, i (i)}
				{@const words = describeReference(
					shownPath(reference.path),
					reference.lines === null ? reference.itself : reference.lines
				)}
				{@const home = homeOf(reference)}
				<li>
					{#if reference.shown}
						<a
							href="#{anchorOf(reference)}"
							aria-label="Go to {words}, in {home}"
							onclick={(event) => {
								event.preventDefault();
								onreference(reference);
							}}
						>
							{words}, in <em>{home}</em>
						</a>
					{:else}
						{words}, in <em>{home}</em><span class="muted">{describeNotShown(viewer.since)}</span>
					{/if}
				</li>
			{/each}
		</ul>
	</div>
{/if}
{#if group.key.kind === 'uncategorised'}
	<div class="unsorted" class:can-sort={writable}>
		<p class="muted">
			{viewer.sorted
				? started
					? 'Files awaiting assignment.'
					: 'Files without an assigned section.'
				: 'All files shown in one section.'}
		</p>
		{#if writable}
			<span class="muted mobile-tally">{@render counts()}</span>
			<SortWithAgent id={viewer.id} bind:open={helpOpen} {started} />
		{/if}
	</div>
{:else if group.key.kind === 'ignored'}
	<p class="explain muted">Excluded from review totals. Expand a file for details.</p>
{/if}
{#if viewer.groupMayDeclare(group)}
	{#if viewer.declarationsWaiting}
		<!-- Where the block will be: busy until it comes. Nothing but the journeys waits on it. -->
		<div class="declarations-waiting" aria-busy="true" data-declarations></div>
	{:else if viewer.declarationsProblem !== null}
		<p class="muted declarations-note">
			Declarations changed could not be shown. {viewer.declarationsProblem}
		</p>
	{/if}
	{#if pending.length > 0}
		<p class="muted declarations-note">
			diff delver has not read the code of {pendingWords} yet{viewer.declarationsAskingAgain
				? '; it asks again in a moment.'
				: '. Reload the page to try again.'}
		</p>
	{/if}
	{#if unread.length > 0}
		<p class="muted declarations-note">
			diff delver could not read the code of {unreadWords}, so Declarations changed lists nothing
			for {unread.length === 1 ? 'it' : 'them'}.
		</p>
	{/if}
{/if}
{#if declared.length > 0}
	<Declarations
		{onfiles}
		watch={(node: Element) => reading.watch(node, { section: group.id, declarations: true })}
		id="{group.anchor}-declarations"
		of={group.name}
		rows={declared}
		colours={viewer.declarationColoursOf}
		report={viewer.id}
		version={viewer.version}
		latestReview={viewer.latestReview}
		ongo={ondeclaration}
		{onpeek}
		review={viewer.panelReview(group)}
		{readOnly}
		ontick={(read: boolean) => viewer.reviewPanel(group, read)}
		commenting={{ comments, open: writable, shown, showNewer: onshownewer }}
		onuse={() => {
			// Using a row reads the panel it is in, as going to its lines does.
			viewer.usePanel(group);
		}}
	/>
{/if}
{#each questions as request (request.id)}
	<AgentRequest {request} {viewer} {comments} act={writable} />
{/each}

<style>
	/* Why Declarations changed is not there, or not whole: one small, quiet line. */
	.declarations-note {
		margin: var(--space-4) 0 var(--space-8);
		font-size: var(--size-small);
	}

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

	/* Under the agent's writing, in line with its words, which stand clear of the agent's bar. */
	.see-also {
		max-width: var(--measure);
		margin-block: var(--space-8) var(--space-12);
		padding-inline-start: calc(var(--space-12) + 3px);
		overflow-wrap: anywhere;
	}

	.see-also p {
		margin: 0 0 var(--space-4);
		font-size: var(--size-small);
	}

	.see-also li + li {
		margin-top: var(--space-4);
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

	.mobile-tally {
		display: none;
	}

	@media (max-width: 40rem) {
		/* Keep the tick with the heading, even when a long section title wraps. */
		.group-head:has(.tick) {
			display: grid;
			grid-template-columns: minmax(0, 1fr) auto;
			row-gap: 0;
		}

		.group-head .tick {
			grid-column: 2;
			grid-row: 1;
			min-height: 2.5rem;
		}

		.group-head .tally,
		.group-head a {
			grid-column: 1 / -1;
			font-size: var(--size-small);
		}

		/* The tally shares the second line with the optional agent action. */
		.group-head.sortable .tally {
			display: none;
		}

		.mobile-tally {
			display: inline;
			font-size: var(--size-small);
		}

		.unsorted.can-sort {
			justify-content: space-between;
			align-items: center;
			margin-bottom: var(--space-8);
		}

		/* The heading and sort button already say what happened and what to do. */
		.unsorted.can-sort p {
			display: none;
		}
	}
</style>
