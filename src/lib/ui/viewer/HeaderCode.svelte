<!--
	A declaration's header drawn as code (DESIGN 8.3, 8.7): in pieces, each in
	the colour the same code has in its file, or plain, with the words a change
	changed marked over the colours, added or removed, as on a changed line
	(`header-colours.ts`). Its pieces are the same text however they are
	coloured, so colour arriving moves nothing. A tab is marked as the diff
	marks one, so the two line up and look alike. A run of it, the
	declaration's own name in Declarations changed, may be a link of its own,
	for the pointer, where the keyboard has its row's chip, which does the
	same; or, a container's name (`go`), one of the panel's stops for the
	keyboard itself.
-->
<script lang="ts">
	import { piecesAround, type HeaderPiece } from '#lib/core/code/header-colours.ts';

	let {
		pieces,
		marks = 'added',
		link,
		go,
		class: className = ''
	}: {
		pieces: readonly HeaderPiece[];
		/** How a changed word is marked: added, on the header now, or removed, on the old one. */
		marks?: 'added' | 'removed';
		/** A run of the text drawn as a link: where it starts, how long it is, and what it does. */
		link?:
			| {
					readonly start: number;
					readonly length: number;
					/** The id of the element its address names, as a link on the page. */
					readonly target: string;
					readonly label: string;
					readonly title: string;
					readonly onclick: (event: MouseEvent) => void;
			  }
			| undefined;
		/** The key the link is a stop of the panel's keyboard by, when it is one. */
		go?: string | undefined;
		class?: string;
	} = $props();

	const TAB = '\t';

	const cut = $derived(
		link === undefined ? undefined : piecesAround(pieces, link.start, link.start + link.length)
	);
</script>

{#snippet text(value: string)}{#each value.split(TAB) as part, t (t)}{#if t > 0}<span class="tab">
				{TAB}
			</span>{/if}{part}{/each}{/snippet}

{#snippet run(
	list: readonly HeaderPiece[]
)}{#each list as piece, j (j)}{#if piece.changed && marks === 'added'}<ins class="changed-word">
				<span class={piece.kind === undefined ? undefined : `code-${piece.kind}`}>
					{@render text(piece.text)}
				</span>
			</ins>{:else if piece.changed}<del class="changed-word">
				<span class={piece.kind === undefined ? undefined : `code-${piece.kind}`}>
					{@render text(piece.text)}
				</span>
			</del>{:else if piece.kind !== undefined}<span class="code-{piece.kind}">
				{@render text(piece.text)}
			</span>{:else}{@render text(piece.text)}{/if}{/each}{/snippet}

<code class="header-code {className}">
	{#if cut === undefined || link === undefined}{@render run(pieces)}{:else}{@render run(
			cut.before
		)}<a
			class="own"
			href="#{link.target}"
			tabindex="-1"
			data-go={go === undefined ? undefined : ''}
			data-key={go}
			aria-label={link.label}
			title={link.title}
			onclick={link.onclick}
		>
			{@render run(cut.within)}
		</a>{@render run(cut.after)}{/if}
</code>

<style>
	ins.changed-word {
		background: var(--color-diff-added-word);
		text-decoration: none;
	}

	del.changed-word {
		background: var(--color-diff-removed-word);
		text-decoration: none;
	}

	/* The declaration's own name goes to its lines: quietly underlined as a link, in its code's colours. */
	a.own {
		color: inherit;
		text-decoration: underline dotted;
		text-decoration-color: var(--color-muted);
		text-underline-offset: 0.2em;
	}

	a.own:hover {
		text-decoration-style: solid;
		text-decoration-color: var(--color-accent);
	}
</style>
