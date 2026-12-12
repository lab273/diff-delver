<!--
	Declarations changed (DESIGN 8.7): the declarations a section, or a file,
	changes, as diff delver found them in the code, under a heading that says
	what it lists. Each row is the declaration's header on one line, with its
	parameters shortened to (…) on a phone, and its state as a word; a
	container not itself listed is shown muted above what it holds; a
	signature change shows the old header under the new, with the words it
	changed marked as on a changed line. Each row goes to its lines, and a row
	whose lines are split between groups names the others as quiet links. On a
	phone the header is cut short before its state is, and where else it is
	listed goes on a line of its own. A
	long list shows its first rows and "and N more". Open to begin with,
	unless `folded`, as a file's own block is, where the file's lines below say
	the same; folded, its heading still counts its rows.
-->
<script lang="ts">
	import type { DeclarationRowView, GroupKeyView } from '#lib/api/schemas.ts';
	import { oneLine, shortParameters, stateWords } from '#lib/core/code/declaration-words.ts';
	import { blockLines, rowLimit } from '#lib/core/viewer/declaration-lines.ts';
	import { lineWordChanges, type TextRange } from '#lib/core/viewer/changed-words.ts';
	import { parseLineText } from '#lib/core/line-text.tiny.ts';
	import type { EscapedPath } from '#lib/core/path-bytes.ts';
	import { shownPath } from '#lib/core/shown-path.tiny.ts';
	import PathText from '#lib/ui/PathText.svelte';
	import { tick } from 'svelte';

	let {
		id,
		of,
		files,
		folded,
		groupName,
		ongo,
		ongroup
	}: {
		/** A name for its parts on the page, unique on it. */
		id: string;
		/** What it is of, for its name: a section's name or a file's path. */
		of: string;
		files: readonly { readonly path: EscapedPath; readonly rows: readonly DeclarationRowView[] }[];
		/** Whether it starts folded: a file's own, or a section's of one file. */
		folded: boolean;
		/** The name of another group a row is also listed in. */
		groupName: (group: GroupKeyView) => string;
		/** Goes to a row's lines. */
		ongo: (path: EscapedPath, row: DeclarationRowView) => void;
		/** Goes to another group that lists a row. */
		ongroup: (group: GroupKeyView) => void;
	} = $props();

	/** Opened or closed by the reader; until then, as `folded` says. */
	let toggled = $state<boolean | undefined>();
	const open = $derived(toggled ?? !folded);
	let unfolded = $state(false);
	const count = $derived(files.reduce((n, f) => n + f.rows.length, 0));
	const laid = $derived(blockLines(files, rowLimit(count, unfolded)));

	/** The header's text in pieces, the words changed marked, for a signature change. */
	interface Piece {
		readonly text: string;
		readonly changed: boolean;
	}

	function pieces(text: string, ranges: readonly TextRange[] | undefined): readonly Piece[] {
		if (ranges === undefined || ranges.length === 0) return [{ text, changed: false }];
		const out: Piece[] = [];
		let at = 0;
		for (const r of ranges) {
			if (r.start > at) out.push({ text: text.slice(at, r.start), changed: false });
			out.push({ text: text.slice(r.start, r.start + r.length), changed: true });
			at = r.start + r.length;
		}
		if (at < text.length) out.push({ text: text.slice(at), changed: false });
		return out;
	}

	function signature(
		row: DeclarationRowView
	): { now: readonly Piece[]; was: readonly Piece[] } | undefined {
		if (row.state.kind !== 'signature changed') return undefined;
		const was = oneLine(row.state.old);
		const now = oneLine(row.header);
		const before = parseLineText(was);
		const after = parseLineText(now);
		const words =
			before.ok && after.ok ? lineWordChanges(before.value, after.value, true) : undefined;
		return { now: pieces(now, words?.added), was: pieces(was, words?.removed) };
	}

	/** Shows every row, with the keyboard on the first that was not shown. */
	async function showAll(): Promise<void> {
		const before = laid.lines.filter((line) => line.kind === 'row').length;
		unfolded = true;
		await tick();
		document.getElementById(`${id}-rows`)?.querySelectorAll<HTMLElement>('a.go')[before]?.focus();
	}

	function stateOf(row: DeclarationRowView): string {
		return stateWords(row.state, (path) => shownPath(path));
	}
</script>

<section class="declarations" aria-label="Declarations changed in {of}">
	<h3 class="label">
		<button
			type="button"
			class="quiet small"
			aria-expanded={open}
			aria-controls="{id}-rows"
			onclick={() => (toggled = !open)}
		>
			<span class="chevron" aria-hidden="true"></span>
			Declarations changed
			<span class="muted">{count}</span>
		</button>
	</h3>
	<div id="{id}-rows" hidden={!open}>
		<ul class="bare">
			{#each laid.lines as line, i (i)}
				{#if line.kind === 'file'}
					<li class="file"><PathText path={line.path} /></li>
				{:else if line.kind === 'context'}
					<li class="context" class:inside={line.depth === 1} class:deeper={line.depth > 1}>
						<code class="full">{oneLine(line.header)}</code>
						<code class="short">{shortParameters(line.header, line.name)}</code>
					</li>
				{:else}
					{@const row = line.row}
					{@const file = files.find((f) => f.rows.includes(row))}
					{@const signed = signature(row)}
					<li class="row" class:inside={line.depth === 1} class:deeper={line.depth > 1}>
						<div class="line">
							<a
								class="go"
								href="#{id}-rows"
								aria-label="{stateOf(row)}: {oneLine(row.header)}. Go to its lines"
								onclick={(event) => {
									event.preventDefault();
									if (file !== undefined) ongo(file.path, row);
								}}
							>
								{#if signed === undefined}
									<code class="full">{oneLine(row.header)}</code>
								{:else}
									<code class="full">
										{#each signed.now as piece, j (j)}{#if piece.changed}<ins class="changed-word">
													{piece.text}
												</ins>{:else}{piece.text}{/if}{/each}
									</code>
								{/if}
								<code class="short">{shortParameters(row.header, row.name)}</code>
							</a>
							<span class="state">{stateOf(row)}</span>
						</div>
						{#if row.others.length > 0}
							<span class="others">
								{#each row.others as other, j (j)}
									<a
										class="quiet aside"
										href="#{id}-rows"
										onclick={(event) => {
											event.preventDefault();
											ongroup(other);
										}}
									>
										also in {groupName(other)}
									</a>
								{/each}
							</span>
						{/if}
						{#if signed !== undefined}
							<div class="was">
								<span class="muted">was</span>
								<code class="full">
									{#each signed.was as piece, j (j)}{#if piece.changed}<del class="changed-word">
												{piece.text}
											</del>{:else}{piece.text}{/if}{/each}
								</code>
								<code class="short">
									{row.state.kind === 'signature changed'
										? shortParameters(row.state.old, row.name)
										: ''}
								</code>
							</div>
						{/if}
					</li>
				{/if}
			{/each}
		</ul>
		{#if laid.more > 0}
			<button type="button" class="quiet small" onclick={showAll}>
				and {laid.more} more
			</button>
		{/if}
	</div>
</section>

<style>
	.declarations {
		margin-block: var(--space-8) var(--space-12);
		max-width: 100%;
	}

	h3 {
		margin: 0;
	}

	ul {
		margin: var(--space-4) 0 0;
	}

	li {
		overflow-wrap: anywhere;
	}

	/* Indented under what holds it: one step, or two for anything deeper. */
	li.inside {
		padding-inline-start: var(--space-16);
	}

	li.deeper {
		padding-inline-start: var(--space-32);
	}

	li + li {
		margin-top: var(--space-2);
	}

	.file {
		margin-top: var(--space-8);
		font-size: var(--size-small);
		font-weight: var(--weight-semibold);
	}

	code {
		font-family: var(--font-code);
		font-size: var(--size-code);
		font-variant-ligatures: none;
		letter-spacing: var(--code-spacing);
	}

	/* The code is underlined, not the space between its two forms. */
	.row a {
		text-decoration: none;
	}

	.row a code {
		text-decoration: underline;
	}

	.context code {
		color: var(--color-muted);
	}

	.state {
		margin-inline-start: var(--space-8);
		font-size: var(--size-small);
		font-weight: var(--weight-semibold);
	}

	.row .aside {
		margin-inline-start: var(--space-8);
	}

	/* On a wide window, the row and where else it is are one line. */
	.line {
		display: inline;
	}

	.was {
		padding-inline-start: var(--space-16);
	}

	ins.changed-word {
		background: var(--color-diff-added-word);
		text-decoration: none;
	}

	del.changed-word {
		background: var(--color-diff-removed-word);
		text-decoration: none;
	}

	.short {
		display: none;
	}

	/* On a phone, each row is one line, with its parameters shortened. */
	@media (max-width: 40rem) {
		.full {
			display: none;
		}

		.short {
			display: inline;
		}

		li {
			white-space: nowrap;
			overflow: hidden;
			text-overflow: ellipsis;
		}

		/* The header gives way, cut short, before the state, which always shows. */
		.line {
			display: flex;
			align-items: baseline;
		}

		.line > a {
			min-width: 0;
			overflow: hidden;
			text-overflow: ellipsis;
		}

		/* Where else it is, on a line of its own, so the header has the width. */
		.others {
			display: block;
			overflow: hidden;
			text-overflow: ellipsis;
		}

		.others .aside:first-child {
			margin-inline-start: 0;
		}

		.state {
			flex-shrink: 0;
		}
	}
</style>
