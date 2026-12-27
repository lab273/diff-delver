<!-- The beta navigator is a second entry point into existing parts, marks and line actions. -->
<script lang="ts">
	import { describeApiError } from '#lib/api/client.ts';
	import { onDestroy, tick } from 'svelte';
	import { working, type StructureView } from '#lib/api/schemas/structure.ts';
	import type { Viewer } from './viewer.svelte.ts';
	import type { PartIndex } from '#lib/core/part-index.tiny.ts';
	import type { EscapedPath } from '#lib/core/path-bytes.ts';
	import type { Side } from '#lib/core/side.tiny.ts';
	import type { LineNumber } from '#lib/core/line-number.tiny.ts';
	import { shownPath } from '#lib/core/shown-path.tiny.ts';
	import { stateWords } from '#lib/core/code/declaration-words.ts';
	import { SvelteSet } from 'svelte/reactivity';
	import type { DeclarationRowView } from '#lib/api/schemas.ts';
	import DeclarationSummary from './DeclarationSummary.svelte';
	import StructuralStatus from './StructuralStatus.svelte';
	import {
		connections,
		outline,
		totals,
		declarationIndex,
		packageList,
		memberGroups,
		type Branch
	} from './structure.ts';
	import ReviewCheck from './ReviewCheck.svelte';

	let {
		viewer,
		readOnly,
		openFile,
		openLine
	}: {
		viewer: Viewer;
		readOnly: boolean;
		openFile: (at: PartIndex) => void;
		openLine: (path: EscapedPath, at: { side: Side; line: LineNumber }) => void;
	} = $props();
	let info = $state.raw<StructureView>();
	let error = $state('');
	let problem = $state('');
	let request = $state(0);
	let trail = $state.raw<string[]>([]);
	let saving = $state<string | null>(null);
	let stopped = false;
	let heading = $state<HTMLHeadingElement>();
	onDestroy(() => {
		stopped = true;
	});
	$effect(() => {
		const current = viewer;
		const attempt = request;
		let left = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		async function read(): Promise<void> {
			const result = await current.client.readStructure(current.id, current.version);
			if (left || attempt !== request) return;
			if (!result.ok) {
				error = describeApiError(result.error);
				return;
			}
			error = '';
			info = result.value;
			if (working(result.value.analysis)) timer = setTimeout(() => void read(), 2500);
		}
		void read();
		return () => {
			left = true;
			clearTimeout(timer);
		};
	});
	// A temporary folder tree would drop the selected path when package names arrive.
	// If the request fails, the folder tree still works without package metadata.
	const showOutline = $derived(info !== undefined || error !== '');
	const roots = $derived(outline(viewer.groups, viewer.parts, info?.packages ?? []));
	const path = $derived.by(() => {
		const here: Branch[] = [];
		let items = roots;
		for (const key of trail) {
			const next = items.find((x) => x.key === key);
			if (!next) break;
			here.push(next);
			items = next.children;
		}
		return here;
	});
	const root = $derived(path[0] ?? roots[0]);
	const scope = $derived(path.at(-1) ?? root);
	const file = $derived(scope?.kind === 'file' ? scope.parts[0] : undefined);
	let compare = $state(false);
	const expanded = new SvelteSet<string>();
	const declarations = $derived(
		declarationIndex(viewer.groups, (group) => viewer.groupDeclarations(group))
	);
	const packages = $derived(root ? packageList(root) : []);
	const selected = $derived(packages.filter((p) => expanded.has(p.branch.key)));
	let onlyExpanded = $state(false);
	const filtered = $derived(onlyExpanded && selected.length > 0);
	const connectionScope = $derived(compare ? root : scope);
	const links = $derived(info && connectionScope ? connections(connectionScope, info) : []);
	function focus(items: Branch[], comparing = false): void {
		compare = comparing;
		trail = items.map((x) => x.key);
		void tick().then(() => heading?.focus());
	}
	async function mark(item: Branch, reviewed: boolean): Promise<void> {
		if (saving !== null || readOnly || item.parts.some((p) => p.busy)) return;
		saving = item.key;
		problem = '';
		const current = viewer;
		try {
			for (const p of item.parts) {
				if (stopped || current !== viewer) return;
				if (reviewed ? p.part.tally.reviewed === p.part.tally.units : p.part.tally.reviewed === 0)
					continue;
				const result = await current.tick({ kind: 'part', at: p.index }, reviewed);
				if (result.kind !== 'marked' || result.refresh) {
					problem = 'Review stopped. Check saved marks and reload the Delve before continuing.';
					return;
				}
			}
			if (
				!compare &&
				reviewed &&
				item.kind !== 'file' &&
				scope?.key === item.key &&
				path.length > 1
			)
				focus(path.slice(0, -1));
		} finally {
			saving = null;
		}
	}
</script>

{#snippet review(item: Branch)}
	{@const t = totals(item)}
	<ReviewCheck
		label={'Reviewed in this section · ' + item.name}
		checked={t.units > 0 && t.units === t.reviewed}
		partial={t.reviewed > 0 && t.units !== t.reviewed}
		busy={saving === item.key || item.parts.some((p) => p.busy)}
		readOnly={readOnly || (saving !== null && saving !== item.key)}
		ontick={(value: boolean) => mark(item, value)}
	/>
{/snippet}
{#snippet steps(item: Branch)}
	{#if item.parts.length > 1}
		{#each item.parts as part (part.key)}
			{@const role =
				part.part.tests === 'snapshot'
					? 'Snapshots'
					: part.part.tests === 'test'
						? 'Tests'
						: 'Code'}
			{@const step = part.part.step === null ? 'Other changes' : 'Step ' + part.part.step}
			{@const label = part.part.steps ? step + ' · ' + role : role}
			<div class="row">
				<button
					type="button"
					class="quiet"
					onclick={() => {
						openFile(part.index);
					}}
				>
					{label} · View line diff
				</button>
				{@render review({ ...item, name: item.name + ' · ' + label, key: part.key, parts: [part] })}
			</div>
		{/each}
	{/if}
{/snippet}
{#snippet tree(items: Branch[], parents: Branch[])}
	<ul>
		{#each items as item (item.key)}
			{@const active = path.includes(item) || item === root}
			<li>
				<button
					type="button"
					class="quiet"
					aria-current={item === scope ? 'location' : undefined}
					onclick={() => {
						focus([...parents, item]);
					}}
				>
					{item.children.length ? (active ? '▾' : '▸') : '·'}
					{item.name}
				</button>
				{#if active && item.children.length}{@render tree(item.children, [...parents, item])}{/if}
			</li>
		{/each}
	</ul>
{/snippet}
{#snippet linked()}
	{#if links.length && connectionScope}
		{#key connectionScope.key}
			<details class="connections">
				<summary>Kotlin connections · {links.length}</summary>
				<small class="muted">
					After · Uses on changed lines across files. Select a use to open the diff.
				</small>
				{#each links as edge (edge.label)}
					<details class="edge">
						<summary>
							{edge.label} <small class="muted">({edge.uses.length})</small>
						</summary>
						{#each edge.uses as link (link)}
							<button
								type="button"
								class="quiet symbol"
								onclick={() => {
									openLine(link.from, { side: 'new', line: link.line });
								}}
							>
								{link.name}
								<small>{shownPath(link.from)} · Line {link.line}</small>
							</button>
						{/each}
					</details>
				{/each}
			</details>
		{/key}
	{/if}
{/snippet}
{#snippet members(rows: DeclarationRowView[], filePath: EscapedPath)}
	{#each memberGroups(rows) as group (group.id)}
		{#if group.title}
			<div class="class-heading">
				<strong>{group.title}</strong>
				<DeclarationSummary rows={group.rows} />
			</div>
		{/if}
		{#each group.rows as row (row.number)}
			<button
				type="button"
				class="quiet symbol"
				onclick={() => {
					openLine(filePath, row.at);
				}}
			>
				<span><span class="muted">{row.kind}</span> {row.name}</span>
				<small>{stateWords(row.state, shownPath)}</small>
			</button>
		{/each}
	{/each}
{/snippet}
{#snippet amount(item: ReturnType<typeof totals>)}
	<span class="amount"><b>+{item.added}</b> <i>−{item.removed}</i></span>
{/snippet}
{#if root && scope}
	{@const t = totals(scope)}
	<section class="structure" aria-label="Structural review">
		<div class="top">
			<strong>Structural review <small>Beta</small></strong>
			{#if roots.length > 1}
				<select
					aria-label="Review section"
					value={root.key}
					onchange={(e) => {
						const section = roots.find((x) => x.key === e.currentTarget.value);
						if (section) {
							onlyExpanded = false;
							focus([section], compare);
						}
					}}
				>
					{#each roots as item (item.key)}<option value={item.key}>{item.name}</option>{/each}
				</select>{/if}
			<div class="switch" role="group" aria-label="Structural view">
				<button
					type="button"
					class="small"
					aria-pressed={!compare}
					onclick={() => {
						compare = false;
					}}
				>
					Browse
				</button>
				<button
					type="button"
					class="small"
					aria-pressed={compare}
					onclick={() => {
						compare = true;
					}}
				>
					Compare packages
				</button>
			</div>
		</div>
		<StructuralStatus
			{info}
			{viewer}
			{error}
			refresh={() => {
				request++;
			}}
		/>
		{#if problem}<p role="alert">{problem}</p>{/if}
		{#if showOutline && compare}
			<div class="detail">
				<h3 tabindex="-1" bind:this={heading}>{root.name}</h3>
				<div class="row">
					<p class="muted explanation">
						Expand packages to compare their files. New types count once, including their members.
					</p>
					{#if packages.length > 1}
						<button
							type="button"
							class="small filter"
							aria-pressed={filtered}
							disabled={!selected.length}
							onclick={() => {
								onlyExpanded = !filtered;
							}}
						>
							Only expanded ({selected.length})
						</button>
					{/if}
				</div>
				{@render linked()}
				{#each filtered ? selected : packages as pack (pack.branch.key)}
					{@const parts = pack.files.flatMap((item) => item.parts)}
					{@const open = expanded.has(pack.branch.key)}
					<div class="package">
						<button
							type="button"
							class="quiet open comparison"
							aria-expanded={open}
							onclick={() => {
								if (open) {
									if (selected.length === 1) onlyExpanded = false;
									expanded.delete(pack.branch.key);
								} else expanded.add(pack.branch.key);
							}}
						>
							<span aria-hidden="true">{open ? '▾' : '▸'}</span>
							<span class="compare-name">
								<span class="identifier">
									{pack.label}{#if pack.module}<small>{pack.module}</small>{/if}
								</span>
								<DeclarationSummary rows={declarations(parts)} />
							</span>
							{@render amount(totals({ parts }))}
						</button>
						{#if open}
							<div class="contents">
								{#each pack.files as item (item.key)}
									{@const part = item.parts[0]}
									{#if part}
										<div class="row file">
											{#if item.parts.length > 1}
												<strong>{item.name}</strong>
											{:else}
												<button
													type="button"
													class="quiet"
													onclick={() => {
														openFile(part.index);
													}}
												>
													{item.name}
												</button>
											{/if}
											{@render review(item)}
										</div>
										{@render steps(item)}
										{@render members(declarations(item.parts), part.part.path)}
									{/if}
								{/each}
							</div>
						{/if}
					</div>
				{/each}
			</div>
		{:else if showOutline}
			<div class="workspace">
				<nav aria-label="Package tree">{@render tree([root], [])}</nav>
				<div class="detail">
					{#if path.length > 1}<button
							type="button"
							class="quiet small"
							onclick={() => {
								focus(path.slice(0, -1));
							}}
						>
							← {path.at(-2)?.name}
						</button>{/if}
					<div class="row">
						<h3 tabindex="-1" bind:this={heading}>{scope.name}</h3>
						{@render review(scope)}
					</div>

					<p class="muted">
						{t.reviewed} of {t.units} changes reviewed · +{t.added} −{t.removed}{t.tests > 0
							? ' · Includes tests'
							: ''}
					</p>
					<DeclarationSummary rows={declarations(scope.parts)} />
					{@render linked()}
					{#each scope.children as item (item.key)}
						{@const n = totals(item)}
						<div class="row entry">
							<button
								type="button"
								class="quiet open"
								onclick={() => {
									focus([...(path.length ? path : [root]), item]);
								}}
							>
								<span>
									{item.name}<small class="muted">
										{item.kind}{n.tests > 0 ? ' · Includes tests' : ''} · {n.reviewed}/{n.units} reviewed
									</small>
									<DeclarationSummary rows={declarations(item.parts)} />
								</span>
								<span>{@render amount(n)} ›</span>
							</button>
							{@render review(item)}
						</div>
					{/each}
					{#if file}
						{#if scope.parts.length > 1}
							{@render steps(scope)}
						{:else}
							<button
								type="button"
								onclick={() => {
									openFile(file.index);
								}}
							>
								View line diff
							</button>
						{/if}
						{@render members(declarations(scope.parts), file.part.path)}
					{/if}
				</div>
			</div>
		{/if}
	</section>
{/if}

<style>
	.structure {
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		margin-block: var(--space-16);
		overflow-wrap: anywhere;
		container-type: inline-size;
	}
	.top,
	.row,
	.open {
		display: flex;
		align-items: center;
		gap: var(--space-12);
		justify-content: space-between;
	}
	.top,
	.detail,
	nav {
		padding: var(--space-12);
	}
	.top {
		flex-wrap: wrap;
		background: var(--color-subtle);
	}
	.top small {
		color: var(--color-accent);
		margin-left: var(--space-4);
	}
	select {
		max-width: 100%;
		min-width: 0;
	}
	nav {
		display: none;
	}
	ul {
		list-style: none;
		padding: 0;
		margin: 0;
	}
	ul ul {
		padding-left: var(--space-12);
	}
	.structure nav button.quiet {
		display: block;
		color: var(--color-text);
		font-size: var(--size-small);
		padding-inline: var(--space-4);
		white-space: normal;
		width: 100%;
		text-align: left;
	}
	.structure nav button.quiet[aria-current] {
		color: var(--color-accent);
		background: var(--color-subtle);
		font-weight: var(--weight-semibold);
	}
	h3,
	p {
		margin: var(--space-8) 0;
	}
	h3 {
		scroll-margin-top: var(--space-12);
	}
	h3:focus {
		outline: none;
	}
	.detail {
		min-width: 0;
	}
	.entry,
	.symbol {
		border-top: 1px solid var(--color-border);
		padding-block: var(--space-8);
	}
	.open {
		flex: 1;
		min-width: 0;
		text-align: left;
	}
	.amount {
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
		font-size: var(--size-small);
	}
	small {
		font-size: var(--size-small);
	}
	button small {
		display: block;
		font-weight: var(--weight-regular);
		color: var(--color-muted);
	}
	.symbol {
		display: block;
		width: 100%;
		text-align: left;
	}
	@container (min-width:700px) {
		.workspace {
			display: grid;
			grid-template-columns: minmax(210px, 26%) minmax(0, 1fr);
		}
		nav {
			display: block;
			border-right: 1px solid var(--color-border);
			max-height: 520px;
			overflow: auto;
			position: sticky;
			top: calc(var(--sticky-top, 0px) + var(--space-12));
		}
	}
	@container (max-width:460px) {
		.open {
			flex-wrap: wrap;
			gap: var(--space-4);
		}
		.row {
			gap: var(--space-4);
		}
		.amount {
			white-space: normal;
		}
	}

	.amount b {
		color: var(--color-added);
	}
	.amount i {
		color: var(--color-removed);
		font-style: normal;
	}
	.structure button.open {
		display: flex;
		text-align: left;
		font-weight: var(--weight-semibold);
		color: var(--color-text);
		padding-inline: var(--space-4);
	}
	.structure button.symbol {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--space-8);
		text-align: left;
	}
	.open:hover,
	.symbol:hover {
		background: var(--color-subtle);
	}
	summary {
		cursor: pointer;
		color: var(--color-accent);
		padding-block: var(--space-8);
		font-weight: var(--weight-semibold);
	}
	.connections {
		margin-bottom: var(--space-8);
	}
	.edge {
		padding-left: var(--space-12);
		font-size: var(--size-small);
	}
	.edge small {
		font-weight: var(--weight-regular);
	}
	.class-heading {
		display: flex;
		align-items: baseline;
		flex-wrap: wrap;
		gap: var(--space-4) var(--space-12);
		padding: var(--space-8) var(--space-4);
		border-top: 1px solid var(--color-border);
	}
	.symbol small {
		text-align: right;
	}
	.explanation {
		font-size: var(--size-small);
	}
	.package {
		border-top: 1px solid var(--color-border);
	}
	.structure button.comparison {
		flex-wrap: nowrap;
		align-items: baseline;
		width: 100%;
		padding-block: var(--space-8);
		gap: var(--space-8);
	}
	.compare-name {
		flex: 1;
		min-width: 0;
	}
	.contents {
		margin-left: var(--space-8);
		border-left: 2px solid var(--color-border);
		padding-left: var(--space-12);
		margin-bottom: var(--space-12);
	}
	.file {
		background: var(--color-subtle);
		padding-inline: var(--space-4);
	}
	.file button {
		text-align: left;
		min-width: 0;
	}

	.filter {
		flex-shrink: 0;
	}
	.identifier {
		display: flex;
		flex-wrap: wrap;
		gap: var(--space-4) var(--space-8);
		align-items: baseline;
	}
	@container (min-width:700px) {
		.compare-name {
			display: grid;
			grid-template-columns: minmax(0, 40%) 1fr;
			align-items: baseline;
			gap: var(--space-12);
		}
		.identifier {
			display: block;
		}
	}
	@container (max-width:480px) {
		.row:has(.filter) {
			flex-wrap: wrap;
			margin-bottom: var(--space-8);
		}
	}
</style>
