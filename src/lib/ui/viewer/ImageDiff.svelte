<!--
	A changed image as pictures (DESIGN 8.4): each side it has, with its size in
	pixels and in bytes, read from diff delver's copy of the diff. An added or a
	deleted image shows its one side. An image changed in place is compared in
	the way the reviewer chose, the same for every image on the page: side by
	side; with a slider over the two, dragged or moved with the arrow keys to
	show more of either; onion skin, the image after over the one before, as
	see-through as the reviewer likes; or pixel difference, the pixels that
	changed in magenta over a faded copy of the image after, worked out in the
	page by the rule in `core/image/pixel-difference.ts`, with how many changed:
	raster images at their own size, their pixels drawn larger as the other ways
	draw them, and, when either side is an SVG, both as the page draws them, at
	the screen's own resolution, so the picture is as crisp as the SVG is in the
	other ways, and the count says how many times their size they were compared
	at. Images of different
	sizes are lined up at the top left, and the page says so. A side whose
	header gave its size in pixels is given its place at that size before its
	picture arrives, so nothing below it moves as it loads; one whose header
	did not is measured when it loads, as the browser reads it. So is the pixel
	difference's picture, while the pixels are compared, when both sides'
	headers gave their sizes and they are small enough to compare. Busy until
	what the chosen way shows is drawn, or has failed. In the changes since,
	its sides are named as the lines' are, "Review 1" and "Now"
	(`core/viewer/side-names.ts`).

	`tests/browser/image-place.spec.ts` checks where its pictures are placed
	before they load, and the scale an SVG is compared at.
-->
<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { SvelteSet } from 'svelte/reactivity';
	import type { ImageSideView, PartImageView } from '#lib/api/schemas.ts';
	import {
		COMPARE_MODES,
		compareModeName,
		type CompareMode
	} from '#lib/core/image/compare-modes.ts';
	import {
		describeComparedScale,
		describeDimensions,
		describeNotImage,
		describeTooLarge,
		drawnScale,
		sameDimensions,
		spanOf,
		type Dimensions
	} from '#lib/core/image/image-words.ts';
	import { MAX_IMAGE_SIZE, formatName } from '#lib/core/image/image-format.ts';
	import {
		comparable,
		comparedScale,
		MAX_COMPARED_PIXELS,
		pixelDifference,
		scaledBy,
		type PixelDifference,
		type Pixels
	} from '#lib/core/image/pixel-difference.ts';
	import { pixelCountOf } from '#lib/core/pixel-count.tiny.ts';
	import type { Side } from '#lib/core/side.tiny.ts';
	import { sideNames, type SideNames } from '#lib/core/viewer/side-names.ts';
	import { describeByteSize, formatCount } from '#lib/core/viewer/words.ts';

	let {
		image,
		address,
		name,
		mode,
		saving = false,
		names = sideNames(undefined),
		onmode
	}: {
		image: PartImageView;
		/** Where a side's image is read from. */
		address: (side: Side) => string;
		/** The file's path as a person is shown it, for what is read out. */
		name: string;
		/** How a changed image is compared: the reviewer's choice, for every image on the page. */
		mode: CompareMode;
		/** Whether that choice is being saved, so the images are busy until it is. */
		saving?: boolean;
		/** What each side is called: before and after, or in the changes since its start and now. */
		names?: SideNames;
		onmode: (mode: CompareMode) => void;
	} = $props();

	/** Each side's size in pixels, once a picture of it has loaded. */
	const loadedSizes = $state<Record<Side, Dimensions | undefined>>({
		old: undefined,
		new: undefined
	});
	/** A side's size in pixels as its header gave it, before any picture loads. */
	function headerSize(side: Side): Dimensions | undefined {
		const shown = image[side];
		return shown === null || !('dimensions' in shown) ? undefined : (shown.dimensions ?? undefined);
	}
	/**
	 * Each side's size in pixels: as the browser read it once its picture has
	 * loaded, and until then as its header gave it, so the first paint has it.
	 */
	const sizes = $derived<Record<Side, Dimensions | undefined>>({
		old: loadedSizes.old ?? headerSize('old'),
		new: loadedSizes.new ?? headerSize('new')
	});
	/** Each side the browser could not read. */
	let failed = $state<Record<Side, boolean>>({ old: false, new: false });
	/** Which pictures have loaded, as `<drawing>:<side>`. */
	const loaded = new SvelteSet<string>();

	/** Where the slider is: how much of the width, from the left, shows the image before. */
	let slider = $state(50);
	/** How much the image after shows over the one before, in onion skin, from 0 to 100. */
	let opacity = $state(50);

	const drawable = $derived(
		[image.old, image.new].some((side) => side?.kind === 'image' && side.drawable)
	);
	const both = $derived(image.old !== null && image.new !== null);

	/** The sides the file has, in order, each with what to call it. */
	const sides = $derived(
		(['old', 'new'] as const).flatMap((side) => {
			const shown = image[side];
			if (shown === null) return [];
			const label = both ? names[side].heading : side === 'old' ? 'Deleted' : 'Added';
			return [{ side, shown, label }];
		})
	);

	/** Whether either side is in a format that can be animated, of which only the first frame is drawn on a canvas. */
	const mayBeAnimated = $derived(
		(['old', 'new'] as const).some((side) => {
			const shown = image[side];
			return shown?.kind === 'image' && (shown.format === 'gif' || shown.format === 'webp');
		})
	);

	function isSvg(side: Side): boolean {
		const shown = image[side];
		return shown?.kind === 'image' && shown.format === 'svg';
	}
	/** Whether either side is an SVG, which the browser draws crisp at any size, so its pixels are compared as drawn. */
	const vector = $derived(isSvg('old') || isSvg('new'));
	const grounds = ['Transparent', 'White', 'Black', 'Magenta'] as const;
	let background = $state<(typeof grounds)[number]>('Transparent');

	/**
	 * How many of the screen's pixels the page has to each of its own, which
	 * an SVG's pixel difference is drawn at. An image is drawn only once its
	 * part's lines are fetched, in the browser, never by the server. It is read
	 * once: after a zoom or a move to another screen, the pixels are compared
	 * at the new resolution when pixel difference is next chosen or the page
	 * loaded again.
	 */
	const pixelRatio = typeof window === 'undefined' ? 1 : window.devicePixelRatio;

	/** Whether the two sides can be compared other than side by side: both are pictures the browser reads. */
	const comparing = $derived(
		image.old?.kind === 'image' && image.new?.kind === 'image' && !failed.old && !failed.new
	);
	const shownMode = $derived<CompareMode>(comparing ? mode : 'side-by-side');

	/** The pictures and controls, and each way's button. */
	let container = $state<HTMLDivElement>();
	const buttons = $state<Partial<Record<CompareMode, HTMLButtonElement>>>({});

	// A slider with the focus goes when the way changes, by its button or by
	// `i`: the focus goes to the button of the way now chosen, not to the page.
	$effect.pre(() => {
		const now = shownMode;
		const active = document.activeElement;
		const held =
			active instanceof HTMLInputElement &&
			active.type === 'range' &&
			untrack(() => container)?.contains(active) === true;
		if (!held) return;
		void tick().then(() => {
			if (container?.contains(document.activeElement) === true) return;
			buttons[now]?.focus();
		});
	});

	const scale = $derived(
		drawnScale(
			sides.flatMap(({ side }) => {
				const size = sizes[side];
				return size === undefined ? [] : [size];
			})
		)
	);
	const span = $derived(
		sizes.old !== undefined && sizes.new !== undefined ? spanOf(sizes.old, sizes.new) : undefined
	);
	const differ = $derived(
		sizes.old !== undefined && sizes.new !== undefined && !sameDimensions(sizes.old, sizes.new)
			? { before: sizes.old, after: sizes.new }
			: undefined
	);

	/**
	 * Which pictures a mode draws: side by side its own, the slider and onion
	 * skin the same two, one over the other.
	 */
	type Drawing = 'apart' | 'stacked';

	/** Whether this side's picture, as a mode draws it, has yet to load. */
	function waiting(drawnIn: Drawing, side: Side, shown: ImageSideView): boolean {
		return shown.kind === 'image' && !failed[side] && !loaded.has(`${drawnIn}:${side}`);
	}

	/** What comparing the pixels found, while the reviewer compares them. */
	type Difference =
		| { readonly kind: 'working' }
		| {
				readonly kind: 'found';
				readonly found: PixelDifference;
				/** The images' size together, as their own pixels, which the picture is drawn at as the other ways draw them. */
				readonly span: Dimensions;
				/** How many times their own size they were compared at (`comparedScale`). */
				readonly factor: number;
				readonly painted: boolean;
		  }
		| { readonly kind: 'too-large'; readonly span: Dimensions }
		| { readonly kind: 'failed'; readonly why: CompareFailure };
	/**
	 * Why the pixels could not be compared: the browser could not read an image,
	 * one has no size in pixels, or the browser could not draw them or read
	 * their pixels back, as when it has not the memory.
	 */
	type CompareFailure = 'unreadable' | 'no-size' | 'not-drawn';
	let difference = $state<Difference>({ kind: 'working' });

	const busy = $derived.by(() => {
		switch (shownMode) {
			case 'side-by-side':
			case 'slider':
			case 'onion-skin':
				return sides.some(({ side, shown }) =>
					waiting(shownMode === 'side-by-side' ? 'apart' : 'stacked', side, shown)
				);
			case 'pixel-difference':
				return (
					difference.kind === 'working' || (difference.kind === 'found' && !difference.painted)
				);
		}
	});

	/**
	 * A side's picture once it has loaded, with its size known but not yet
	 * decoded to pixels; undefined when the browser cannot read it.
	 */
	function loadedPicture(where: string): Promise<HTMLImageElement | undefined> {
		const picture = new Image();
		const done = new Promise<HTMLImageElement | undefined>((resolve) => {
			picture.onload = () => {
				resolve(picture);
			};
			picture.onerror = () => {
				resolve(undefined);
			};
		});
		picture.src = where;
		return done;
	}

	/** Whether a picture has a size in pixels to compare: an SVG without one may not. */
	function hasSize(picture: HTMLImageElement): boolean {
		return picture.naturalWidth > 0 && picture.naturalHeight > 0;
	}

	function sizeOf(picture: HTMLImageElement): Dimensions {
		return {
			width: pixelCountOf(picture.naturalWidth),
			height: pixelCountOf(picture.naturalHeight)
		};
	}

	/**
	 * A picture's pixels, as a canvas draws them at `factor` times its own size,
	 * its pixels squares when `blocky`, as a raster image drawn larger is shown,
	 * and an SVG drawn crisp at that size; this may throw, as when the browser
	 * has not the memory. Only the canvas is rounded to whole pixels: the picture
	 * is drawn at exactly `factor` times its size, so two sides of different
	 * sizes are drawn at the same scale and what did not move lines up.
	 */
	function pixelsOf(
		picture: HTMLImageElement,
		own: Dimensions,
		factor: number,
		blocky: boolean
	): Pixels | undefined {
		const size = scaledBy(own, factor);
		const canvas = document.createElement('canvas');
		canvas.width = size.width;
		canvas.height = size.height;
		const context = canvas.getContext('2d', { willReadFrequently: true });
		if (context === null) return undefined;
		context.imageSmoothingEnabled = !blocky;
		context.drawImage(picture, 0, 0, own.width * factor, own.height * factor);
		return { ...size, data: context.getImageData(0, 0, canvas.width, canvas.height).data };
	}

	// The pixels are compared each time the reviewer asks for it, from the two
	// pictures loaded again, which the browser has already: their sizes are
	// checked before either is drawn, and anything that goes wrong drawing or
	// comparing them is said, never left working.
	$effect(() => {
		if (shownMode !== 'pixel-difference') return;
		const run = { stopped: false };
		const [before, after] = untrack(() => {
			difference = { kind: 'working' };
			return [address('old'), address('new')];
		});
		void (async () => {
			const pictures = await Promise.all([loadedPicture(before), loadedPicture(after)]);
			if (run.stopped) return;
			difference = compared(pictures[0], pictures[1]);
		})().catch(() => {
			if (!run.stopped) difference = { kind: 'failed', why: 'not-drawn' };
		});
		return () => {
			run.stopped = true;
		};
	});

	/** What comparing two loaded pictures finds, or why they could not be compared. */
	function compared(a: HTMLImageElement | undefined, b: HTMLImageElement | undefined): Difference {
		if (a === undefined || b === undefined) return { kind: 'failed', why: 'unreadable' };
		if (!hasSize(a) || !hasSize(b)) return { kind: 'failed', why: 'no-size' };
		const [own, ownAfter] = [sizeOf(a), sizeOf(b)];
		loadedSizes.old ??= own;
		loadedSizes.new ??= ownAfter;
		const drawn = drawnScale([own, ownAfter]);
		const factor = comparedScale(own, ownAfter, vector, drawn, pixelRatio);
		const [sizeBefore, sizeAfter] = [scaledBy(own, factor), scaledBy(ownAfter, factor)];
		if (!comparable(sizeBefore, sizeAfter)) {
			return { kind: 'too-large', span: spanOf(own, ownAfter) };
		}
		try {
			const pixelsBefore = pixelsOf(a, own, factor, drawn > 1 && !isSvg('old'));
			const pixelsAfter = pixelsOf(b, ownAfter, factor, drawn > 1 && !isSvg('new'));
			if (pixelsBefore === undefined || pixelsAfter === undefined) {
				return { kind: 'failed', why: 'not-drawn' };
			}
			return {
				kind: 'found',
				found: pixelDifference(pixelsBefore, pixelsAfter),
				span: spanOf(own, ownAfter),
				factor,
				painted: false
			};
		} catch {
			return { kind: 'failed', why: 'not-drawn' };
		}
	}

	/**
	 * The place the comparison's picture will take, held while the pixels are
	 * compared so nothing below moves when it is drawn, with how many times
	 * their size they will be compared at and so how many pixels: known only
	 * when both sides' sizes are, and only when they are small enough to
	 * compare, since images too large end in words. A comparison that fails
	 * ends in words too, and the place goes with it.
	 */
	const reserved = $derived.by(() => {
		if (sizes.old === undefined || sizes.new === undefined || span === undefined) return undefined;
		if (span.width === 0 || span.height === 0) return undefined;
		const factor = comparedScale(sizes.old, sizes.new, vector, scale, pixelRatio);
		const [before, after] = [scaledBy(sizes.old, factor), scaledBy(sizes.new, factor)];
		if (!comparable(before, after)) return undefined;
		const compared = spanOf(before, after);
		return { span, factor, area: compared.width * compared.height };
	});

	/** ", compared at 6 times their size", after the count, or nothing at the images' own size. */
	function comparedAt(factor: number): string {
		const words = describeComparedScale(factor);
		return words === undefined ? '' : `, ${words}`;
	}

	/** What the page says when the pixels could not be compared. */
	function failureText(why: CompareFailure): string {
		switch (why) {
			case 'unreadable':
				return 'The pixels could not be compared: the browser could not read one of the images. Compare them side by side instead.';
			case 'no-size':
				return 'The pixels could not be compared: one of the images has no size in pixels, as an SVG without a width and a height may not. Compare them side by side instead.';
			case 'not-drawn':
				return 'The pixels could not be compared: the browser could not draw the images to read their pixels. Compare them side by side instead.';
		}
	}

	/** Draws what comparing the pixels found on its canvas, or says why it could not. */
	function paint(canvas: HTMLCanvasElement, found: PixelDifference) {
		const draw = (shown: PixelDifference): void => {
			if (difference.kind !== 'found' || difference.found !== shown) return;
			try {
				canvas.width = shown.width;
				canvas.height = shown.height;
				const context = canvas.getContext('2d');
				if (context === null) throw new Error('No 2D context');
				const data = new Uint8ClampedArray(shown.data);
				context.putImageData(new ImageData(data, shown.width, shown.height), 0, 0);
				difference = { ...difference, painted: true };
			} catch {
				difference = { kind: 'failed', why: 'not-drawn' };
			}
		};
		draw(found);
		return { update: draw };
	}

	function onload(drawnIn: Drawing, side: Side, event: Event): void {
		const element = event.currentTarget;
		if (!(element instanceof HTMLImageElement)) return;
		loadedSizes[side] ??= {
			width: pixelCountOf(element.naturalWidth),
			height: pixelCountOf(element.naturalHeight)
		};
		loaded.add(`${drawnIn}:${side}`);
	}

	/** Moves the slider to where the pointer is over the pictures. */
	function slideTo(event: PointerEvent): void {
		const target = event.currentTarget;
		if (!(target instanceof HTMLElement)) return;
		const box = target.getBoundingClientRect();
		if (box.width === 0) return;
		const at = ((event.clientX - box.left) / box.width) * 100;
		slider = Math.round(Math.min(100, Math.max(0, at)));
	}

	/** How wide a picture of this many pixels across is drawn; unset when it has no width. */
	function drawnWidth(width: number | undefined): string | undefined {
		return width === undefined || width === 0 ? undefined : `${String(width * scale)}px`;
	}

	/** A side's width as a share of the area both are drawn in. */
	function share(side: Side): string | undefined {
		const size = sizes[side];
		return size === undefined || span === undefined || span.width === 0
			? undefined
			: `${String((size.width / span.width) * 100)}%`;
	}

	/** What a side is: "PNG, 48 × 32 pixels, 140 bytes", or "Not an image: binary file, 140 bytes". */
	function facts(side: Side, shown: ImageSideView): string {
		if (shown.kind === 'unavailable-vector')
			return 'Vector drawable, ' + describeByteSize(shown.size);
		if (shown.kind === 'other') return describeNotImage(shown.what, shown.size);
		const size = sizes[side];
		return [
			shown.kind === 'image' && shown.drawable ? 'Vector drawable' : formatName(shown.format),
			...(size === undefined ? [] : [describeDimensions(size)]),
			describeByteSize(shown.size)
		].join(', ');
	}
</script>

{#snippet heldCount(area: number, factor: number)}
	<!-- The longest words the count can end with, unseen, so the line has its
	final height while the pixels are compared, however it wraps. -->
	<span class="line held" aria-hidden="true">
		<strong>{formatCount(area)} of {formatCount(area)} pixels changed</strong>{comparedAt(factor)},
		shown in magenta over a faded copy of the image {names.new.inSentence}.
		{#if mayBeAnimated}
			If an image is animated, only its first frame is compared.
		{/if}
	</span>
	<span class="line held" aria-hidden="true">
		No pixels changed: {image.sameBytes
			? `the file's bytes are the same ${names.old.inSentence} and ${names.new.inSentence}.`
			: 'the two images look the same, though their files differ.'}
		{#if mayBeAnimated}
			If an image is animated, only its first frame is compared.
		{/if}
	</span>
{/snippet}

<div
	class="images"
	data-ground={vector && shownMode !== 'pixel-difference' ? background : undefined}
	aria-busy={busy || saving}
	bind:this={container}
>
	{#if drawable}
		<details open>
			<summary>Vector preview</summary>
			{@render pictures()}
		</details>
	{:else}
		{@render pictures()}
	{/if}
</div>

{#snippet pictures()}
	{@const chooseGround = vector && shownMode !== 'pixel-difference'}
	{#if comparing || chooseGround}
		<div class="modes">
			{#if comparing}
				<div class="switch" role="group" aria-label="Compare the images of {name}">
					{#each COMPARE_MODES as each (each)}
						<button
							type="button"
							class="small"
							bind:this={buttons[each]}
							aria-pressed={mode === each}
							onclick={() => {
								onmode(each);
							}}
						>
							{compareModeName(each)}
						</button>
					{/each}
				</div>
				<span class="muted" aria-hidden="true"><kbd>i</kbd> switches</span>
			{/if}
			{#if chooseGround}
				<div class="grounds" role="group" aria-label="Background for {name}">
					<span class="muted">Background</span>
					{#each grounds as colour (colour)}
						<button
							type="button"
							aria-label={colour}
							title={colour}
							aria-pressed={background === colour}
							onclick={() => {
								background = colour;
							}}
						>
							<span class="swatch" data-ground={colour}></span>
						</button>
					{/each}
				</div>
			{/if}
		</div>
	{/if}
	{#if differ !== undefined}
		<p class="note">
			The image changed size, from {describeDimensions(differ.before)} to {describeDimensions(
				differ.after
			)}, so the two are lined up at their top left corners.
		</p>
	{/if}
	{#if shownMode === 'side-by-side'}
		<div class="side-by-side">
			{#each sides as { side, shown, label } (side)}
				<figure>
					<figcaption>
						<strong>{label}</strong>
						<span class="muted">{facts(side, shown)}</span>
					</figcaption>
					{#if shown.kind === 'other'}
						<!-- No picture: its caption says what it is. -->
					{:else if shown.kind === 'unavailable-vector'}
						<p class="about muted">No preview. {shown.problem} See the XML below.</p>
					{:else if shown.kind === 'too-large'}
						{@const tooLarge = describeTooLarge(shown.size, MAX_IMAGE_SIZE)}
						<p class="about muted">
							Too large to show: {tooLarge.size}. diff delver shows images of up to {tooLarge.largest}.
						</p>
					{:else if failed[side]}
						<p class="about muted">
							This image could not be drawn: the browser could not read it as {shown.format ===
							'svg'
								? 'an'
								: 'a'}
							{formatName(shown.format)} image.
						</p>
					{:else}
						{@const size = sizes[side]}
						<div class="frame">
							<img
								src={address(side)}
								alt="{label}: {name}"
								width={size?.width}
								height={size?.height}
								class:enlarged={scale > 1}
								style:width={drawnWidth(size?.width)}
								onload={(event) => {
									onload('apart', side, event);
								}}
								onerror={() => {
									failed[side] = true;
								}}
							/>
						</div>
					{/if}
				</figure>
			{/each}
		</div>
	{:else if shownMode === 'slider' || shownMode === 'onion-skin'}
		{@const overlay = shownMode}
		<p class="captions">
			{#each sides as { side, shown, label } (side)}
				<span><strong>{label}</strong> <span class="muted">{facts(side, shown)}</span></span>
			{/each}
		</p>
		<div class="frame">
			<div
				role="presentation"
				class="stack"
				class:sliding={overlay === 'slider'}
				style:width={drawnWidth(span?.width)}
				style:aspect-ratio={span === undefined || span.width === 0 || span.height === 0
					? undefined
					: `${String(span.width)} / ${String(span.height)}`}
				onpointerdown={(event) => {
					if (overlay !== 'slider') return;
					event.currentTarget.setPointerCapture(event.pointerId);
					slideTo(event);
				}}
				onpointermove={(event) => {
					if (overlay === 'slider' && event.buttons === 1) slideTo(event);
				}}
			>
				<div class="layer">
					<img
						src={address('old')}
						alt="{names.old.heading}: {name}"
						width={sizes.old?.width}
						height={sizes.old?.height}
						class:enlarged={scale > 1}
						style:width={share('old')}
						draggable="false"
						onload={(event) => {
							onload('stacked', 'old', event);
						}}
						onerror={() => {
							failed.old = true;
						}}
					/>
				</div>
				<div
					class="layer after"
					style:clip-path={overlay === 'slider' ? `inset(0 0 0 ${String(slider)}%)` : undefined}
					style:opacity={overlay === 'onion-skin' ? String(opacity / 100) : undefined}
				>
					<img
						src={address('new')}
						alt="{names.new.heading}: {name}"
						width={sizes.new?.width}
						height={sizes.new?.height}
						class:enlarged={scale > 1}
						style:width={share('new')}
						draggable="false"
						onload={(event) => {
							onload('stacked', 'new', event);
						}}
						onerror={() => {
							failed.new = true;
						}}
					/>
				</div>
				{#if overlay === 'slider'}
					<div class="divider" style:left="{slider}%"></div>
				{/if}
			</div>
		</div>
		<div class="control">
			<span aria-hidden="true">{names.old.heading}</span>
			{#if overlay === 'slider'}
				<input
					type="range"
					min="0"
					max="100"
					step="1"
					bind:value={slider}
					aria-label="Slider between the image {names.old
						.inSentence}, on the left, and the image {names.new.inSentence}, on the right: {name}"
					aria-valuetext="{slider}% {names.old.inSentence}, {100 - slider}% {names.new.inSentence}"
				/>
			{:else}
				<input
					type="range"
					min="0"
					max="100"
					step="1"
					bind:value={opacity}
					aria-label="How much the image {names.new.inSentence} shows over the one {names.old
						.inSentence}: {name}"
					aria-valuetext="{names.new.heading} shown at {opacity}%"
				/>
			{/if}
			<span aria-hidden="true">{names.new.heading}</span>
		</div>
	{:else}
		<p class="captions">
			{#each sides as { side, shown, label } (side)}
				<span><strong>{label}</strong> <span class="muted">{facts(side, shown)}</span></span>
			{/each}
		</p>
		{#if difference.kind === 'found'}
			{@const found = difference.found}
			<p class="count">
				<span class="line">
					{#if found.changed === 0 && image.sameBytes}
						No pixels changed: the file's bytes are the same {names.old.inSentence} and {names.new
							.inSentence}.
					{:else if found.changed === 0}
						No pixels changed: the two images look the same, though their files differ.
					{:else}
						<strong>
							{formatCount(found.changed)} of {formatCount(found.compared)} pixels changed
						</strong>{comparedAt(difference.factor)}, shown in magenta over a faded copy of the
						image {names.new.inSentence}.
					{/if}
					{#if mayBeAnimated}
						If an image is animated, only its first frame is compared.
					{/if}
				</span>
				{@render heldCount(found.width * found.height, difference.factor)}
			</p>
			<div
				class="frame light-ground"
				role="img"
				aria-label="The pixels that changed in {name}, in magenta"
			>
				<canvas
					use:paint={found}
					class:enlarged={difference.factor === 1 && scale > 1}
					style:width={drawnWidth(difference.span.width)}
					style:aspect-ratio="{difference.span.width} / {difference.span.height}"
				></canvas>
			</div>
		{:else if difference.kind === 'too-large'}
			<p class="about muted">
				These images are too large to compare pixel by pixel: {describeDimensions(difference.span)}
				together, and diff delver compares up to {formatCount(MAX_COMPARED_PIXELS)} pixels. Compare them
				side by side, with the slider or in onion skin instead.
			</p>
		{:else if difference.kind === 'failed'}
			<p class="about muted">{failureText(difference.why)}</p>
		{:else if reserved !== undefined}
			<p class="count">
				<span class="line muted">Comparing the pixels…</span>
				{@render heldCount(reserved.area, reserved.factor)}
			</p>
			<div class="frame light-ground" aria-hidden="true">
				<div
					class="reserved"
					style:width={drawnWidth(reserved.span.width)}
					style:aspect-ratio="{reserved.span.width} / {reserved.span.height}"
				></div>
			</div>
		{:else}
			<p class="about muted">Comparing the pixels…</p>
		{/if}
	{/if}
{/snippet}

<style>
	summary {
		cursor: pointer;
		font-weight: var(--weight-semibold);
		padding-block: var(--space-8);
	}

	.images {
		padding: var(--space-12);
		border-bottom: 1px solid var(--color-border);
	}

	/* In a file that runs the window's full width, the pictures keep the page's margin. */
	@media (max-width: 60rem) {
		.images {
			padding-inline: var(--page-margin);
		}
	}

	.modes {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-8) var(--space-12);
		margin-bottom: var(--space-12);
	}

	.note {
		margin: 0 0 var(--space-12);
		color: var(--color-muted);
	}

	.side-by-side {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-16);
		align-items: flex-start;
	}

	figure {
		margin: 0;
		min-width: 0;
		max-width: 100%;
	}

	figcaption,
	.captions {
		display: flex;
		flex-wrap: wrap;
		gap: 0 var(--space-8);
		margin: 0 0 var(--space-4);
	}

	.captions {
		gap: 0 var(--space-24);
	}

	.about {
		margin: 0;
	}

	.grounds {
		display: flex;
		align-items: center;
		gap: var(--space-4);
		margin-inline-start: auto;
	}
	.grounds button {
		padding: var(--space-4);
		background: var(--color-background);
	}
	.grounds button:hover,
	.grounds button[aria-pressed='true'] {
		border-color: var(--color-accent);
	}
	.grounds button[aria-pressed='true'] {
		box-shadow: inset 0 0 0 1px var(--color-accent);
	}
	.swatch {
		display: block;
		width: var(--space-24);
		height: var(--space-24);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-small);
	}
	[data-ground='White'] {
		--image-ground: var(--color-light-ground);
	}
	[data-ground='Black'] {
		--image-ground: var(--color-image-black);
	}
	[data-ground='Magenta'] {
		--image-ground: var(--color-image-magenta);
	}
	.swatch[data-ground='Transparent'] {
		--image-ground: repeating-conic-gradient(
				var(--color-border) 0 25%,
				var(--color-background) 0 50%
			)
			0 0 / var(--space-12) var(--space-12);
	}
	/* The slider must cover the old picture even where the new one is clear. */
	.frame,
	.sliding .after,
	.swatch {
		background: var(
			--image-ground,
			repeating-conic-gradient(var(--color-subtle) 0 25%, var(--color-background) 0 50%) 0 0 /
				var(--space-16) var(--space-16)
		);
	}

	/* The pixels that changed are marked over a pale copy of the image, read on light in both themes. */
	.frame.light-ground {
		background: repeating-conic-gradient(
				var(--color-light-check) 0 25%,
				var(--color-light-ground) 0 50%
			)
			0 0 / var(--space-16) var(--space-16);
	}

	.frame {
		display: inline-block;
		max-width: 100%;
		line-height: 0;
		border: 1px solid var(--color-border);
	}

	img,
	canvas {
		max-width: 100%;
		height: auto;
	}

	canvas,
	.reserved {
		display: block;
	}

	.reserved {
		max-width: 100%;
	}

	.count {
		display: grid;
		margin: 0 0 var(--space-8);
	}

	.line {
		grid-area: 1 / 1;
	}

	.held {
		visibility: hidden;
	}

	.enlarged {
		image-rendering: pixelated;
	}

	.stack {
		position: relative;
		max-width: 100%;
		touch-action: none;
	}

	.sliding {
		cursor: ew-resize;
	}

	.layer {
		position: absolute;
		inset: 0;
	}

	.layer img {
		position: absolute;
		top: 0;
		left: 0;
		max-width: none;
		user-select: none;
	}

	.divider {
		position: absolute;
		top: 0;
		bottom: 0;
		width: 2px;
		margin-left: -1px;
		background: var(--color-accent);
		pointer-events: none;
	}

	.control {
		display: flex;
		align-items: center;
		gap: var(--space-8);
		max-width: 24rem;
		margin-top: var(--space-8);
		color: var(--color-muted);
	}

	.control input {
		flex: 1;
		accent-color: var(--color-accent);
	}
</style>
