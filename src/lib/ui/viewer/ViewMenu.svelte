<!--
	How the diff is shown, in the bar's View menu (DESIGN 8.2): by section or by
	file, the changes since a review and since when (Compare with), tests with their section or apart, only what is not reviewed, unified or side by side, white-space
	changes, colours, the agent's notes, Declarations changed (DESIGN 8.7), whether lines show their numbers and signs, and the typeface and letter spacing code is drawn in. While it hides something its button
	is drawn as on and says what, so a filter is never a mystery.
-->
<script lang="ts">
	import {
		LINE_NUMBERS,
		lineNumbersChoiceWords,
		type CodeFont,
		type CodeSpacing,
		type Layout,
		type LineNumbers,
		type TestsShown,
		type ViewSettings
	} from '#lib/core/settings.ts';
	import { describeHidden } from '#lib/core/viewer/delve-notices.ts';
	import Menu from '#lib/ui/Menu.svelte';
	import MenuChoice from '#lib/ui/MenuChoice.svelte';
	import { VIEW_MENU } from './bar-ids.ts';
	import { MediaQuery } from 'svelte/reactivity';
	import type { SinceStart } from '#lib/core/since/since-files.ts';
	import {
		describeSinceStart,
		sameSinceStart,
		sinceStartText
	} from '#lib/core/since/since-view.ts';
	import { describeSinceChoice, startOfChoice } from '#lib/core/since/since-choices.ts';
	import type { DiffPage } from '#lib/api/schemas.ts';
	import type { Timestamp } from '#lib/core/timestamp.tiny.ts';

	let {
		structural,
		onstructure,
		byFile,
		onlyWaiting,
		settings,
		wide,
		hasNotes,
		hasDeclarations,
		hasTests,
		since,
		comparing,
		choices,
		now,
		onsince,
		oncompare,
		onbyfile,
		ontests,
		ononlywaiting,
		onlayout,
		onwhitespace,
		oncolours,
		onnotes,
		ondeclarations,
		oncodefont,
		oncodespacing,
		onlinenumbers,
		onnarrowdiffsigns
	}: {
		structural: boolean;
		onstructure: () => void;
		byFile: boolean;
		onlyWaiting: boolean;
		settings: ViewSettings;
		/** Whether the window has room for two sides. */
		wide: boolean;
		/** Whether the agent left notes on this version. */
		hasNotes: boolean;
		/** Whether the diff has code diff delver reads, so it may have Declarations changed. */
		hasDeclarations: boolean;
		/** Whether the diff has tests to show apart. */
		hasTests: boolean;
		/** Where the changes since start, shown or offered; undefined while there is nothing to compare with. */
		since: SinceStart | undefined;
		/** Whether the page shows the changes since rather than the whole diff. */
		comparing: boolean;
		/** Every earlier version and finished review the changes since can start from, newest first. */
		choices: DiffPage['sinceChoices'];
		/** The daemon's time, for "2 days ago". */
		now: Timestamp;
		/** Shows the changes since, or the whole diff again. */
		onsince: () => void;
		/** Shows the changes since one of `choices`. */
		oncompare: (start: SinceStart) => void;
		onbyfile: (byFile: boolean) => void;
		ontests: (tests: TestsShown) => void;
		ononlywaiting: (only: boolean) => void;
		onlayout: (layout: Layout) => void;
		onwhitespace: (hide: boolean) => void;
		oncolours: (colours: boolean) => void;
		onnotes: (shown: boolean) => void;
		ondeclarations: (shown: boolean) => void;
		oncodefont: (font: CodeFont) => void;
		oncodespacing: (spacing: CodeSpacing) => void;
		onlinenumbers: (choice: LineNumbers) => void;
		onnarrowdiffsigns: (shown: boolean) => void;
	} = $props();

	/**
	 * Whether the window is wider than where src/app.css draws code in Iosevka, a
	 * little tighter and with no line numbers, when left automatic, so each Automatic choice says what it
	 * draws now. The menu is drawn only once it is opened, in the page, which
	 * knows the width by then.
	 */
	const wideWindow = new MediaQuery('(width > 60rem)', true);

	/** The typefaces code can be drawn in, in the words the menu gives them. */
	const codeFontChoices: readonly { readonly font: CodeFont; readonly words: string }[] = $derived([
		{
			font: 'automatic',
			words: wideWindow.current ? 'Automatic (JetBrains Mono)' : 'Automatic (Iosevka)'
		},
		{ font: 'iosevka', words: 'Iosevka' },
		{ font: 'jetbrains-mono', words: 'JetBrains Mono' }
	]);

	/** The letter spacings code can be drawn with, in the words the menu gives them. */
	const codeSpacingChoices: readonly { readonly spacing: CodeSpacing; readonly words: string }[] =
		$derived([
			{
				spacing: 'automatic',
				words: wideWindow.current ? 'Automatic (as drawn)' : 'Automatic (tighter)'
			},
			{ spacing: 'tight', words: 'Tighter' },
			{ spacing: 'normal', words: 'As drawn' }
		]);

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
	{#if since !== undefined}
		<div role="group" aria-label="Changes since">
			<MenuChoice
				kind="checkbox"
				checked={comparing}
				words="Changes since {describeSinceStart(since)}"
				key="C"
				closes
				onpick={onsince}
			/>
		</div>
		{#if choices.length > 1}
			<div role="group" aria-label="Compare with">
				<p class="menu-heading muted" aria-hidden="true">Compare with</p>
				{#each choices as choice (sinceStartText(startOfChoice(choice)))}
					{@const start = startOfChoice(choice)}
					<MenuChoice
						kind="radio"
						checked={comparing && sameSinceStart(start, since)}
						words={describeSinceChoice(choice, now)}
						closes
						onpick={() => {
							oncompare(start);
						}}
					/>
				{/each}
			</div>
		{/if}
	{/if}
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
			words="Unreviewed only"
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
			words={wide ? 'Side by side' : 'Side by side (wide screens)'}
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
			words="Ignore whitespace changes"
			key="w"
			onpick={() => {
				onwhitespace(!settings.hideWhiteSpace);
			}}
		/>
		<MenuChoice
			kind="checkbox"
			checked={settings.colours}
			words="Syntax highlighting"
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
		{#if hasDeclarations}
			<MenuChoice
				kind="checkbox"
				checked={settings.declarations}
				words="Show changed declarations"
				onpick={() => {
					ondeclarations(!settings.declarations);
				}}
			/>
		{/if}
	</div>
	<!-- Its three choices on one row where they fit, so the menu fits a phone's window. -->
	<div class="numbers" role="group" aria-label="Line numbers">
		<p class="menu-heading muted" aria-hidden="true">Line numbers</p>
		<div class="row">
			{#each LINE_NUMBERS as choice (choice)}
				<MenuChoice
					kind="radio"
					checked={settings.lineNumbers === choice}
					words={lineNumbersChoiceWords(choice, wideWindow.current)}
					onpick={() => {
						onlinenumbers(choice);
					}}
				/>
			{/each}
		</div>
	</div>
	{#if !wideWindow.current}
		<MenuChoice
			kind="checkbox"
			checked={settings.narrowDiffSigns}
			words="Show + and −"
			onpick={() => {
				onnarrowdiffsigns(!settings.narrowDiffSigns);
			}}
		/>
	{/if}
	<!-- Typeface and spacing side by side, so the menu fits a phone's window. -->
	<div class="code" role="group" aria-label="Code">
		<div class="columns">
			<div role="group" aria-label="Code typeface">
				<p class="menu-heading muted" aria-hidden="true">Code typeface</p>
				{#each codeFontChoices as choice (choice.font)}
					<MenuChoice
						kind="radio"
						checked={settings.codeFont === choice.font}
						words={choice.words}
						onpick={() => {
							oncodefont(choice.font);
						}}
					/>
				{/each}
			</div>
			<div role="group" aria-label="Letter spacing in code">
				<p class="menu-heading muted" aria-hidden="true">Letter spacing</p>
				{#each codeSpacingChoices as choice (choice.spacing)}
					<MenuChoice
						kind="radio"
						checked={settings.codeSpacing === choice.spacing}
						words={choice.words}
						onpick={() => {
							oncodespacing(choice.spacing);
						}}
					/>
				{/each}
			</div>
		</div>
	</div>
	<div role="group" aria-label="Beta">
		<MenuChoice
			kind="checkbox"
			words="Structural review · Beta"
			checked={structural}
			closes
			onpick={onstructure}
		/>
	</div>
</Menu>

<style>
	.menu-heading {
		margin: 0;
		padding: var(--space-4) var(--space-8) 0;
		font-size: var(--size-small);
	}

	.row {
		display: flex;
		flex-wrap: wrap;
	}

	.row > :global(.menu-item) {
		flex: 1 1 auto;
		width: auto;
	}

	.columns {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}

	/* The two columns are one group to the eye: no line between them. */
	.columns > [role='group'] + [role='group'] {
		margin-top: 0;
		padding-top: 0;
		border-top: 0;
	}

	.numbers .menu-heading,
	.columns .menu-heading {
		font-weight: var(--weight-semibold);
	}
</style>
