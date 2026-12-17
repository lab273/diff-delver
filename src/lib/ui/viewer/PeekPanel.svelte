<!--
	A peek at where a name is defined (DESIGN 8.7), over the review: nothing
	behind it moves, and closing it, or Back, leaves the page as it was. It
	shows the definition's header, file, line and side, a few of its lines,
	coloured, and whether this Delve changes it, with the other candidates one
	press away; or the list, when no one candidate is nearest; or what can be
	told of a name with no definition. Find references shows where the
	definition is used in its place (`PeekReferences.svelte`). On a phone it
	is a sheet along the foot, with the line's other names as buttons when a
	tap opened it.
-->
<script lang="ts">
	import BackToReview from './BackToReview.svelte';
	import { describeApiError } from '#lib/api/client.ts';
	import type { DefinitionView, FileReaderView, FoundDefinitionView } from '#lib/api/schemas.ts';
	import {
		indexWords,
		kindWords,
		nearnessWords,
		noDefinitionWords,
		sideWords
	} from '#lib/core/code/definition-words.ts';
	import type { ColourRun } from '#lib/core/highlight/colour-run.ts';
	import { LONGEST_LINE_TO_COLOUR } from '#lib/core/highlight/limits.ts';
	import { lineNumberOf, type LineNumber } from '#lib/core/line-number.tiny.ts';
	import type { EscapedPath } from '#lib/core/path-bytes.ts';
	import type { ReportId } from '#lib/core/report-id.tiny.ts';
	import type { Side } from '#lib/core/side.tiny.ts';
	import { FILE_PAGE_LINES } from '#lib/core/viewer/file-reader.ts';
	import { pageClient } from '#lib/ui/client.ts';
	import PathText from '#lib/ui/PathText.svelte';
	import { asWritten } from '#lib/core/code/declaration-words.ts';
	import { headerColours, headerPieces } from '#lib/core/code/header-colours.ts';
	import HeaderCode from './HeaderCode.svelte';
	import { drawLine } from './draw-line.ts';
	import { definitionQuery, fileName, type PeekAsk } from './peek.ts';
	import PeekReferences from './PeekReferences.svelte';

	let {
		id,
		ask,
		colour,
		sectionOf,
		onclose,
		onback,
		onopen,
		onchange,
		onagain
	}: {
		id: ReportId;
		ask: PeekAsk;
		colour: boolean;
		/** The section of the Delve a changed file is in, if any. */
		sectionOf: (path: EscapedPath) => string | undefined;
		onclose: () => void;
		/** In a reader, leave its entire trail as well as this peek. */
		onback: (() => void) | undefined;
		/** Opens the definition in the file reader. */
		onopen: (path: EscapedPath, side: Side, line: LineNumber, name?: string) => void;
		/** Goes to the change the Delve makes to it. */
		onchange: (path: EscapedPath, side: Side, line: LineNumber) => void;
		/** Peeks at another of the line's names in its place. */
		onagain: (ask: PeekAsk) => void;
	} = $props();

	/** Keep the definition in view with room to scroll in either direction. */
	let excerpt = $state<HTMLDivElement>();
	let excerptHeight = $state(0);
	let contentHeight = $state(0);
	let scrollTop = $state(0);

	function centreDefinition(): void {
		const row = excerpt?.querySelector<HTMLElement>('[aria-current="location"]');
		if (excerpt === undefined || row === null || row === undefined) return;
		excerpt.scrollTop = row.offsetTop - 2 * row.offsetHeight;
		excerpt.scrollLeft = 0;
	}

	$effect(() => {
		if (lines?.kind === 'text') centreDefinition();
	});

	/** How often the index's progress is asked for while it is read. */
	const ASK_AGAIN_MS = 1000;

	let dialog: HTMLDialogElement | undefined = $state();
	let answer = $state.raw<DefinitionView>();
	let problem = $state('');
	/** The candidate shown with its code, or none for the list. */
	let chosen = $state<number>();
	/** The side its code is shown from, when it is on both. */
	let shownSide = $state<Side>();
	let lines = $state.raw<FileReaderView>();
	let colours = $state.raw<ReadonlyMap<LineNumber, readonly ColourRun[]>>();
	/** Whether its lines, or their colours, are on their way. */
	let excerptBusy = $state(false);

	const found = $derived(answer?.found.kind === 'found' ? answer.found : undefined);
	const candidate = $derived(
		chosen === undefined || found === undefined ? undefined : found.candidates[chosen]
	);
	/** Where the candidate's code is shown from: its own side, or the other. */
	const place = $derived.by(() => {
		if (candidate === undefined) return undefined;
		const other = candidate.other;
		if (shownSide !== undefined && shownSide !== candidate.side && other !== null) {
			return { side: shownSide, path: other.path, first: other.first, last: other.last };
		}
		return {
			side: candidate.side,
			path: candidate.path,
			first: candidate.first,
			last: candidate.last
		};
	});
	const index = $derived(answer === undefined ? undefined : indexWords(answer.index));
	/**
	 * The candidate's header's colours: the daemon's, when its file's colours
	 * were ready, or else laid over its lines shown below once they and their
	 * colours arrive, so the header and its lines take their colours together.
	 */
	const headerRuns = $derived.by((): readonly ColourRun[] => {
		if (candidate === undefined || !colour) return [];
		if (candidate.colours.length > 0) return candidate.colours;
		const shown = lines;
		const runs = colours;
		if (place?.side !== candidate.side || shown?.kind !== 'text' || runs === undefined) return [];
		return headerColours(
			candidate.header,
			shown.lines
				.filter((line) => line.number >= candidate.first && line.number <= candidate.last)
				.map((line) => ({ text: line.text, runs: runs.get(line.number) ?? [] }))
		);
	});

	$effect(() => {
		dialog?.showModal();
	});

	// The answer, asked again while the index is read, until it is done.
	$effect(() => {
		if (ask.references !== undefined) return;
		const query = definitionQuery(ask);
		const report = id;
		let stopped = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		answer = undefined;
		problem = '';
		chosen = undefined;
		if (query === undefined) {
			problem = 'This name can no longer be looked up. Close this and choose it again.';
			return;
		}
		const askNow = async (): Promise<void> => {
			const read = await pageClient().findDefinition(report, query);
			if (stopped) return;
			if (!read.ok) {
				problem = describeApiError(read.error);
				return;
			}
			const before = answer;
			answer = read.value;
			// A new ranking starts again from what it shows first; the same one stays where it is.
			if (before === undefined || before.index.kind !== read.value.index.kind) {
				const now = read.value.found;
				chosen = now.kind === 'found' && now.showFirst ? 0 : undefined;
				shownSide = undefined;
			}
			if (read.value.index.kind === 'building') {
				timer = setTimeout(() => void askNow(), ASK_AGAIN_MS);
			}
		};
		void askNow();
		return () => {
			stopped = true;
			if (timer !== undefined) clearTimeout(timer);
		};
	});

	// The lines of the definition shown, coloured when the page colours code.
	$effect(() => {
		const at = place;
		lines = undefined;
		colours = undefined;
		excerptBusy = false;
		if (at === undefined) return;
		const report = id;
		const version = definitionQuery(ask)?.version;
		const withColour = colour;
		if (version === undefined) return;
		let stopped = false;
		const abandoned = (): boolean => stopped;
		const first = lineNumberOf(Math.max(1, at.first - Math.floor(FILE_PAGE_LINES / 2)));
		const last = lineNumberOf(first + FILE_PAGE_LINES - 1);
		const query = { version, path: at.path, side: at.side, first, last };
		excerptBusy = true;
		void pageClient()
			.readFile(report, query)
			.then(async (read) => {
				if (abandoned()) return;
				if (!read.ok) {
					excerptBusy = false;
					return;
				}
				lines = read.value;
				if (!withColour || read.value.kind !== 'text') {
					excerptBusy = false;
					return;
				}
				const spans = [{ first, last }];
				const coloured = await pageClient().readColours(report, {
					version,
					path: at.path,
					exact: '1',
					old: at.side === 'old' ? spans : [],
					new: at.side === 'new' ? spans : []
				});
				if (abandoned()) return;
				excerptBusy = false;
				if (!coloured.ok) return;
				const side = coloured.value[at.side];
				if (side?.kind === 'coloured')
					colours = new Map(side.lines.map((line) => [line.number, line.runs]));
			});
		return () => {
			stopped = true;
		};
	});

	function close(event: Event): void {
		event.preventDefault();
		onclose();
	}

	function choose(at: number): void {
		chosen = at;
		shownSide = undefined;
	}

	function where(definition: FoundDefinitionView, line = definition.first): string {
		return `${kindWords(definition.kind, definition.nearness)}, line ${String(line)}`;
	}

	/** Where a name with no definition was looked for, as the index had got. */
	function lookedIn(index: DefinitionView['index']): string {
		switch (index.kind) {
			case 'ready':
				return 'in this repository';
			case 'building':
				return 'in the files read so far';
			case 'too large':
			case 'failed':
				return 'in the files this Delve changes';
		}
	}

	/** Where the definition shown is used, in the peek in its place. */
	function findReferences(at: { side: Side; path: EscapedPath; first: LineNumber }): void {
		onagain({ ...ask, references: { side: at.side, path: at.path, line: at.first } });
	}

	/** The definition again, in the place of its references. */
	function showDefinition(): void {
		onagain({
			version: ask.version,
			side: ask.side,
			path: ask.path,
			exact: ask.exact,
			line: ask.line,
			name: ask.name,
			...(ask.column === undefined ? {} : { column: ask.column }),
			...(ask.others === undefined ? {} : { others: ask.others })
		});
	}

	/** Another of the line's names in its place, this one among the others now. */
	function again(name: string): void {
		const others = [ask.name, ...(ask.others ?? [])].filter(
			(other, at, all) => other !== name && all.indexOf(other) === at
		);
		// Where on the line the other is written is not known: any place of it may be meant.
		onagain({
			version: ask.version,
			side: ask.side,
			path: ask.path,
			exact: ask.exact,
			line: ask.line,
			name,
			others
		});
	}
</script>

<dialog
	bind:this={dialog}
	closedby="any"
	class="peek"
	aria-labelledby="peek-heading"
	oncancel={close}
>
	<header>
		<h2 id="peek-heading">
			{ask.references === undefined ? 'Definition of' : 'References to'}
			<code class="name">{ask.name}</code>
		</h2>
		<div class="returns">
			{#if onback !== undefined}
				<button type="button" onclick={onclose}>Back to file</button>
			{/if}
			<BackToReview onclick={onback ?? onclose} />
		</div>
	</header>
	{#if ask.references !== undefined}
		<PeekReferences {id} {ask} {onopen} {onchange} ondefinition={showDefinition} />
	{:else}
		{#if place?.side !== ask.side}
			<p class="muted looked">
				Looked up {ask.side === 'old' ? 'before the changes' : 'after the changes'}{place ===
					undefined && found?.byName === true
					? ' · Found by name'
					: ''}
			</p>
		{/if}
		{#if index !== undefined}
			<p class="index" role="status">{index}</p>
		{/if}
		<div class="peek-body" aria-busy={answer === undefined && problem === ''}>
			{#if problem !== ''}
				<p role="alert">{problem}</p>
			{:else if answer === undefined}
				<p role="status">Looking it up…</p>
			{:else if answer.found.kind === 'not read'}
				<p>
					{answer.found.later
						? 'File analysis pending. Try again shortly.'
						: 'This file’s code was not read, as generated or too large, so its names cannot be looked up.'}
				</p>
			{:else if answer.found.kind === 'none'}
				<p>
					No definition of <code class="name">{answer.name}</code> was found {lookedIn(
						answer.index
					)}.
				</p>
				{#each noDefinitionWords(answer.found) as said (said)}
					<p class="muted">{said}</p>
				{/each}
			{:else if found !== undefined && candidate !== undefined && place !== undefined}
				<p class="header">
					<HeaderCode pieces={headerPieces(asWritten(candidate.header), headerRuns)} />
				</p>
				<p class="where">
					<span class="path"><PathText path={place.path} /></span>
					<span class="muted">
						{where(candidate, place.first)} · {nearnessWords(candidate.nearness)}
					</span>
				</p>
				<p class="changed">
					<span class="muted">{sideWords(place.side)}{found.byName ? ' · Found by name' : ''}</span>
					{#if candidate.changedAt !== null}
						{@const at = candidate.changedAt}
						{@const section = sectionOf(candidate.path)}
						<button
							type="button"
							class="small"
							onclick={() => {
								onchange(candidate.path, candidate.side, at);
							}}
						>
							{section === undefined ? 'See change' : `See change in ${section}`}
						</button>
					{/if}
				</p>
				<!-- Keyboard users can scroll the code in both directions. -->
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<div
					class="excerpt"
					bind:this={excerpt}
					bind:clientHeight={excerptHeight}
					onscroll={(event) => {
						scrollTop = event.currentTarget.scrollTop;
					}}
					role="region"
					aria-label="Definition and surrounding code"
					aria-busy={excerptBusy}
					tabindex="0"
				>
					<div bind:offsetHeight={contentHeight}>
						{#if lines?.kind === 'text'}
							{#each lines.lines as line (line.number)}
								<div
									class="excerpt-row"
									aria-current={line.number === place.first ? 'location' : undefined}
								>
									<span class="gutter">{line.number}</span>
									{#if line.text.length > LONGEST_LINE_TO_COLOUR}
										<code class="excerpt-code">{line.text.slice(0, LONGEST_LINE_TO_COLOUR)}</code>
									{:else}
										<code
											class="excerpt-code"
											use:drawLine={{
												text: line.text,
												changed: false,
												runs: colours?.get(line.number)
											}}
										></code>
									{/if}
								</div>
							{/each}
						{/if}
					</div>
				</div>
				{#if contentHeight > excerptHeight}
					<div class="actions context">
						<button
							type="button"
							disabled={scrollTop <= 0}
							onclick={() => excerpt?.scrollBy(0, -excerptHeight * 0.8)}
						>
							↑ Lines above
						</button>
						<button type="button" onclick={centreDefinition}>Definition</button>
						<button
							type="button"
							disabled={scrollTop + excerptHeight >= contentHeight - 1}
							onclick={() => excerpt?.scrollBy(0, excerptHeight * 0.8)}
						>
							↓ Lines below
						</button>
					</div>
				{/if}
				<div class="actions">
					{#if found.candidates.length > 1}
						<button
							type="button"
							onclick={() => {
								chosen = undefined;
							}}
						>
							All {found.candidates.length + found.more} definitions
						</button>
					{/if}
					{#if candidate.other !== null}
						{@const other = place.side === 'old' ? 'new' : 'old'}
						<button
							type="button"
							onclick={() => {
								shownSide = other;
							}}
						>
							{other === 'old' ? 'Show before the changes' : 'Show after the changes'}
						</button>
					{/if}
				</div>
			{:else if found !== undefined}
				<p>
					{found.candidates.length + found.more} definitions of
					<code class="name">{answer.name}</code>, nearest first:
				</p>
				<ul class="bare candidates">
					{#each found.candidates as definition, at (at)}
						<li>
							<button
								type="button"
								class="candidate"
								onclick={() => {
									choose(at);
								}}
							>
								<HeaderCode
									class="header"
									pieces={headerPieces(
										asWritten(definition.header),
										colour ? definition.colours : []
									)}
								/>
								<span class="path"><PathText path={definition.path} /></span>
								<span class="muted">
									{where(definition)} · {nearnessWords(
										definition.nearness
									)}{definition.changedAt === null ? '' : ' · Changed in this Delve'}
								</span>
							</button>
						</li>
					{/each}
				</ul>
				{#if found.more > 0}
					<p class="muted">
						{found.more === 1
							? 'And one more, further away.'
							: `And ${String(found.more)} more, further away.`}
					</p>
				{/if}
			{/if}
			{#if ask.others !== undefined && ask.others.length > 0}
				<section class="others" aria-labelledby="peek-others">
					<h3 id="peek-others">Other names on this line</h3>
					<div class="other-names">
						{#each ask.others as name (name)}
							<button
								type="button"
								onclick={() => {
									again(name);
								}}
							>
								<code class="name">{name}</code>
							</button>
						{/each}
					</div>
				</section>
			{/if}
		</div>
		{#if candidate !== undefined && place !== undefined}
			<footer>
				<button
					type="button"
					onclick={() => {
						findReferences(place);
					}}
				>
					Find references to {candidate.name}
				</button>
				<button
					type="button"
					class="primary"
					onclick={() => {
						onopen(place.path, place.side, place.first, candidate.name);
					}}
				>
					Open {fileName(place.path)} at line {place.first}
				</button>
			</footer>
		{/if}
	{/if}
</dialog>

<style>
	.peek {
		width: min(48rem, calc(100% - var(--space-32)));
		padding: 0;
	}

	.peek[open] {
		display: flex;
		flex-direction: column;
	}

	.returns {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-8);
		margin-left: auto;
	}

	header {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-8);
		padding: var(--space-12) var(--space-16) 0;
	}

	h2 {
		margin: 0 auto 0 0;
		font-size: var(--size-body);
	}

	h3 {
		margin: 0 0 var(--space-8);
		font-size: var(--size-body);
	}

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

	.name,
	.header,
	.peek-body :global(.header-code),
	.excerpt {
		font-family: var(--font-code);
		font-variant-ligatures: none;
		font-size: var(--size-code);
	}

	.where {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-8);
	}

	.changed {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: var(--space-8);
	}

	.changed button {
		max-width: 100%;
		overflow-wrap: anywhere;
	}

	footer {
		display: flex;
		gap: var(--space-8);
		padding: var(--space-12) var(--space-16);
		border-top: 1px solid var(--color-border);
	}

	footer button {
		min-width: 0;
		overflow-wrap: anywhere;
	}

	.actions:empty {
		display: none;
	}

	.context {
		justify-content: space-between;
	}

	.context button {
		font-size: var(--size-code);
		padding-inline: var(--space-8);
	}

	.excerpt {
		position: relative;
		max-height: calc(10 * var(--line-code) + 2px);
		overflow: auto;
		overscroll-behavior: contain;
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		line-height: var(--line-code);
		letter-spacing: var(--code-spacing);
	}

	.excerpt-row {
		display: grid;
		grid-template-columns: 6.5ch 1fr;
		min-width: max-content;
	}

	.excerpt-row[aria-current] {
		background: var(--color-chosen);
		box-shadow: inset 3px 0 var(--color-accent);
	}

	.excerpt-row[aria-current] .gutter {
		background: transparent;
		color: var(--color-accent);
		font-weight: var(--weight-semibold);
	}

	.excerpt-code {
		white-space: pre;
		tab-size: 4;
		padding-inline: var(--space-12);
	}

	.gutter {
		padding-right: var(--space-8);
		text-align: right;
		color: var(--color-muted);
		background: var(--color-subtle);
	}

	.candidates li + li {
		margin-top: var(--space-4);
	}

	.candidate {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		width: 100%;
		text-align: left;
	}

	.others {
		margin-top: var(--space-16);
	}

	.other-names {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-8);
	}

	/* On a phone, a sheet along the foot, over the draft review, at most most of the window. */
	@media (max-width: 40rem) {
		.peek {
			width: 100%;
			max-width: 100%;
			max-height: 60vh;
			margin: auto 0 0;
			border-bottom-left-radius: 0;
			border-bottom-right-radius: 0;
		}

		.excerpt {
			max-height: calc(6 * var(--line-code) + 2px);
		}

		footer button {
			flex: 1;
			min-height: 2.75rem;
		}

		.other-names button,
		.actions button,
		header button {
			min-height: 2.75rem;
		}
	}
</style>
