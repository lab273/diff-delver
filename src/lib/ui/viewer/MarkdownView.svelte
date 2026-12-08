<!--
	A changed Markdown file drawn rendered, as GitHub shows it (DESIGN 8.4): the
	side after the change, a block with an added line marked by a green bar and
	one with only lines removed by a red one, and each block the change removed
	whole drawn where it was, struck through on red, unless the block that took
	its place is drawn with the words it added and removed marked. A block with
	something on its lines, a comment, a flag, an agent note, a question for the
	agent or an earlier comment, has a marker that says so and goes to it in the
	source. Footnotes are gathered at the end, under Footnotes, and fenced
	code is coloured by its fence's language once its colours come, drawn plain
	until then. Each block's line number
	leads to its source, as does a plain press on the block; the arrow keys move
	among the numbers, which are one stop for Tab. When a side cannot be drawn,
	the page draws the file's source instead, with why.

	A file is drawn rendered whole in its first part, and only in the whole
	diff, never the changes since. Source or Rendered is the setting
	`markdownView`, and `m` switches it. While a file is drawn rendered its
	lines are not (`Viewer.drawsAt`, `renderedAt`): the dock lists what is on
	them in full, and every way to them, Go to, `F` and `p`, draws the source
	first (`sourceForLines` in `go-to.svelte.ts`).
	`tests/support/rendered-markdown-lines.spec.ts` checks both,
	`markdown-render.test.ts` holds the sanitising to its rules in jsdom, and
	`tests/support/markdown-fixtures.ts` is the README the route's tests and J32
	draw.
-->
<script lang="ts">
	import { resolve } from '$app/paths';
	import { untrack } from 'svelte';
	import type { MarkdownSideView } from '#lib/api/schemas.ts';
	import { fencesIn } from '#lib/core/markdown/fences.ts';
	import {
		describeBlockMarks,
		thingsOnBlock,
		type MarkedKind,
		type OnLines
	} from '#lib/core/markdown/block-marks.ts';
	import { markdownBlocks } from '#lib/core/markdown/blocks.ts';
	import { pictureProblem } from '#lib/core/markdown/markdown-url.ts';
	import { richDiff, type MarkdownSide, type RichBlock } from '#lib/core/markdown/rich-diff.ts';
	import { drawnBlocks, type ContextOf, type DrawnItem } from './markdown-drawing.ts';
	import type { LineNumber } from '#lib/core/line-number.tiny.ts';
	import { parseLineNumber } from '#lib/core/line-number.tiny.ts';
	import type { PartIndex } from '#lib/core/part-index.tiny.ts';
	import { escapedRepoPath, resolveEscapedPath, type EscapedPath } from '#lib/core/path-bytes.ts';
	import type { RepoPath } from '#lib/core/repo-path.tiny.ts';
	import { RangeSet } from '#lib/core/range-set.ts';
	import type { Side } from '#lib/core/side.tiny.ts';
	import { MARKS, colourFences, markdownRenderer, missingPicture } from './markdown-render.ts';
	import { isPlainClick, ownControlAt, textSelected } from './reader-input.ts';
	import { fencesOf, type MarkdownRead, type SideFences } from './markdown-sides.ts';
	import type { BlockThing } from './block-thing.ts';
	import type { Comments } from './comments.svelte.ts';
	import type { Viewer } from './viewer.svelte.ts';

	let {
		viewer,
		at,
		path,
		name,
		comments,
		onsource,
		onthing,
		onopenfile,
		ontop
	}: {
		viewer: Viewer;
		at: PartIndex;
		/** The file's path in the diff. */
		path: EscapedPath;
		/** Its path as a person is shown it, in what is read out. */
		name: string;
		/** The reviewer's comments, whose markers the blocks show. */
		comments: Comments;
		/** Shows the source at a block's first line, with the keyboard on its number. */
		onsource: (side: Side, line: LineNumber) => void;
		/** Shows the source where something on a block's lines is, with the keyboard on it. */
		onthing: (thing: BlockThing) => void;
		/** Opens a file of the repository in the file reader, at a line when the link names one. */
		onopenfile: (path: EscapedPath, side: Side, line: LineNumber | undefined) => void;
		/** Brings an element to the top of the screen, as the page moves to anything of its own. */
		ontop: (element: HTMLElement) => void;
	} = $props();

	// The sides are read and kept by the viewer, which so knows when the file is drawn as its source.
	$effect(() => {
		const file = path;
		untrack(() => {
			void viewer.readMarkdown(file);
		});
	});
	const loading = $derived<MarkdownRead>(viewer.markdownOf(path) ?? { kind: 'waiting' });

	function sideOf(view: MarkdownSideView | null): (MarkdownSide & { path: RepoPath }) | undefined {
		if (view?.kind !== 'text') return undefined;
		const filePath = resolveEscapedPath(view.path);
		if (filePath === undefined) return undefined;
		const changed = RangeSet.fromIntervals(view.changed);
		return {
			path: filePath,
			lines: view.lines,
			blocks: markdownBlocks(view.lines),
			changed: (line) => changed.has(line)
		};
	}

	/** Both sides as drawn, read once each time they are read. */
	const sides = $derived.by(() => {
		if (loading.kind !== 'loaded' || loading.problem !== undefined) return undefined;
		return { before: sideOf(loading.sides.old), after: sideOf(loading.sides.new) };
	});

	/** Whether a side has a fenced code block that names a language, whose colours are asked for. */
	function hasColouredFence(side: MarkdownSide | undefined): boolean {
		return (side?.blocks ?? []).some((block) =>
			fencesIn(block.tokens).some((fence) => fence.language !== undefined)
		);
	}

	/** Each side's fenced code blocks' colours, by their numbers, for the version and file they were asked for. */
	let fenceColours = $state<
		{ readonly key: string; readonly sides: Record<Side, SideFences> | undefined } | undefined
	>();
	const coloursWanted = $derived(
		sides !== undefined &&
			viewer.colouring &&
			(hasColouredFence(sides.before) || hasColouredFence(sides.after))
	);
	const coloursKey = $derived(`${String(viewer.version)} ${path}`);

	// The fenced code's colours are asked for once its blocks are drawn, so they never hold them up.
	$effect(() => {
		if (!coloursWanted) return;
		const key = coloursKey;
		const file = path;
		untrack(() => {
			if (fenceColours?.key === key) return;
			fenceColours = { key, sides: undefined };
			void viewer.client
				.readMarkdownColours(viewer.id, { version: viewer.version, path: file })
				.then((read) => {
					if (fenceColours?.key !== key) return;
					// Code whose colours could not be had is drawn plain.
					fenceColours = {
						key,
						sides: read.ok
							? { old: fencesOf(read.value.old), new: fencesOf(read.value.new) }
							: { old: new Map(), new: new Map() }
					};
				});
		});
	});
	const colouringFences = $derived(
		coloursWanted && (fenceColours?.key !== coloursKey || fenceColours.sides === undefined)
	);
	const shownColours = $derived(
		coloursWanted && fenceColours?.key === coloursKey ? fenceColours.sides : undefined
	);

	const drawn = $derived.by((): readonly DrawnItem[] => {
		if (sides === undefined) return [];
		if (typeof window === 'undefined') return [];
		const renderer = markdownRenderer(window);
		const { before, after } = sides;
		const contextOf: ContextOf = (item) => {
			const filePath = item.side === 'old' ? before?.path : after?.path;
			if (filePath === undefined) return undefined;
			return {
				filePath,
				pictureAddress: (picture) =>
					viewer.client.imageAddress(viewer.id, {
						version: viewer.version,
						side: item.side,
						path: escapedRepoPath(picture),
						tree: '1'
					}),
				fileAddress: (file, line) => {
					const query = `file=${encodeURIComponent(file)}&side=${item.side}&version=${String(viewer.version)}${line === undefined ? '' : `&line=${String(line)}`}`;
					return resolve(`/diffs/[id]?${query}`, { id: viewer.id });
				},
				// Only the side shown has headings to go to: a removed block's are gone.
				headingId: item.mark === 'removed' ? undefined : (slug) => `markdown-${String(at)}:${slug}`,
				// Footnotes are in the same space as the headings, whose slugs have no colon.
				footnoteId: item.mark === 'removed' ? undefined : (name) => `markdown-${String(at)}:${name}`
			};
		};
		return drawnBlocks(renderer, richDiff(before, after), contextOf);
	});

	/** What is on the file's lines in the version shown, that a block's marker counts. */
	const things = $derived.by((): readonly (OnLines & { readonly thing: BlockThing })[] => {
		const all: (OnLines & { readonly thing: BlockThing })[] = [];
		const on = (kind: MarkedKind, anchor: AnchorLines, thing: BlockThing): void => {
			if (anchor.path !== path) return;
			all.push({ kind, side: anchor.side, first: anchor.first, last: anchor.last, thing });
		};
		for (const comment of comments.on(viewer.version, path).saved) {
			const kind = comment.kind === 'flag' ? 'flag' : 'comment';
			on(kind, comment.anchor, { kind, comment });
		}
		if (viewer.showNotes) {
			for (const note of viewer.notes) {
				if (!note.dismissed) on('note', note.anchor, { kind: 'note', note });
			}
		}
		for (const request of viewer.requests) {
			if (request.version === viewer.version && request.anchor.kind === 'lines')
				on('question', request.anchor, { kind: 'question', request });
		}
		for (const thread of viewer.threads) {
			if (thread.at !== null && thread.status !== 'resolved')
				on('thread', thread.at, { kind: 'thread', thread });
		}
		return all;
	});

	/** For each block drawn, what is on its lines, in the order its marker goes to them. */
	const marked = $derived(
		drawn.map(({ item, standsFor }) =>
			thingsOnBlock({ side: item.side, block: item.block, standsFor }, things)
		)
	);

	interface AnchorLines {
		readonly path: EscapedPath;
		readonly side: Side;
		readonly first: number;
		readonly last: number;
	}

	/** The block whose number Tab stops at. */
	let stop = $state(0);
	let container = $state<HTMLElement>();

	// The fenced code's colours are drawn on the blocks already drawn, so their
	// coming leaves an opened `<details>` open and the keyboard where it was.
	$effect(() => {
		const colours = shownColours;
		// Drawn again, the blocks are coloured again.
		if (container === undefined || drawn.length === 0) return;
		for (const block of container.querySelectorAll('.block[data-side]')) {
			const side = block.getAttribute('data-side') === 'old' ? 'old' : 'new';
			colourFences(block, (fence) => colours?.[side].get(fence));
		}
	});

	function numberAt(index: number): HTMLButtonElement | null {
		return container?.querySelector(`button.to-source[data-block="${String(index)}"]`) ?? null;
	}

	function toSource(item: RichBlock): void {
		onsource(item.side, item.block.first);
	}

	function onKey(event: KeyboardEvent, index: number): void {
		if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
		const to =
			event.key === 'ArrowDown'
				? index + 1
				: event.key === 'ArrowUp'
					? index - 1
					: event.key === 'Home'
						? 0
						: event.key === 'End'
							? drawn.length - 1
							: undefined;
		if (to === undefined || to < 0 || to >= drawn.length) return;
		event.preventDefault();
		stop = to;
		numberAt(to)?.focus();
	}

	let selectedAtPress = false;

	/** A link of the file's, or a plain press on a block, which leads to its source. */
	function onClick(event: MouseEvent): void {
		const target = event.target instanceof Element ? event.target : null;
		const link = target?.closest('a');
		if (link !== null && link !== undefined && container?.contains(link) === true) {
			const plain = !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
			const heading = link.getAttribute(MARKS.heading);
			if (heading !== null) {
				event.preventDefault();
				const found = document.getElementById(heading);
				if (found === null) return;
				found.focus({ preventScroll: true });
				ontop(found);
				return;
			}
			const file = link.getAttribute(MARKS.file);
			const side = link.closest('[data-side]')?.getAttribute('data-side');
			if (file !== null && plain && (side === 'old' || side === 'new')) {
				event.preventDefault();
				const escaped = resolveEscapedPath(file);
				if (escaped === undefined) return;
				const lineText = link.getAttribute(MARKS.line);
				const line = lineText === null ? undefined : parseLineNumber(Number(lineText));
				onopenfile(escapedRepoPath(escaped), side, line?.ok === true ? line.value : undefined);
			}
			return;
		}
		const atPress = selectedAtPress;
		selectedAtPress = false;
		if (container === undefined || !isPlainClick(event, atPress, textSelected())) return;
		if (ownControlAt(event.target, container) !== undefined) return;
		const block = target?.closest('[data-block-index]')?.getAttribute('data-block-index');
		const item = block === null || block === undefined ? undefined : drawn[Number(block)];
		if (item !== undefined) toSource(item.item);
	}

	/**
	 * A picture of the repository that does not load is drawn as its words and
	 * why, as the daemon says when it is asked again for the picture.
	 */
	function onPictureError(event: Event): void {
		const picture = event.target;
		if (!(picture instanceof HTMLImageElement)) return;
		const words = picture.getAttribute(MARKS.picture);
		if (words === null) return;
		const address = picture.src;
		void fetch(address, { credentials: 'same-origin' })
			.then(async (answer): Promise<string> => {
				const body: unknown = await answer.json();
				const error =
					typeof body === 'object' && body !== null && 'error' in body ? body.error : undefined;
				return typeof error === 'object' && error !== null && 'kind' in error
					? String(error.kind)
					: '';
			})
			.catch(() => '')
			.then((kind) => {
				if (picture.isConnected)
					picture.replaceWith(missingPicture(document, words, pictureProblem(kind)));
			});
	}

	function markWords(item: RichBlock): string {
		switch (item.mark) {
			case 'none':
				return '';
			case 'added':
				return 'Changed: ';
			case 'lines-removed':
				return 'Lines removed: ';
			case 'removed':
				return 'Removed: ';
		}
	}
</script>

{#if loading.kind === 'waiting'}
	<p class="about muted" aria-busy="true">Drawing {name} rendered…</p>
{:else if loading.kind === 'failed'}
	<div class="about retry">
		<p class="problem" role="alert">{loading.message}</p>
		<button
			type="button"
			onclick={() => {
				void viewer.readMarkdown(path);
				// The button goes while the sides come; focus stays in the part, on its name.
				document.getElementById(`part-${String(at)}-toggle`)?.focus();
			}}
		>
			Try again
		</button>
	</div>
{:else if loading.problem === undefined}
	<!-- The file's links and a press on a block, which leads to its source, are answered here; the numbers are its controls. -->
	<!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_click_events_have_key_events -->
	<div
		class="rendered"
		role="region"
		aria-label="{name}, rendered"
		aria-busy={colouringFences}
		bind:this={container}
		onpointerdown={() => {
			selectedAtPress = textSelected();
		}}
		onclick={onClick}
		onerrorcapture={onPictureError}
	>
		{#each drawn as { item, html, firstFootnote }, index (index)}
			{#if firstFootnote}
				<div class="footnotes"><h2>Footnotes</h2></div>
			{/if}
			<div class="block {item.mark}" data-side={item.side} data-block-index={index}>
				<button
					type="button"
					class="to-source quiet tool"
					data-block={index}
					tabindex={index === stop ? 0 : -1}
					aria-label="{markWords(item)}source at line {item.block.first}{item.side === 'old'
						? ' before the change'
						: ''}"
					onfocus={() => {
						stop = index;
					}}
					onkeydown={(event) => {
						onKey(event, index);
					}}
					onclick={() => {
						toSource(item);
					}}
				>
					{item.block.first}
				</button>
				<div class="content">
					{#if (marked[index]?.length ?? 0) > 0}
						{@const here = marked[index] ?? []}
						{@const words = describeBlockMarks(here)}
						<button
							type="button"
							class="marker small"
							aria-label="{words}: go to {here.length === 1 ? 'it' : 'the first'} in the source"
							onclick={() => {
								const first = here[0];
								if (first !== undefined) onthing(first.thing);
							}}
						>
							{words}
						</button>
					{/if}
					{#if item.mark !== 'none'}<span class="visually-hidden">{markWords(item)}</span>{/if}
					<!-- eslint-disable-next-line svelte/no-at-html-tags -- sanitised by markdownRenderer -->
					{@html html}
				</div>
			</div>
		{/each}
	</div>
{/if}

<style>
	.about {
		margin: 0;
		padding: var(--space-8) var(--space-12);
	}

	.retry {
		display: flex;
		flex-direction: column;
		align-items: start;
		gap: var(--space-8);
	}

	.retry p {
		margin: 0;
	}

	.rendered {
		padding: var(--space-8) 0;
		overflow-wrap: anywhere;
	}

	.block {
		display: grid;
		grid-template-columns: 3.5rem minmax(0, 1fr);
		align-items: start;
		border-left: 4px solid transparent;
	}

	.block.added {
		border-left-color: var(--color-added);
	}

	.block.lines-removed {
		border-left-color: var(--color-removed);
	}

	.block.removed {
		border-left-color: var(--color-removed);
		background: var(--color-diff-removed);
	}

	.block.removed .content {
		text-decoration: line-through;
	}

	.to-source {
		justify-self: end;
		margin: var(--space-8) var(--space-8) 0 0;
		padding: 0 var(--space-4);
		color: var(--color-muted);
		font-family: var(--font-code);
		font-size: var(--size-small);
		font-variant-ligatures: none;
	}

	.content {
		padding: 0 var(--space-16) 0 0;
		min-width: 0;
	}

	/* What is on a block's lines, at its top right, clear of its words. */
	.marker {
		float: right;
		margin: var(--space-8) 0 var(--space-4) var(--space-8);
	}

	/* The words a block that took a removed one's place added and removed. */
	.content :global(ins.word-added) {
		text-decoration: none;
		background: var(--color-diff-added-gutter);
		border-radius: var(--radius-small);
	}

	.content :global(del.word-removed) {
		background: var(--color-diff-removed-gutter);
		border-radius: var(--radius-small);
	}

	/* Words removed and the words put in their place, apart. */
	.content :global(del.word-removed:has(+ ins.word-added)) {
		margin-right: var(--space-2);
	}

	/* The file's own HTML: its look is GitHub's, within the design scale. */
	.content :global(h1),
	.content :global(h2) {
		padding-bottom: var(--space-4);
		border-bottom: 1px solid var(--color-border);
	}

	.content :global(h1),
	.content :global(h2),
	.content :global(h3),
	.content :global(h4),
	.content :global(h5),
	.content :global(h6) {
		/* As wide as the page, though a heading a link goes to takes the keyboard. */
		width: auto;
		margin: var(--space-16) 0 var(--space-8);
		scroll-margin-top: var(--bars-height, 0px);
	}

	.content :global(p),
	.content :global(ul),
	.content :global(ol),
	.content :global(blockquote),
	.content :global(table),
	.content :global(pre),
	.content :global(details),
	.content :global(dl) {
		margin: var(--space-8) 0;
	}

	.content :global(blockquote) {
		padding: 0 var(--space-12);
		color: var(--color-muted);
		border-left: 4px solid var(--color-border);
	}

	.content :global(pre) {
		padding: var(--space-12);
		overflow-x: auto;
		background: var(--color-subtle);
		border-radius: var(--radius);
	}

	.content :global(code),
	.content :global(kbd),
	.content :global(samp) {
		font-family: var(--font-code);
		font-variant-ligatures: none;
	}

	.content :global(pre code) {
		letter-spacing: var(--code-spacing);
	}

	.content :global(:not(pre) > code) {
		padding: 0 var(--space-4);
		background: var(--color-subtle);
		border-radius: var(--radius);
	}

	.content :global(table) {
		border-collapse: collapse;
	}

	.content :global(th),
	.content :global(td) {
		padding: var(--space-4) var(--space-12);
		border: 1px solid var(--color-border);
	}

	.content :global(th) {
		background: var(--color-subtle);
	}

	.content :global(img) {
		max-width: 100%;
		/* A height of its own would stretch a picture narrowed to the page. */
		height: auto;
	}

	/* Footnotes, gathered under Footnotes at the end, as GitHub draws them. */
	/* Laid out as a block is, its words in the column of the blocks' words. */
	.footnotes {
		display: grid;
		grid-template-columns: 3.5rem minmax(0, 1fr);
		margin-top: var(--space-16);
		border-left: 4px solid transparent;
	}

	.footnotes h2 {
		grid-column: 2;
		margin: 0 var(--space-16) var(--space-4) 0;
		padding-top: var(--space-8);
		color: var(--color-muted);
		font-size: var(--size-body);
		font-weight: var(--weight-semibold);
		border-top: 1px solid var(--color-border);
	}

	.content :global(sup.footnote-ref a) {
		padding: 0 var(--space-2);
	}

	.content :global(.footnote) {
		display: grid;
		grid-template-columns: 1.5rem minmax(0, 1fr);
		margin: var(--space-8) 0;
		font-size: var(--size-small);
	}

	.content :global(.footnote-number) {
		color: var(--color-muted);
	}

	.content :global(.footnote-body > :first-child) {
		margin-top: 0;
	}

	.content :global(.footnote-body > :last-child) {
		margin-bottom: 0;
	}

	.content :global(.footnote-back) {
		text-decoration: none;
	}

	.content :global(summary) {
		cursor: pointer;
	}

	.content :global(.picture-box) {
		display: inline-flex;
		flex-wrap: wrap;
		gap: 0 var(--space-4);
		align-items: baseline;
		padding: var(--space-2) var(--space-8);
		font-size: var(--size-small);
		border: 1px dashed var(--color-border);
		border-radius: var(--radius);
	}

	.content :global(.picture-where) {
		color: var(--color-muted);
	}

	/* In a file that runs the window's full width, the words keep the page's margin. */
	@media (max-width: 60rem) {
		.block {
			grid-template-columns: 2.5rem minmax(0, 1fr);
		}

		.footnotes {
			grid-template-columns: 2.5rem minmax(0, 1fr);
		}

		.footnotes h2 {
			margin-right: var(--page-margin);
		}

		.content {
			padding-right: var(--page-margin);
		}
	}
</style>
