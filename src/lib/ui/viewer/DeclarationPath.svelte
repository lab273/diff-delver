<!-- A declaration group's repository-relative path, kept on one line. -->
<script lang="ts" module>
	const ELLIPSIS = '…';
	const graphemes = new Intl.Segmenter();
</script>

<script lang="ts">
	let { path }: { path: string } = $props();

	let available = $state<DOMRectReadOnly>();
	let fullSize = $state<DOMRectReadOnly>();
	let ellipsisSize = $state<DOMRectReadOnly>();
	let measure = $state<HTMLSpanElement>();
	let label = $state('');

	$effect(() => {
		const full = path;
		const node = measure?.firstChild;
		const width = available?.width ?? 0;
		label =
			node instanceof Text && fullSize !== undefined && fullSize.width > width && width > 0
				? shorten(full, node, width - (ellipsisSize?.width ?? 0))
				: full;
	});

	/** Keep as much as fits from both ends, measuring in the heading's actual font. */
	function shorten(full: string, node: Text, room: number): string {
		const starts = Array.from(graphemes.segment(full), ({ index }) => index);
		const range = document.createRange();
		function widthOf(start: number, end: number): number {
			range.setStart(node, start);
			range.setEnd(node, end);
			return range.getBoundingClientRect().width;
		}

		let kept = 0;
		let end = starts.length;
		while (kept < end) {
			const count = Math.ceil((kept + end) / 2);
			const head = starts[Math.ceil(count / 2)] ?? full.length;
			const tail = starts[starts.length - Math.floor(count / 2)] ?? full.length;
			if (widthOf(0, head) + widthOf(tail, full.length) <= room) kept = count;
			else end = count - 1;
		}
		const head = starts[Math.ceil(kept / 2)] ?? 0;
		const tail = starts[starts.length - Math.floor(kept / 2)] ?? full.length;
		return `${full.slice(0, head)}${ELLIPSIS}${full.slice(tail)}`;
	}
</script>

<span class="path" aria-hidden="true" bind:contentRect={available} dir="ltr">
	<span class="name" title={path}>{label || path}</span>
	<span class="measure">
		<span bind:this={measure} bind:contentRect={fullSize}>{path}</span><span
			bind:contentRect={ellipsisSize}
		>
			{ELLIPSIS}
		</span>
	</span>
</span>

<style>
	.path {
		position: relative;
		display: block;
		overflow: hidden;
	}

	.name {
		display: block;
		white-space: pre;
	}

	.measure {
		position: absolute;
		inset-inline-start: 0;
		inline-size: 0;
		overflow: hidden;
		visibility: hidden;
		white-space: pre;
	}

	.measure span {
		display: inline-block;
		inline-size: max-content;
	}
</style>
