<!--
	A button that opens a menu under it: choices (`MenuChoice`), which leave it
	open so several can be changed, and things to do (`MenuItem`), which put it
	away first. Enter, Space, Down or a press opens it with the keyboard on its
	first item, Up on its last; the arrow keys, Home and End move; Escape puts
	it away and Tab goes on from its button; a press anywhere else puts it away.
	The page's own keys still work while it is open.
-->
<script lang="ts">
	import { tick, type Snippet } from 'svelte';
	import { offerMenu } from './menu.ts';

	let {
		label,
		id,
		named,
		on = false,
		small = false,
		children,
		foot
	}: {
		/** What the button says. */
		label: string;
		/** The button's id, for the page to give it the keyboard. */
		id: string;
		/** More that is read out after the label: what its choices hide now. */
		named?: string | undefined;
		/** Whether the button is drawn as on, as when its choices hide something. */
		on?: boolean;
		/** A small button, for what stands on a line of text, such as a part's header. */
		small?: boolean;
		children: Snippet;
		/** Text under the items, which is none of them. */
		foot?: Snippet;
	} = $props();

	let open = $state(false);
	let whole = $state<HTMLElement>();
	let button = $state<HTMLButtonElement>();
	let menu = $state<HTMLElement>();
	let popup = $state<HTMLElement>();
	/** How far the menu is moved right, so a narrow window shows all of it. */
	let shift = $state(0);

	/** The least room kept between the menu and the window's left edge, in pixels. */
	const EDGE = 8;

	/** Under its button, at its right edge, unless that would put it past the window's left edge. */
	function keepInWindow(): void {
		if (popup === undefined) return;
		const left = popup.getBoundingClientRect().left - shift;
		shift = left < EDGE ? EDGE - left : 0;
	}

	function items(): HTMLElement[] {
		return [...(menu?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])].filter(
			(item) => item.getClientRects().length > 0
		);
	}

	async function show(last = false): Promise<void> {
		open = true;
		await tick();
		keepInWindow();
		items()
			.at(last ? -1 : 0)
			?.focus({ preventScroll: true });
	}

	function putAway(focus: boolean): void {
		open = false;
		if (focus) button?.focus({ preventScroll: true });
	}

	offerMenu({ putAway });

	function onButtonKey(event: KeyboardEvent): void {
		if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
		event.preventDefault();
		void show(event.key === 'ArrowUp');
	}

	function onMenuKey(event: KeyboardEvent): void {
		const all = items();
		const at = all.findIndex((item) => item === document.activeElement);
		const go = (to: number): void => {
			event.preventDefault();
			all.at(to)?.focus({ preventScroll: true });
			all.at(to)?.scrollIntoView({ block: 'nearest' });
		};
		switch (event.key) {
			case 'ArrowDown':
				go((at + 1) % all.length);
				return;
			case 'ArrowUp':
				go(at <= 0 ? -1 : at - 1);
				return;
			case 'Home':
				go(0);
				return;
			case 'End':
				go(-1);
				return;
			case 'Escape':
				event.preventDefault();
				putAway(true);
				return;
			case 'Tab':
				// The browser moves on from the button, where the menu is.
				putAway(true);
				return;
			case ' ':
				// A link takes Enter by itself; here Space does what it does on any item.
				if (document.activeElement instanceof HTMLAnchorElement) {
					event.preventDefault();
					document.activeElement.click();
				}
				return;
			default:
		}
	}

	function onFocusOut(event: FocusEvent): void {
		const to = event.relatedTarget;
		if (open && to instanceof Node && whole?.contains(to) !== true) putAway(false);
	}

	/** A press anywhere else puts it away. */
	function pressedAnywhere(event: PointerEvent): void {
		if (open && event.target instanceof Node && whole?.contains(event.target) !== true)
			putAway(false);
	}
</script>

<svelte:window onpointerdown={pressedAnywhere} />

<div class="menu" bind:this={whole} onfocusout={onFocusOut}>
	<button
		type="button"
		class="quiet tool"
		class:on
		class:small
		{id}
		aria-label={named === undefined ? undefined : `${label}, ${named}`}
		aria-haspopup="menu"
		aria-expanded={open}
		aria-controls="{id}-menu"
		bind:this={button}
		onkeydown={onButtonKey}
		onclick={() => {
			if (open) putAway(false);
			else void show();
		}}
	>
		{label}
		<span class="chevron" aria-hidden="true"></span>
	</button>
	{#if open}
		<div
			class="popup card"
			bind:this={popup}
			style:translate={shift === 0 ? undefined : `${String(shift)}px`}
		>
			<div
				role="menu"
				id="{id}-menu"
				tabindex="-1"
				aria-labelledby={id}
				bind:this={menu}
				onkeydown={onMenuKey}
				onclick={(event) => {
					// A link is followed: the menu goes with it.
					if (event.target instanceof Element && event.target.closest('a') !== null) putAway(false);
				}}
			>
				{@render children()}
			</div>
			{@render foot?.()}
		</div>
	{/if}
</div>

<style>
	.menu {
		position: relative;
		flex: none;
	}

	/* Points down whether open or not, as the menu opens under it. */
	.chevron,
	[aria-expanded='true'] > .chevron {
		margin-top: calc(-1 * var(--space-4));
		transform: rotate(45deg);
	}

	.quiet[aria-expanded='true'] {
		background: var(--color-hover);
	}

	/* Something is hidden: its edge, its ground and the words read out say so. */
	.quiet.on,
	.quiet.on:hover {
		border-color: var(--color-accent);
		background: var(--color-chosen);
	}

	.popup {
		position: absolute;
		top: calc(100% + var(--space-4));
		right: 0;
		z-index: 1;
		box-sizing: border-box;
		width: max-content;
		min-width: 14rem;
		max-width: min(22rem, calc(100vw - var(--space-32)));
		/* Leave room for the bar above and a tap outside even on short screens. */
		max-height: calc(100dvh - 7rem);
		overflow-y: auto;
		padding: var(--space-4);
		box-shadow: var(--shadow);
	}

	/* Its items: a link, or a button of `MenuItem` or `MenuChoice`. */
	.popup :global(.menu-item) {
		display: flex;
		box-sizing: border-box;
		width: 100%;
		align-items: center;
		justify-content: flex-start;
		gap: var(--space-8);
		padding: var(--space-4) var(--space-8);
		border-color: transparent;
		border-radius: var(--radius-small);
		background: none;
		color: var(--color-text);
		font-weight: var(--weight-regular);
		text-align: left;
		text-decoration: none;
		overflow-wrap: anywhere;
	}

	@media (pointer: coarse) {
		.popup :global(.menu-item) {
			min-height: 2.75rem;
		}
	}

	.popup :global(.menu-item:is(:hover, :focus)) {
		background: var(--color-hover);
	}

	.popup :global(.menu-item:focus-visible) {
		outline-offset: -2px;
	}

	.popup :global(.menu-item .words) {
		flex: 1;
	}

	.popup :global([role='group'] + [role='group']) {
		margin-top: var(--space-4);
		padding-top: var(--space-4);
		border-top: 1px solid var(--color-border);
	}

	/* The bar's own button for it goes at the same width (`DelveBar.svelte`). */
	@media (min-width: 40.001rem) {
		.popup :global(.menu-item.narrow) {
			display: none;
		}
	}

	[role='menu']:focus {
		outline: none;
	}

	@media (forced-colors: active) {
		.quiet.on {
			forced-color-adjust: none;
			background: Highlight;
			border-color: Highlight;
			color: HighlightText;
		}
	}
</style>
