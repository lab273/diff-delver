<!--
	A definition's references (DESIGN 8.7), in the peek in the definition's
	place: the lines that use its name, listed as a search of the repository
	lists lines, grouped as the diff's changed lines, other lines of the
	diff's files and the rest of the repository, each group's files nearest
	first. A changed line goes to the diff; any other opens in the file reader,
	a step of the trail. While the index is read it says how far it has got,
	and it asks again. The list is one stop for Tab, and the arrow keys move
	within it; the keyboard is put on the nearest use when the list comes.
-->
<script lang="ts">
	import { describeApiError } from '#lib/api/client.ts';
	import type { ReferencesView } from '#lib/api/schemas.ts';
	import { indexWords } from '#lib/core/code/definition-words.ts';
	import {
		describeReferences,
		notReadYetWords,
		referenceGroupWords
	} from '#lib/core/code/references.ts';
	import type { LineNumber } from '#lib/core/line-number.tiny.ts';
	import type { EscapedPath } from '#lib/core/path-bytes.ts';
	import type { ReportId } from '#lib/core/report-id.tiny.ts';
	import type { Side } from '#lib/core/side.tiny.ts';
	import { pageClient } from '#lib/ui/client.ts';
	import PathText from '#lib/ui/PathText.svelte';
	import { tick } from 'svelte';
	import FoundLine from './FoundLine.svelte';
	import { referencesQuery, type PeekAsk } from './peek.ts';

	let {
		id,
		ask,
		onopen,
		onchange,
		ondefinition
	}: {
		id: ReportId;
		ask: PeekAsk;
		/** Opens a line in the file reader, a step of the trail. */
		onopen: (path: EscapedPath, side: Side, line: LineNumber) => void;
		/** Goes to a line the Delve changes, in the diff. */
		onchange: (path: EscapedPath, side: Side, line: LineNumber) => void;
		/** Shows the definition in the peek again. */
		ondefinition: () => void;
	} = $props();

	/** How often the index's progress is asked for while it is read. */
	const ASK_AGAIN_MS = 1000;
	/** How long it waits to ask again while files' code is not read yet, and how many times at most. */
	const NOT_READ_AGAIN_MS = 3000;
	const NOT_READ_TRIES = 3;

	let answer = $state.raw<ReferencesView>();
	let problem = $state('');
	let list: HTMLElement | undefined = $state();
	/** The line Tab stops at in the list: the one last moved to, or the first. */
	let lastLine: string | undefined = $state();
	/** Whether it asks again for files whose code is not read yet. */
	let askingAgain = $state(false);

	const found = $derived(answer?.found.kind === 'found' ? answer.found : undefined);
	const index = $derived(
		answer === undefined || answer.index === null ? undefined : indexWords(answer.index)
	);
	const keys = $derived(
		found === undefined
			? []
			: found.groups.flatMap(({ files }) =>
					files.flatMap((file) => file.lines.map((line) => lineKey(file.path, line.number)))
				)
	);
	const tabStop = $derived(lastLine !== undefined && keys.includes(lastLine) ? lastLine : keys[0]);

	function lineKey(path: EscapedPath, line: LineNumber): string {
		return `${String(line)}:${path}`;
	}

	$effect(() => {
		const query = referencesQuery(ask);
		const report = id;
		let stopped = false;
		const abandoned = (): boolean => stopped;
		let timer: ReturnType<typeof setTimeout> | undefined;
		/** How many times it has waited to ask again for files not read yet. */
		let tries = 0;
		answer = undefined;
		problem = '';
		askingAgain = false;
		if (query === undefined) {
			problem = 'This definition can no longer be looked up. Close this and choose it again.';
			return;
		}
		const askNow = async (): Promise<void> => {
			const read = await pageClient().findReferences(report, query);
			if (stopped) return;
			if (!read.ok) {
				problem = describeApiError(read.error);
				return;
			}
			const first = answer === undefined;
			answer = read.value;
			const now = read.value.found;
			// Only the waits for files not read yet count against their tries, not those for the index.
			askingAgain = now.kind === 'found' && now.notReadYet > 0 && tries < NOT_READ_TRIES - 1;
			if (read.value.index?.kind === 'building') {
				timer = setTimeout(() => void askNow(), ASK_AGAIN_MS);
			} else if (askingAgain) {
				tries += 1;
				timer = setTimeout(() => void askNow(), NOT_READ_AGAIN_MS);
			}
			if (first) {
				await tick();
				// The keyboard goes to the nearest use, unless it went elsewhere meanwhile.
				const dialog = list?.closest('dialog');
				const active = document.activeElement;
				if (
					!abandoned() &&
					(active === null || active === document.body || dialog?.contains(active))
				) {
					lineButtons()[0]?.focus({ preventScroll: true });
				}
			}
		};
		void askNow();
		return () => {
			stopped = true;
			if (timer !== undefined) clearTimeout(timer);
		};
	});

	function lineButtons(): HTMLButtonElement[] {
		return list === undefined ? [] : [...list.querySelectorAll<HTMLButtonElement>('button')];
	}

	/** Moves among the lines with the arrow keys, Home and End. */
	function onListKeydown(event: KeyboardEvent): void {
		if (event.ctrlKey || event.metaKey || event.altKey) return;
		const buttons = lineButtons();
		const at = buttons.findIndex((b) => b === document.activeElement);
		if (at < 0) return;
		const to =
			event.key === 'ArrowDown'
				? Math.min(buttons.length - 1, at + 1)
				: event.key === 'ArrowUp'
					? Math.max(0, at - 1)
					: event.key === 'Home'
						? 0
						: event.key === 'End'
							? buttons.length - 1
							: undefined;
		if (to === undefined) return;
		event.preventDefault();
		buttons[to]?.focus();
	}
</script>

<p class="muted looked">
	{ask.references?.side === 'old' ? 'Before the changes' : 'After the changes'}{found !==
		undefined && !found.local
		? ' · Found by name'
		: ''}
</p>
{#if index !== undefined}
	<p class="index" role="status">{index}</p>
{/if}
<div class="peek-body" aria-busy={answer === undefined && problem === ''}>
	{#if problem !== ''}
		<p role="alert">{problem}</p>
	{:else if answer === undefined}
		<p role="status">Finding its uses…</p>
	{:else if answer.found.kind === 'not read'}
		<p>
			{answer.found.later
				? 'This file’s code is not read yet. Try again in a moment.'
				: 'This file’s code was not read, as generated or too large, so its uses cannot be found.'}
		</p>
	{:else if answer.found.kind === 'gone'}
		<p>This definition is no longer there. Close this and choose the name again.</p>
	{:else if found !== undefined}
		<p role="status">
			{describeReferences({
				lines: found.lines,
				files: found.files,
				stopped: found.stopped ?? undefined
			})}
		</p>
		{#if found.notReadYet > 0}
			<p class="muted">{notReadYetWords(found.notReadYet, askingAgain)}</p>
		{/if}
		<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
		<div
			class="uses"
			role="region"
			aria-label="Lines that use it"
			bind:this={list}
			onkeydown={onListKeydown}
		>
			{#each found.groups as { group, files } (group)}
				<section aria-labelledby={`uses-${group}`}>
					<h3 id={`uses-${group}`}>{referenceGroupWords(group)}</h3>
					{#each files as file (file.path)}
						<section class="file">
							<h4 class="path"><PathText path={file.path} /></h4>
							<ul class="bare">
								{#each file.lines as line (line.number)}
									<li>
										<FoundLine
											number={line.number}
											text={line.text}
											cutBefore={line.cutBefore}
											cutAfter={line.cutAfter}
											marks={line.marks}
											tabindex={lineKey(file.path, line.number) === tabStop ? 0 : -1}
											onfocus={() => {
												lastLine = lineKey(file.path, line.number);
											}}
											onclick={() => {
												const side = answer?.side ?? 'new';
												if (group === 'changed')
													onchange(file.diffPath ?? file.path, side, line.number);
												else onopen(file.path, side, line.number);
											}}
										/>
									</li>
								{/each}
							</ul>
						</section>
					{/each}
				</section>
			{/each}
		</div>
	{/if}
	<div class="actions">
		<button type="button" class="quiet tool" onclick={ondefinition}>Show the definition</button>
	</div>
</div>

<style>
	.looked,
	.index {
		margin: 0;
		padding: 0 var(--space-16);
	}

	.index {
		margin-top: var(--space-8);
	}

	.peek-body {
		overflow: auto;
		padding: var(--space-8) var(--space-16) var(--space-16);
	}

	.peek-body p {
		margin: 0 0 var(--space-8);
	}

	h3 {
		margin: var(--space-12) 0 var(--space-4);
		font-size: var(--size-body);
	}

	h4 {
		margin: var(--space-8) 0 var(--space-4);
		font-size: var(--size-body);
		font-weight: var(--weight-regular);
	}

	.actions {
		margin-top: var(--space-12);
	}

	/* On a phone, each line is a target a finger can take. */
	@media (max-width: 40rem) {
		.uses :global(.result),
		.actions button {
			min-height: 2.75rem;
		}
	}
</style>
