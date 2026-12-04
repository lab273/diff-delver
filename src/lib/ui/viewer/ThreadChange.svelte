<!--
	A thread's change (DESIGN 6.5): on a thread of an earlier review whose
	code changed since, "Show the change" draws, in place and read only, its
	lines as they were in the version it was last spoken to against what is
	at their place in the version shown, with a few lines around them, the
	thread's unchanged lines between folded away. Asked of the daemon when
	opened, never with the page; "Hide the change" puts it away.
-->
<script lang="ts">
	import type { EarlierThreadView, ThreadChangeView } from '#lib/api/schemas.ts';
	import { describeApiError } from '#lib/api/client.ts';
	import {
		describeFoldedLines,
		describeNoThreadChange,
		describeThreadChangeHead
	} from '#lib/core/review/thread-change.ts';
	import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';
	import { drawLine } from './draw-line.ts';
	import type { Comments } from './comments.svelte.ts';

	let {
		thread,
		comments,
		shown,
		name
	}: {
		thread: EarlierThreadView;
		comments: Comments;
		/** The version the page shows. */
		shown: RevisionNumber;
		/** The thread in words, for the button's name: "the comment from review 1 on After, line 10". */
		name: string;
	} = $props();

	type Read =
		| { readonly kind: 'loading' }
		| { readonly kind: 'failed'; readonly message: string }
		| { readonly kind: 'loaded'; readonly change: ThreadChangeView };
	let read = $state.raw<Read>();
	const panelId = $props.id();

	async function toggle(): Promise<void> {
		if (read !== undefined) {
			read = undefined;
			return;
		}
		const asked: Read = { kind: 'loading' };
		read = asked;
		const answer = await comments.threadChange(thread.id, shown);
		if (read !== asked) return;
		read = answer.ok
			? { kind: 'loaded', change: answer.value }
			: { kind: 'failed', message: describeApiError(answer.error) };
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
<div class="thread-change" id={panelId} hidden={read === undefined}>
	{#if read?.kind === 'loading'}
		<p class="muted" aria-busy="true">Reading its lines…</p>
	{:else if read?.kind === 'failed'}
		<p role="alert">{read.message}</p>
	{:else if read?.kind === 'loaded'}
		{@const change = read.change}
		<p class="muted head">{describeThreadChangeHead(change.from)}</p>
		{#if change.change.kind === 'changed'}
			<table
				class="read-only-lines card"
				aria-label="Its lines as they were in version {change.from}, against this version"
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
										use:drawLine={{ text: line.text, changed: line.kind !== 'context' }}
									></td>
								</tr>
							{/each}
						{/if}
					{/each}
				</tbody>
			</table>
		{:else}
			<p class="muted">
				{describeNoThreadChange(change.change.kind, change.earlier.side, change.from)}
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
