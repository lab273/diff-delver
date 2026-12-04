<!--
	Compare with (DESIGN 6.5): a menu of every earlier version and finished
	review the changes since can start from, newest first, each with when. The
	one shown is checked; choosing one shows the changes since it.
-->
<script lang="ts">
	import type { DiffPage } from '#lib/api/schemas.ts';
	import type { SinceStart } from '#lib/core/since/since-files.ts';
	import { describeSinceChoice, startOfChoice } from '#lib/core/since/since-choices.ts';
	import { sameSinceStart, sinceStartText } from '#lib/core/since/since-view.ts';
	import type { Timestamp } from '#lib/core/timestamp.tiny.ts';
	import Menu from '#lib/ui/Menu.svelte';
	import MenuChoice from '#lib/ui/MenuChoice.svelte';

	let {
		id,
		choices,
		shown,
		now,
		onchoose
	}: {
		/** The menu button's id. */
		id: string;
		choices: DiffPage['sinceChoices'];
		/** Where the changes shown start. */
		shown: SinceStart;
		/** The daemon's time, for "2 days ago". */
		now: Timestamp;
		onchoose: (start: SinceStart) => void;
	} = $props();
</script>

<Menu label="Compare with" {id}>
	<div role="group" aria-label="Compare with">
		{#each choices as choice (sinceStartText(startOfChoice(choice)))}
			{@const start = startOfChoice(choice)}
			<MenuChoice
				kind="radio"
				checked={sameSinceStart(start, shown)}
				words={describeSinceChoice(choice, now)}
				closes
				onpick={() => {
					onchoose(start);
				}}
			/>
		{/each}
	</div>
</Menu>
