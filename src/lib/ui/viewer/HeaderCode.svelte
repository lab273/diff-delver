<!--
	A declaration's header drawn as code (DESIGN 8.3, 8.7): in pieces, each in
	the colour the same code has in its file, or plain, with the words a change
	changed marked over the colours, added or removed, as on a changed line
	(`header-colours.ts`). Its pieces are the same text however they are
	coloured, so colour arriving moves nothing.
-->
<script lang="ts">
	import type { HeaderPiece } from '#lib/core/code/header-colours.ts';

	let {
		pieces,
		marks = 'added',
		class: className = ''
	}: {
		pieces: readonly HeaderPiece[];
		/** How a changed word is marked: added, on the header now, or removed, on the old one. */
		marks?: 'added' | 'removed';
		class?: string;
	} = $props();
</script>

<code class="header-code {className}">
	{#each pieces as piece, j (j)}{#if piece.changed && marks === 'added'}<ins class="changed-word">
				<span class={piece.kind === undefined ? undefined : `code-${piece.kind}`}>
					{piece.text}
				</span>
			</ins>{:else if piece.changed}<del class="changed-word">
				<span class={piece.kind === undefined ? undefined : `code-${piece.kind}`}>
					{piece.text}
				</span>
			</del>{:else if piece.kind !== undefined}<span class="code-{piece.kind}">
				{piece.text}
			</span>{:else}{piece.text}{/if}{/each}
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
</style>
