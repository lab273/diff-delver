<script lang="ts">
	import type { FileReaderView, ReaderSearch } from '#lib/api/schemas.ts';
	import { marksOf, MOST_MARKS_ON_A_LONG_LINE } from '#lib/core/search/marks.ts';
	import { describeApiError } from '#lib/api/client.ts';
	import { LONGEST_LINE_TO_COLOUR } from '#lib/core/highlight/limits.ts';
	import { lineNumberOf, type LineNumber } from '#lib/core/line-number.tiny.ts';
	import type { ColourRun } from '#lib/core/highlight/colour-run.ts';
	import type { EscapedPath } from '#lib/core/path-bytes.ts';
	import type { ReportId } from '#lib/core/report-id.tiny.ts';
	import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';
	import type { Side } from '#lib/core/side.tiny.ts';
	import { FILE_PAGE_LINES } from '#lib/core/viewer/file-reader.ts';
	import { pageClient } from '#lib/ui/client.ts';
	import PathText from '#lib/ui/PathText.svelte';
	import { tick, untrack } from 'svelte';
	import { drawLine, drawPlainLine } from './draw-line.ts';

	let {
		id,
		version,
		path,
		side,
		line,
		search,
		colour,
		onclose,
		onswitch,
		onjump
	}: {
		id: ReportId;
		version: RevisionNumber;
		path: EscapedPath;
		side: Side;
		/** The line to open the file at and mark, as a search of the repository chooses. */
		line?: LineNumber | undefined;
		/** What that search looked for, marked wherever it is in the lines shown, and as the current match on the line marked. */
		search?: ReaderSearch | undefined;
		colour: boolean;
		onclose: () => void;
		onswitch: (path: EscapedPath, side: Side) => void;
		onjump: (path: EscapedPath, side: Side, line?: LineNumber) => void;
	} = $props();

	let dialog: HTMLDialogElement | undefined = $state();
	let body: HTMLElement | undefined = $state();
	/** The first line of the page that holds `at`. */
	function pageStart(at: LineNumber | undefined): LineNumber {
		return lineNumberOf(
			at === undefined ? 1 : 1 + Math.floor((at - 1) / FILE_PAGE_LINES) * FILE_PAGE_LINES
		);
	}
	// The reader is drawn again for another line, so only the first is needed.
	let first = $state(untrack(() => pageStart(line)));
	/** The line marked, until the person pages away from it. */
	const target = $derived(line !== undefined && first === pageStart(line) ? line : undefined);
	let file = $state.raw<FileReaderView>();
	let colours = $state.raw<ReadonlyMap<LineNumber, readonly ColourRun[]>>();
	let problem = $state('');
	let loading = $state(true);
	let colouring = $state(false);
	let lineInput = $state<number>();
	const other = $derived(side === 'old' ? 'new' : 'old');

	$effect(() => {
		dialog?.showModal();
	});

	$effect(() => {
		const from = first;
		const last = lineNumberOf(from + FILE_PAGE_LINES - 1);
		const client = pageClient();
		const query = { version, path, side, first: from, last };
		const report = id;
		const withColour = colour;
		const request = new AbortController();
		const abandoned = (): boolean => request.signal.aborted;
		loading = true;
		problem = '';
		colours = undefined;
		colouring = false;
		void client.readFile(report, query).then(async (read) => {
			if (abandoned()) return;
			loading = false;
			if (!read.ok) {
				problem = describeApiError(read.error);
				return;
			}
			file = read.value;
			if (body !== undefined) {
				// The reader may have scrolled sideways to a match; another page starts at its left.
				body.scrollTop = 0;
				body.scrollLeft = 0;
			}
			void tick().then(() => {
				const row = body?.querySelector('[aria-current="location"]');
				row?.scrollIntoView({ block: 'center' });
				if (body !== undefined) showSideways(body, row?.querySelector('mark.current'));
			});
			if (!withColour || read.value.kind !== 'text' || read.value.lines.length === 0) return;
			colouring = true;
			const spans = [{ first: from, last }];
			const result = await client.readColours(report, {
				version: query.version,
				path: query.path,
				exact: '1',
				old: query.side === 'old' ? spans : [],
				new: query.side === 'new' ? spans : []
			});
			if (abandoned()) return;
			colouring = false;
			const sideColours = result.ok ? result.value[query.side] : null;
			if (sideColours?.kind === 'coloured') {
				colours = new Map(sideColours.lines.map((line) => [line.number, line.runs]));
			}
		});
		return () => {
			request.abort();
		};
	});

	/**
	 * Scrolls the reader's lines sideways, and nothing else, so the first match
	 * on the line opened is in the middle of them when it is out of sight, as
	 * on a minified line; a jump, as the reader's other moves are.
	 */
	function showSideways(lines: HTMLElement, mark: Element | null | undefined): void {
		if (mark === null || mark === undefined) return;
		const box = lines.getBoundingClientRect();
		const found = mark.getBoundingClientRect();
		if (found.left >= box.left && found.right <= box.left + lines.clientWidth) return;
		const left = lines.scrollLeft + found.left - box.left;
		lines.scrollLeft = left - Math.max(0, (lines.clientWidth - found.width) / 2);
	}

	function pageAt(line: number): void {
		if (file === undefined || loading || line < 1 || line > file.lineCount) return;
		first = lineNumberOf(line);
	}

	function jump(event: SubmitEvent): void {
		event.preventDefault();
		if (lineInput !== undefined && Number.isSafeInteger(lineInput)) {
			pageAt(1 + Math.floor((lineInput - 1) / FILE_PAGE_LINES) * FILE_PAGE_LINES);
		}
	}

	function close(event: Event): void {
		event.preventDefault();
		onclose();
	}
</script>

<dialog bind:this={dialog} aria-labelledby="file-reader-heading" oncancel={close}>
	<header>
		<h2 id="file-reader-heading" class="path"><PathText {path} /></h2>
		<div class="actions">
			<span class="standing muted">
				{#if file !== undefined && !file.diffPath}
					This file is unchanged in this diff.
				{:else}
					{side === 'old' ? 'Before the changes' : 'After the changes'}
				{/if}
			</span>
			<button type="button" class="quiet tool" onclick={onclose}>Back to Delve</button>
			{#if file?.otherPath}
				{@const destination = file.otherPath}
				<button
					type="button"
					class="quiet tool"
					onclick={() => {
						onswitch(destination, other);
					}}
				>
					{other === 'old' ? 'Show before' : 'Show after'}
				</button>
			{/if}
			{#if file?.diffPath}
				{@const destination = file.diffPath}
				<button
					type="button"
					onclick={() => {
						onjump(destination, side);
					}}
				>
					Show in diff
				</button>
			{/if}
		</div>
	</header>
	<div class="reader-body" bind:this={body} aria-busy={loading || colouring}>
		{#if loading}
			<p role="status">Opening file…</p>
		{:else if problem !== ''}
			<p role="alert">{problem}</p>
		{:else if file !== undefined}
			{#if file.kind === 'binary'}
				<p>This is a binary file. It has no text preview.</p>
			{:else if file.kind === 'large'}
				<p>This file is too large to display. The file reader can show files up to 4 MB.</p>
			{:else if file.kind === 'submodule'}
				<p>This is a submodule. Its files belong to a separate repository.</p>
			{:else}
				{#if file.kind === 'symlink'}<p>Symbolic link target</p>{/if}
				{#if file.nonUtf8}<p>
						Some bytes are outside UTF-8 and are shown by their values, such as \xE9.
					</p>{/if}
				{#if file.lineCount === 0}<p>This file is empty.</p>{/if}
				{#each file.lines as { number, text, changed } (number)}
					{@const destination = file.diffPath}
					<div
						class="reader-row"
						class:changed
						class:target={number === target}
						aria-current={number === target ? 'location' : undefined}
					>
						{#if changed && destination !== null}
							<button
								type="button"
								class="gutter"
								aria-label="Show change at line {number} in the diff"
								onclick={() => {
									onjump(destination, side, number);
								}}
							>
								{side === 'old' ? '−' : '+'}
								{number}
							</button>
						{:else}
							<span class="gutter">{number}</span>
						{/if}
						{#if text.length > LONGEST_LINE_TO_COLOUR}
							<!-- Plain, so one line never makes an unbounded number of spans; its marks are bounded. -->
							<code
								class="reader-code"
								use:drawPlainLine={{
									text,
									marks:
										search === undefined
											? undefined
											: marksOf(
													text,
													search.search,
													search.matchCase,
													number === target,
													MOST_MARKS_ON_A_LONG_LINE
												)
								}}
							></code>
						{:else}
							<code
								class="reader-code"
								use:drawLine={{
									text,
									changed,
									runs: colours?.get(number),
									marks:
										search === undefined
											? undefined
											: marksOf(text, search.search, search.matchCase, number === target)
								}}
							></code>
						{/if}
					</div>
				{/each}
			{/if}
		{/if}
	</div>
	{#if file !== undefined && file.lineCount > FILE_PAGE_LINES}
		<footer>
			<button
				type="button"
				disabled={first === 1}
				aria-disabled={loading}
				onclick={() => {
					pageAt(first - FILE_PAGE_LINES);
				}}
			>
				Previous lines
			</button>
			<span role="status">
				Lines {first}–{Math.min(file.lineCount, first + FILE_PAGE_LINES - 1)} of {file.lineCount}
			</span>
			<button
				type="button"
				disabled={first + FILE_PAGE_LINES > file.lineCount}
				aria-disabled={loading}
				onclick={() => {
					pageAt(first + FILE_PAGE_LINES);
				}}
			>
				Next lines
			</button>
			<form onsubmit={jump}>
				<label for="reader-line">Go to line</label>
				<input
					id="reader-line"
					type="number"
					min="1"
					max={file.lineCount}
					bind:value={lineInput}
					required
				/>
				<button type="submit">Go</button>
			</form>
		</footer>
	{/if}
</dialog>

<style>
	dialog {
		width: min(80rem, calc(100% - var(--space-32)));
		padding: 0;
	}

	dialog[open] {
		display: flex;
		flex-direction: column;
	}

	header,
	footer {
		padding: var(--space-12) var(--space-16);
	}

	header {
		border-bottom: 1px solid var(--color-border);
	}

	h2 {
		margin: 0 0 var(--space-8);
		font-size: var(--size-body);
	}

	.actions,
	footer,
	form {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--space-8);
		margin: 0;
	}

	/* Where the file is from, then, on the right, what can be done. */
	.standing {
		margin-right: auto;
	}

	@media (max-width: 40rem) {
		.actions {
			justify-content: flex-end;
		}

		.standing {
			flex-basis: 100%;
		}
	}

	.reader-body {
		overflow: auto;
		min-height: 3.25rem;
	}

	/* At the dialog's foot, its rounded corners clip the number column's background. */
	.reader-body:last-child {
		border-bottom-left-radius: var(--radius);
		border-bottom-right-radius: var(--radius);
	}

	.reader-body p {
		margin: var(--space-12) var(--space-16);
	}

	.reader-row {
		display: grid;
		grid-template-columns: 6.5ch 1fr;
		align-items: baseline;
		min-width: max-content;
		font-family: var(--font-code);
		font-size: var(--size-code);
		line-height: var(--line-code);
		font-variant-ligatures: none;
		font-feature-settings:
			'calt' 0,
			'liga' 0;
		letter-spacing: var(--code-spacing);
	}

	.reader-code {
		white-space: pre;
		tab-size: 4;
		padding-inline: var(--space-12);
	}

	/* Kept at the left, so a line scrolled sideways, as to a search's match, still says its number. */
	.gutter {
		position: sticky;
		left: 0;
		padding: 0 var(--space-8) 0 0;
		text-align: right;
		color: var(--color-muted);
		background: var(--color-background);
		font: inherit;
	}

	button.gutter {
		display: block;
		border: 0;
		border-radius: 0;
		background: var(--color-hover);
		color: var(--color-text);
	}

	button.gutter:hover {
		background: var(--color-chosen);
		text-decoration: underline;
	}

	.changed,
	.changed:not(.target) span.gutter {
		background: var(--color-subtle);
	}

	/* The line a search of the repository opened the file at, marked on its number too. */
	.target,
	.target .gutter {
		background: var(--color-chosen);
	}

	.target .gutter {
		box-shadow: inset var(--space-4) 0 0 var(--color-accent);
	}

	footer {
		border-top: 1px solid var(--color-border);
	}

	form {
		margin-left: auto;
	}

	form input {
		width: 9ch;
	}
	@media (pointer: coarse) {
		header button,
		footer button {
			min-height: 2.75rem;
		}
	}
</style>
