<!--
	A thread's change (DESIGN 6.5): on a thread of an earlier review whose
	code changed since, "Show the change" draws, in place and read only, its
	lines as they were in the version it was last spoken to against what is
	at their place in the version shown, with a few lines around them, the
	thread's unchanged lines between folded away. Asked of the daemon when
	opened, never with the page, and brought into view clear of the bar and
	the dock, the keyboard staying on the button; a thread on lines the change
	removes is drawn against what this version has in their place, with what
	became of them ("In this version: 1 line no longer removed, 2 still
	removed."), unless the code before the change changed under them and this
	version is not seen to stop removing any, when it is drawn before the
	change, with why where that is known; "Hide the change" puts it
	away. What was read is for the version shown and the thread as it stood:
	once the page shows another, or the thread moved, it is put away.
-->
<script lang="ts">
	import type { EarlierThreadView, ThreadChangeView } from '#lib/api/schemas.ts';
	import { describeApiError } from '#lib/api/client.ts';
	import {
		describeBeforeTheChange,
		describeFoldedLines,
		describeLinesNow,
		describeNoThreadChange,
		describeThreadChangeHead
	} from '#lib/core/review/thread-change.ts';
	import type { ReviewNumber } from '#lib/core/review-number.tiny.ts';
	import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';
	import { tick } from 'svelte';
	import { drawLine } from './draw-line.ts';
	import { changedWordsIn, readOnlyLineForWords } from '#lib/core/viewer/changed-words.ts';
	import type { Comments } from './comments.svelte.ts';
	import { revealInFooter } from './footer-scroll.ts';

	let {
		thread,
		comments,
		shown,
		asOf,
		name
	}: {
		thread: EarlierThreadView;
		comments: Comments;
		/** The version the page shows. */
		shown: RevisionNumber;
		/** The finished review the page shows the Delve as of, if any. */
		asOf: ReviewNumber | undefined;
		/** The thread in words, for the button's name: "the comment from review 1 on After, line 10". */
		name: string;
	} = $props();

	type Read =
		| { readonly kind: 'loading' }
		| { readonly kind: 'failed'; readonly message: string }
		| { readonly kind: 'loaded'; readonly change: ThreadChangeView };
	/** What the change is read for: the version shown, and the thread's status and lines there. */
	const readFor = $derived(
		JSON.stringify([
			shown,
			asOf ?? null,
			thread.id,
			thread.status,
			thread.at === null ? null : [thread.at.path, thread.at.side, thread.at.first, thread.at.last]
		])
	);
	let asked = $state.raw<{ readonly for: string; readonly read: Read }>();
	/** What was read, while it is still for what the page shows. */
	const read = $derived(asked?.for === readFor ? asked.read : undefined);
	const id = $props.id();
	const panelId = `${id}-panel`;
	const headId = `${id}-head`;
	const nowId = `${id}-now`;
	let panel = $state<HTMLElement>();

	async function toggle(): Promise<void> {
		if (read !== undefined) {
			asked = undefined;
			return;
		}
		const now = { for: readFor, read: { kind: 'loading' } satisfies Read };
		asked = now;
		const answer = await comments.threadChange(thread.id, shown, asOf);
		if (asked !== now) return;
		asked = {
			for: now.for,
			read: answer.ok
				? { kind: 'loaded', change: answer.value }
				: { kind: 'failed', message: describeApiError(answer.error) }
		};
		await tick();
		if (panel !== undefined && !panel.hidden) revealInFooter(panel);
	}
</script>

<button
	type="button"
	class="small quiet"
	aria-expanded={read !== undefined}
	aria-controls={panelId}
	aria-label="{read === undefined ? 'Show' : 'Hide'} the change to {name}"
	onclick={() => void toggle()}
>
	{read === undefined ? 'Show the change' : 'Hide the change'}
</button>
<div class="thread-change" id={panelId} hidden={read === undefined} bind:this={panel}>
	{#if read?.kind === 'loading'}
		<p class="muted" aria-busy="true">Reading its lines…</p>
	{:else if read?.kind === 'failed'}
		<p role="alert">{read.message}</p>
	{:else if read?.kind === 'loaded'}
		{@const change = read.change}
		{#if change.change.kind === 'changed' || change.change.kind === 'now' || change.change.kind === 'before'}
			{@const said =
				change.change.kind === 'now'
					? describeLinesNow(change.change.lines, change.from)
					: change.change.kind === 'before'
						? describeBeforeTheChange(change.change.why)
						: ''}
			<p class="muted head" id={headId}>
				{describeThreadChangeHead(change.from, change.change.kind)}
			</p>
			{#if said !== ''}
				<p class="head" id={nowId}>{said}</p>
			{/if}
			<table
				class="read-only-lines card"
				aria-labelledby={headId}
				aria-describedby={said === '' ? undefined : nowId}
			>
				<colgroup>
					<col class="number-column" />
					<col class="number-column" />
					<col class="marker-column" />
					<col />
				</colgroup>
				<tbody>
					{#each change.change.blocks as block, b (b)}
						{#if block.kind === 'hidden'}
							<tr class="folded">
								<td colspan="4" class="muted">{describeFoldedLines(block.old)}</td>
							</tr>
						{:else}
							{@const words = changedWordsIn(block.lines, readOnlyLineForWords, false)}
							{#each block.lines as line, l (l)}
								<tr class={line.kind}>
									<td class="number">{line.kind === 'added' ? '' : line.old}</td>
									<td class="number">{line.kind === 'deleted' ? '' : line.new}</td>
									<td class="marker">
										{#if line.kind === 'added'}<span aria-hidden="true">+</span><span
												class="visually-hidden"
											>
												Added
											</span>{:else if line.kind === 'deleted'}<span aria-hidden="true">
												−
											</span><span class="visually-hidden">Removed</span>{/if}
									</td>
									<td
										class="code"
										use:drawLine={{
											text: line.text,
											changed: line.kind !== 'context',
											words: words(line)
										}}
									></td>
								</tr>
							{/each}
						{/if}
					{/each}
				</tbody>
			</table>
		{:else}
			<p class="muted">
				{describeNoThreadChange(change.change, change.from, shown)}
			</p>
		{/if}
	{/if}
</div>

<style>
	.thread-change {
		flex-basis: 100%;
		margin-top: var(--space-4);
	}

	p {
		margin: 0;
		font-size: var(--size-small);
	}

	.head {
		margin-bottom: var(--space-4);
	}

	table {
		overflow: hidden;
	}

	.folded td {
		padding: 0 var(--space-8);
		font-family: var(--font-body);
		font-size: var(--size-small);
		background: var(--color-subtle);
	}
</style>
