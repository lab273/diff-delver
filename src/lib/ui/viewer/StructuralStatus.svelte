<!-- Syntax is available independently of the optional trusted Kotlin analysis. -->
<script lang="ts">
	import { working, type StructureView } from '#lib/api/schemas/structure.ts';
	import type { Viewer } from './viewer.svelte.ts';
	import CopyText from '#lib/ui/CopyText.svelte';
	import SyncSpinner from '#lib/ui/SyncSpinner.svelte';

	let {
		info,
		viewer,
		error,
		refresh
	}: { info: StructureView | undefined; viewer: Viewer; error: string; refresh: () => void } =
		$props();
	const analysis = $derived(info?.analysis);
	const hasKotlin = $derived(viewer.parts.some((p) => p.part.path.endsWith('.kt')));
	let setup = $state(false);
	const status = {
		off: 'Kotlin LSP off',
		importing: 'Importing Gradle project',
		indexing: 'Indexing Kotlin',
		resolving: 'Resolving Kotlin references',
		ready: 'Kotlin analysis complete',
		partial: 'Kotlin analysis partial · Some links may be missing',
		failed: 'Kotlin analysis interrupted · Using syntax only'
	};
</script>

<div class="status muted">
	<div class="progress" role="status">
		{#if error}{error}
		{:else if !info}<SyncSpinner /> Reading packages…
		{:else}
			<span>
				{!viewer.showDeclarations
					? 'For summaries, turn on “Show changed declarations” in View.'
					: viewer.declarationsWaiting
						? 'Reading declarations…'
						: viewer.declarationsProblem ||
							  viewer.declarationsUnread.length ||
							  viewer.declarationsPending.length
							? 'Some declarations unavailable'
							: 'Structure ready'}
			</span>
			{#if hasKotlin && analysis}
				<span class="lsp">
					{#if working(analysis)}<SyncSpinner /> Kotlin LSP ·
					{/if}
					{status[analysis.phase]}{working(analysis) && analysis.percent !== null
						? ' ' + String(analysis.percent) + '%'
						: ''}
				</span>
			{/if}
		{/if}
	</div>
	{#if hasKotlin && info}
		<button
			type="button"
			class="quiet small"
			aria-expanded={setup}
			aria-controls="kotlin-setup"
			onclick={() => {
				setup = !setup;
			}}
		>
			Set up Kotlin LSP
		</button>
	{/if}
	{#if error || (hasKotlin && analysis && !working(analysis))}<button
			type="button"
			class="quiet small"
			onclick={refresh}
		>
			Refresh analysis
		</button>{/if}
</div>
{#if info && hasKotlin}
	<div class="setup" id="kotlin-setup" hidden={!setup}>
		<strong>Kotlin connections for this version</strong>
		<p>Only run on trusted projects. Gradle can execute build scripts and download dependencies.</p>
		<ol>
			<li>
				On the host running diff delver, install the <a
					href="https://github.com/Kotlin/kotlin-lsp/releases"
					target="_blank"
					rel="noreferrer"
				>
					JetBrains Kotlin language server
				</a>. Add its <code>bin</code> directory to <code>PATH</code> or set
				<code>KOTLIN_LSP</code>
				to the full path of <code>intellij-server</code>.
			</li>
			<li>
				From a <a
					href="https://github.com/lab273/diff-delver#build-it"
					target="_blank"
					rel="noreferrer"
				>
					built diff delver checkout
				</a>, run this command once for this version.
			</li>
		</ol>
		<CopyText text={info.kotlinCommand} label="Copy command" copied="Command copied." />
		<p>
			Once it starts, select <strong>Refresh analysis</strong>. Progress updates automatically while
			you review.
		</p>
	</div>
{/if}

<style>
	.status,
	.progress {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-4);
	}
	.status {
		font-size: var(--size-small);
		padding: 0 var(--space-12) var(--space-8);
		background: var(--color-subtle);
		border-bottom: 1px solid var(--color-border);
	}
	.setup {
		font-size: var(--size-small);
	}
	p {
		margin: var(--space-8) 0;
	}
	.lsp {
		display: inline-flex;
		align-items: center;
		gap: var(--space-4);
	}
	.lsp::before {
		content: '·';
		margin-right: var(--space-4);
	}
	.setup {
		padding: var(--space-12);
		border-bottom: 1px solid var(--color-border);
	}
	.setup ol {
		padding-left: var(--space-16);
	}
	.setup li + li {
		margin-top: var(--space-8);
	}
</style>
