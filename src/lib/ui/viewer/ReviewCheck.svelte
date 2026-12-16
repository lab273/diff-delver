<!-- A review mark stays focusable while saving. Restore the model on a refused or repeated tick. -->
<script lang="ts">
	import SyncSpinner from '#lib/ui/SyncSpinner.svelte';
	import { reviewSync } from '#lib/ui/review-sync.svelte.ts';

	let {
		label,
		checked,
		partial,
		busy,
		readOnly,
		describedBy,
		ontick
	}: {
		label: string;
		checked: boolean;
		partial: boolean;
		busy: boolean;
		readOnly: boolean;
		describedBy?: string | undefined;
		ontick: (checked: boolean) => Promise<void>;
	} = $props();

	async function change(box: HTMLInputElement): Promise<void> {
		if (!busy) await ontick(box.checked);
		box.checked = checked;
		box.indeterminate = partial;
	}
</script>

<label class="tick label">
	<input
		type="checkbox"
		aria-label={label}
		aria-busy={busy || undefined}
		disabled={readOnly}
		{checked}
		indeterminate={partial}
		aria-describedby={describedBy}
		onchange={(event) => change(event.currentTarget)}
	/>
	{#if busy && reviewSync.visible}<SyncSpinner />{/if}
	Reviewed
</label>
