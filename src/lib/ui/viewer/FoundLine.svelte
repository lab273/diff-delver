<!--
	One line found, as a list of lines found shows it (DESIGN 8.3, 8.7): its
	number, then its text, shortened around what was found when long, with
	what was found marked. A search of the repository lists them, and so do a
	definition's references. The list moves the keyboard among them.
-->
<script lang="ts">
	import type { LineNumber } from '#lib/core/line-number.tiny.ts';
	import type { LineText } from '#lib/core/line-text.tiny.ts';
	import { drawLine } from './draw-line.ts';

	let {
		number,
		text,
		cutBefore,
		cutAfter,
		marks,
		tabindex,
		onfocus,
		onclick
	}: {
		number: LineNumber;
		text: LineText;
		cutBefore: boolean;
		cutAfter: boolean;
		marks: readonly { readonly start: number; readonly length: number }[];
		tabindex: number;
		onfocus: () => void;
		onclick: () => void;
	} = $props();
</script>

<button type="button" class="result" {tabindex} {onfocus} {onclick}>
	<span class="number">
		<span class="visually-hidden">Line </span>{number}
	</span>
	<code>
		{#if cutBefore}<span class="cut" aria-hidden="true">…</span>{/if}<span
			use:drawLine={{
				text,
				changed: false,
				marks: marks.map((m) => ({ ...m, current: false }))
			}}
		></span>{#if cutAfter}<span class="cut" aria-hidden="true">…</span>{/if}
	</code>
</button>

<style>
	.result {
		display: grid;
		grid-template-columns: 6ch minmax(0, 1fr);
		align-items: baseline;
		width: 100%;
		text-align: left;
		border: 0;
		border-radius: 0;
		background: none;
		padding: 0;
		font-weight: inherit;
	}

	.result:hover {
		background: var(--color-hover);
	}

	.number {
		padding-right: var(--space-8);
		text-align: right;
		color: var(--color-muted);
		font-family: var(--font-code);
		font-variant-ligatures: none;
		font-size: var(--size-code);
	}

	.result code {
		font-family: var(--font-code);
		font-variant-ligatures: none;
		font-feature-settings:
			'calt' 0,
			'liga' 0;
		white-space: pre;
		overflow: hidden;
		text-overflow: ellipsis;
		font-size: var(--size-code);
		letter-spacing: var(--code-spacing);
		tab-size: 4;
	}

	.cut {
		color: var(--color-muted);
	}
</style>
