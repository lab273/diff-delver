<!--
	How the diff is shown, in the bar's View menu (DESIGN 8.2): by section or by
	file, tests with their section or apart, only what is not reviewed, unified or side by side, white-space
	changes, colours and the agent's notes. While it hides something its button
	is drawn as on and says what, so a filter is never a mystery.
-->
<script lang="ts">
	import type { Layout, TestsShown, ViewSettings } from '#lib/core/settings.ts';
	import { describeHidden } from '#lib/core/viewer/delve-notices.ts';
	import Menu from '#lib/ui/Menu.svelte';
	import MenuChoice from '#lib/ui/MenuChoice.svelte';
	import { VIEW_MENU } from './bar-ids.ts';

	let {
		byFile,
		onlyWaiting,
		settings,
		wide,
		hasNotes,
		hasTests,
		onbyfile,
		ontests,
		ononlywaiting,
		onlayout,
		onwhitespace,
		oncolours,
		onnotes
	}: {
		byFile: boolean;
		onlyWaiting: boolean;
		settings: ViewSettings;
		/** Whether the window has room for two sides. */
		wide: boolean;
		/** Whether the agent left notes on this version. */
		hasNotes: boolean;
		/** Whether the diff has tests to show apart. */
		hasTests: boolean;
		onbyfile: (byFile: boolean) => void;
		ontests: (tests: TestsShown) => void;
		ononlywaiting: (only: boolean) => void;
		onlayout: (layout: Layout) => void;
		onwhitespace: (hide: boolean) => void;
		oncolours: (colours: boolean) => void;
		onnotes: (shown: boolean) => void;
	} = $props();

	const hidden = $derived(
		describeHidden({
			reviewed: onlyWaiting,
			whiteSpace: settings.hideWhiteSpace,
			notes: hasNotes && !settings.agentNotes
		})
	);
</script>

<Menu
	label={hidden === undefined ? 'View' : 'View: filtered'}
	id={VIEW_MENU}
	named={hidden}
	on={hidden !== undefined}
>
	<div role="group" aria-label="Show the diff">
		<MenuChoice
			kind="radio"
			checked={!byFile}
			words="By section"
			closes
			onpick={() => {
				onbyfile(false);
			}}
		/>
		<MenuChoice
			kind="radio"
			checked={byFile}
			words="By file"
			closes
			onpick={() => {
				onbyfile(true);
			}}
		/>
	</div>
	{#if hasTests}
		<div role="group" aria-label="Show tests">
			<MenuChoice
				kind="radio"
				checked={settings.tests === 'with-section'}
				words="Tests with their section"
				onpick={() => {
					ontests('with-section');
				}}
			/>
			<MenuChoice
				kind="radio"
				checked={settings.tests === 'apart'}
				words="Tests apart"
				key="T"
				onpick={() => {
					ontests('apart');
				}}
			/>
		</div>
	{/if}
	<div role="group" aria-label="Filter">
		<MenuChoice
			kind="checkbox"
			checked={onlyWaiting}
			words="Only what I have not reviewed"
			key="u"
			onpick={() => {
				ononlywaiting(!onlyWaiting);
			}}
		/>
	</div>
	<div role="group" aria-label="Show changes">
		<MenuChoice
			kind="radio"
			checked={settings.layout === 'unified'}
			words="Unified"
			onpick={() => {
				onlayout('unified');
			}}
		/>
		<MenuChoice
			kind="radio"
			checked={settings.layout === 'side-by-side'}
			words={wide ? 'Side by side' : 'Side by side, when the window is wider'}
			key="s"
			onpick={() => {
				onlayout('side-by-side');
			}}
		/>
	</div>
	<div role="group" aria-label="Lines">
		<MenuChoice
			kind="checkbox"
			checked={settings.hideWhiteSpace}
			words="Hide white-space changes"
			key="w"
			onpick={() => {
				onwhitespace(!settings.hideWhiteSpace);
			}}
		/>
		<MenuChoice
			kind="checkbox"
			checked={settings.colours}
			words="Colour the code"
			onpick={() => {
				oncolours(!settings.colours);
			}}
		/>
		{#if hasNotes}
			<MenuChoice
				kind="checkbox"
				checked={settings.agentNotes}
				words="Show agent notes"
				key="a"
				onpick={() => {
					onnotes(!settings.agentNotes);
				}}
			/>
		{/if}
	</div>
</Menu>
