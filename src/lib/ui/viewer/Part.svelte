<!--
	One file's part within one group, as the reviewer reads and ticks it: its
	path, how the file changed, its size, where its other parts are, what is new
	in it, and the Reviewed tick; then, while open, what changed about the file
	itself and its lines, fetched when it comes near the screen, and an image as
	pictures.
-->
<script lang="ts">
	import type { GroupKeyView, PlaceView } from '#lib/api/schemas.ts';
	import type { SectionId } from '#lib/core/section-id.tiny.ts';
	import type { OrderStep } from '#lib/core/order-step.tiny.ts';
	import AgentMarkdown from './AgentMarkdown.svelte';
	import { describeByteSize, countOf, describeTally, formatCount } from '#lib/core/viewer/words.ts';
	import type { EscapedPath } from '#lib/core/path-bytes.ts';
	import { shownPath } from '#lib/core/shown-path.tiny.ts';
	import PathText from '#lib/ui/PathText.svelte';
	import type { PartIndex } from '#lib/core/part-index.tiny.ts';
	import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';
	import DiffSize from '#lib/ui/DiffSize.svelte';
	import type { Comments } from './comments.svelte.ts';
	import PartLines from './PartLines.svelte';
	import Menu from '#lib/ui/Menu.svelte';
	import ImageDiff from './ImageDiff.svelte';
	import MarkdownView from './MarkdownView.svelte';
	import type { BlockThing } from './block-thing.ts';
	import {
		MARKDOWN_VIEWS,
		markdownViewName,
		type MarkdownView as MarkdownWay
	} from '#lib/core/markdown/markdown-file.ts';
	import type { LineNumber } from '#lib/core/line-number.tiny.ts';
	import { describeSizes, sideNames } from '#lib/core/viewer/side-names.ts';
	import { HEAD_TO_HEAD_NOTE, nothingToTickNote } from '#lib/core/since/since-view.ts';
	import type { Side } from '#lib/core/side.tiny.ts';
	import type { CompareMode } from '#lib/core/image/compare-modes.ts';
	import { whereWhiteSpaceMatters } from '#lib/core/highlight/language.ts';
	import TickRefused from './TickRefused.svelte';
	import { notColouredText } from './not-coloured.ts';
	import AgentRequest from './AgentRequest.svelte';
	import { done, partly, showTally, type Viewer } from './viewer.svelte.ts';
	import type { LinesState, PartState } from './part-state.ts';

	import type { BookmarkLine } from './bookmark.ts';
	import type { ReadingLine } from './reading-line.svelte.ts';
	import { isPlainClick, ownControlAt, textSelected } from './reader-input.ts';

	let {
		bookmarkLine,
		closing = false,
		viewer,
		state,
		reading,
		compactGutter,
		previousVersion,
		sortingProblem,
		ontick,
		ongo,
		onsection,
		onshownewer,
		comments,
		canComment,
		canReview,
		readOnly = false,
		imageMode,
		imageModeSaving = false,
		onimagemode,
		markdownView = 'source',
		markdownViewSaving = false,
		onmarkdownview = () => {},
		onsource = () => {},
		onthing = () => {},
		onopenfile = () => {},
		ontop = (element: HTMLElement) => {
			element.scrollIntoView({ block: 'start' });
		}
	}: {
		closing?: boolean;
		bookmarkLine?: BookmarkLine | undefined;
		viewer: Viewer;
		state: PartState;
		/** Told of the part, so the outline marks it while it is read. */
		reading: ReadingLine;
		compactGutter: boolean;
		previousVersion: RevisionNumber | null;
		sortingProblem?: string | undefined;
		ontick: (at: PartIndex, reviewed: boolean) => Promise<void>;
		/** Goes to a part of a file: in `group`, its part of `step` when given, else its first. */
		ongo: (path: EscapedPath, group: GroupKeyView, step?: OrderStep | null) => void;
		/** Draws the head that stands for a section, where a question about it is shown. */
		onsection: (section: SectionId) => Promise<void>;
		/** Shows the diff's newer version, when a tick was refused for being behind it. */
		onshownewer: () => void;
		/** The reviewer's comments on this Delve, drawn under their lines. */
		comments: Comments;
		/** Whether a comment can be started: the Delve is open. */
		canComment: boolean;
		/** Whether this browser may write comments. */
		canReview: boolean;
		/** Whether its tick is only shown, as on the Delve as of a finished review. */
		readOnly?: boolean;
		/** How changed images are compared, on every part of the page. */
		imageMode: CompareMode;
		/** Whether that way is being saved as the person's setting. */
		imageModeSaving?: boolean;
		onimagemode: (mode: CompareMode) => void;
		/** How changed Markdown files are drawn, on every part of the page. */
		markdownView?: MarkdownWay;
		/** Whether that way is being saved as the person's setting. */
		markdownViewSaving?: boolean;
		onmarkdownview?: (view: MarkdownWay) => void;
		/** Shows a rendered block's source: the source of every Markdown file, at its first line. */
		onsource?: (at: PartIndex, side: Side, line: LineNumber) => void;
		/** Shows the source where something on a rendered block's lines is, with the keyboard on it. */
		onthing?: (thing: BlockThing) => void;
		/** Opens a file a rendered Markdown file links to, in the file reader. */
		onopenfile?: (path: EscapedPath, side: Side, line: LineNumber | undefined) => void;
		/** Brings an element of the part to the top of the screen, through the page's mover. */
		ontop?: (element: HTMLElement) => void;
	} = $props();

	const at = $derived(state.index);
	const part = $derived(state.part);
	/** The reviewer's questions for the agent about the whole file, drawn at the top of its first part. */
	const fileRequests = $derived(
		part.position === 1
			? viewer.requests.filter(
					(r) =>
						r.version === viewer.version && r.anchor.kind === 'file' && r.anchor.path === part.path
				)
			: []
	);
	const ignored = $derived(part.group.kind === 'ignored');
	const reviewed = $derived(done(part.tally));
	/** How many of its changes only change white space and are drawn as unchanged lines. */
	const hiddenWhiteSpace = $derived(viewer.hiddenWhiteSpace(at));
	/**
	 * How the page names its file if white space can change what a line in it means: "a Python file", by the
	 * language its lines came with, which a script with no extension has from its #! line.
	 */
	const whiteSpaceMatters = $derived(
		whereWhiteSpaceMatters(
			state.lines.kind === 'loaded' ? (state.lines.language ?? undefined) : undefined
		)
	);
	const large = $derived(viewer.isLarge(state));
	const groupName = $derived(viewer.groupOfPart(at)?.name ?? '');
	/**
	 * In a section with a reading order, whose steps: in a section, "2 of 5"; in the Tests group, which holds only
	 * some of its section's steps, "2 of <the section>".
	 */
	const stepsOf = $derived(
		part.group.kind === 'tests'
			? ` of ${viewer.sectionTitle(part.group.section)}`
			: part.step === null
				? ''
				: ` of ${String(part.steps)}`
	);
	/** In what is read out: "step 2 of 5", "after the steps". */
	const stepWords = $derived(
		part.steps === 0
			? ''
			: `${part.step === null ? 'after the steps' : `step ${String(part.step)}`}${stepsOf}`
	);
	/** The chip: "Step 2 of 5", "After the steps". */
	const stepChip = $derived(
		part.step === null
			? `After the steps${part.group.kind === 'tests' ? stepsOf : ''}`
			: `Step ${String(part.step)}${stepsOf}`
	);
	/** Its path as a person is shown it, in what is read out. */
	const shown = $derived(shownPath(part.path));

	/** Another group the file is in, by its name. */
	function otherName(group: GroupKeyView): string {
		return viewer.groupWithKey(group)?.name ?? 'another group';
	}
	/**
	 * How the file changed: the frame's words, or, once its bytes show that a
	 * binary file is an image on every side, the words that call it one; in
	 * the changes since, how it changed since (DESIGN 6.5), which an image's
	 * words then say too.
	 */
	const change = $derived(
		(state.lines.kind === 'loaded' ? state.lines.image?.change : undefined) ??
			viewer.changeOf(part.path, part.change)
	);
	/** A search's matches in it, on its path and its lines. */
	const marks = $derived(viewer.search.marksIn(at));
	/** In the changes since a review, how its file is compared, when it says something (DESIGN 6.5). */
	const comparedHeadToHead = $derived(
		viewer.comparison?.files.some((f) => f.inDiff === part.path && f.kind === 'conflicted') === true
	);

	// Its lines are fetched once it is open and near the screen, however it came to
	// be open: by the person, by moving to it, or by unticking it.
	$effect(() => {
		if (state.near && state.open && !large && state.lines.kind === 'waiting') void viewer.load(at);
	});

	// Its code is coloured once its lines are shown, and again for lines opened
	// later, while the person wants colours.
	$effect(() => {
		if (viewer.colouring && state.near && state.open && state.lines.kind === 'loaded') {
			void viewer.colour(at);
		}
	});

	function capitalised(text: string): string {
		return text.charAt(0).toUpperCase() + text.slice(1);
	}

	/**
	 * Watches whether the part is near the screen. A part far from it is not
	 * laid out (`content-visibility: auto`), so a diff of 2,000 files costs what
	 * its first screen does, and stands in at the size it last had, or an
	 * estimate if it never had one. A part near the screen is always laid out
	 * whole, well before it is on it: the browser's own idea of which skipped
	 * parts matter changes from frame to frame, and when estimates on the
	 * screen became real sizes, where a part moved to came to rest depended on
	 * timing. Now every size on and around the screen is real, and changes far
	 * above it are kept from moving what is read by the browser's scroll anchoring.
	 */
	function nearScreen(element: HTMLElement) {
		const observer = new IntersectionObserver(
			(entries) => {
				const last = entries.at(-1);
				if (last !== undefined) state.near = last.isIntersecting;
			},
			{ rootMargin: '1500px 0px' }
		);
		observer.observe(element);
		return {
			destroy() {
				observer.disconnect();
			}
		};
	}

	/** Whether text was selected when the pointer was pressed: the click then only puts it away. */
	let selectedAtPress = false;

	/**
	 * A plain click anywhere in the part that is not on one of its controls, on
	 * its header or between its lines, makes it the part the keys act on; one
	 * on a line also puts the keyboard there (`PartLines.svelte`).
	 */
	function placeReader(event: MouseEvent): void {
		const atPress = selectedAtPress;
		selectedAtPress = false;
		if (!isPlainClick(event, atPress, textSelected())) return;
		if (!(event.currentTarget instanceof Element)) return;
		if (ownControlAt(event.target, event.currentTarget) !== undefined) return;
		viewer.current = at;
	}

	/** Whether the part is a changed Markdown file offered as its source or rendered (`Viewer.offersMarkdown`). */
	const markdown = $derived(viewer.offersMarkdown(state));
	/** Why it is drawn as its source although Rendered is chosen: a side too large or not text. */
	const fellBack = $derived(
		markdown && markdownView === 'rendered' ? viewer.markdownProblem(part.path) : undefined
	);
	/** The file's first part, which draws it rendered whole, when this is a later one. */
	const firstPart = $derived(
		part.position === 1
			? undefined
			: viewer.parts.find((p) => p.part.path === part.path && p.part.position === 1)
	);
	/** Whether it is drawn rendered here, or, in a later part, there; its source then is not. */
	const rendered = $derived(viewer.drawsMarkdown(state) && markdownView === 'rendered');

	/** Whether the header offers the file's unchanged lines: only while its changes are drawn and lines are folded away. */
	const wholeFileOffered = $derived(
		state.open &&
			!large &&
			state.lines.kind === 'loaded' &&
			state.lines.sizes === null &&
			state.lines.blocks.length > 0 &&
			!rendered &&
			viewer.hasHidden(at)
	);
</script>

{#snippet sourceLines(lines: Extract<LinesState, { kind: 'loaded' }>)}
	{#if viewer.colouring && state.plain !== undefined}
		<p class="about plain muted">{notColouredText(state.plain)}</p>
	{/if}
	{#if lines.tooLarge !== null}
		<p class="about muted">
			This file is too large for diff delver to open its unchanged lines: {describeByteSize(
				lines.tooLarge.size
			)}, and it reads files of up to {describeByteSize(lines.tooLarge.limit)}. Open it in your
			editor to read them.
		</p>
	{/if}
	<PartLines
		canOpenLines={lines.tooLarge === null}
		{bookmarkLine}
		{comments}
		{canComment}
		{canReview}
		showNewer={onshownewer}
		{viewer}
		{at}
		blocks={lines.blocks}
		colours={viewer.colouring ? state.colours : undefined}
		busy={state.colouring > 0}
		layout={viewer.layout}
		{compactGutter}
		path={part.path}
		{previousVersion}
		{onsection}
		ongo={(place: PlaceView) => {
			ongo(part.path, place.group, place.step);
		}}
		{marks}
	/>
{/snippet}

<!-- A click in the part says where the reader is; its controls answer for themselves. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_click_events_have_key_events -->
<article
	class="part card"
	class:reviewed
	class:ignored
	id="part-{at}"
	aria-labelledby="part-{at}-name"
	style:content-visibility={state.near || state.measuring ? 'visible' : 'auto'}
	style:contain-intrinsic-size="auto {state.open && !large
		? Math.min(part.rows, 2000) * 20 + 60
		: 48}px"
	use:nearScreen
	use:reading.watch={{ section: viewer.groupOfPart(at)?.id ?? '', part: at }}
	onpointerdown={() => {
		selectedAtPress = textSelected();
	}}
	onclick={placeReader}
>
	<header>
		<h3>
			<button
				type="button"
				class="toggle quiet tool"
				id="part-{at}-toggle"
				aria-expanded={state.open}
				aria-controls="part-{at}-body"
				aria-label="{shown}{part.of > 1
					? `, part ${part.position} of ${part.of}`
					: ''}{stepWords === '' ? '' : `, ${stepWords}`}"
				onclick={() => {
					state.open = !state.open;
					viewer.current = at;
					// Opened by the person: fetch at once rather than wait to be scrolled to.
					if (state.open && !large) void viewer.load(at);
				}}
			>
				<span class="chevron" aria-hidden="true"></span>
				<span class="path" id="part-{at}-name">
					<PathText path={part.path} marks={marks?.path ?? []} />
				</span>
			</button>
		</h3>
		{#if part.tests !== null}
			<span class="chip">{part.tests === 'test' ? 'Test' : 'Snapshot'}</span>
		{/if}
		{#if change !== ''}
			<span class="muted" class:ordinary={change === 'changed'}>{change}</span>
		{/if}
		{#if part.modeChange !== null}
			<span class="chip attention">
				{capitalised(part.modeChange.words)}
				<span class="modes">
					<code>{part.modeChange.from}</code> to <code>{part.modeChange.to}</code>
				</span>
			</span>
		{/if}
		{#if part.steps > 0}
			<span class="chip" aria-hidden="true">{stepChip}</span>
		{/if}
		<!-- Where else the file's lines are, said once; how many parts it has is in the outline. -->
		{#each part.others.length === 1 ? part.others : [] as other, i (i)}
			<a
				class="quiet also"
				title={otherName(other)}
				href="#{viewer.groupWithKey(other)?.anchor ?? ''}"
				aria-label="Also in {otherName(other)}: {shown}"
				onclick={(event) => {
					event.preventDefault();
					ongo(part.path, other);
				}}
			>
				Also in {otherName(other)}
			</a>
		{/each}
		{#if part.others.length > 1}
			<Menu label="Also in {part.others.length} places" id="part-{at}-also" named={shown} small>
				{#each part.others as other, i (i)}
					<a
						class="menu-item"
						role="menuitem"
						tabindex="-1"
						href="#{viewer.groupWithKey(other)?.anchor ?? ''}"
						onclick={(event) => {
							event.preventDefault();
							ongo(part.path, other);
						}}
					>
						{otherName(other)}
					</a>
				{/each}
			</Menu>
		{/if}
		{#if part.tally.fresh > 0 && !ignored}
			<span class="chip attention">
				{formatCount(part.tally.fresh)} new<span class="visually-hidden">
					since version {previousVersion}
				</span>
			</span>
		{/if}
		{#each part.ignored as reason, r (r)}
			<span class="chip">
				{reason.kind === 'agent' ? `Agent: ${reason.reason}` : reason.text}
			</span>
		{/each}
		<div class="end">
			{#if wholeFileOffered}
				<button
					type="button"
					class="small quiet"
					aria-label="{viewer.wholeShown(at)
						? 'Show only the changes'
						: 'Show the whole file'}: {shown}"
					onclick={() => {
						viewer.current = at;
						void viewer.wholeFile(at);
					}}
				>
					{viewer.wholeShown(at) ? 'Only the changes' : 'Whole file'}
				</button>
			{/if}
			<DiffSize added={part.added} removed={part.removed} />
			{#if ignored}
				<span class="muted">Not counted</span>
			{:else}
				{#if !reviewed}<span class="tally muted">{describeTally(part.tally)}</span>{/if}
				<label class="tick label">
					<input
						type="checkbox"
						aria-label="Reviewed: {shown}{part.of > 1 ? ` in ${groupName}` : ''}{part.step === null
							? ''
							: `, step ${String(part.step)}`}"
						checked={reviewed}
						disabled={readOnly}
						indeterminate={partly(part.tally)}
						aria-describedby={[
							state.busy ? `part-${String(at)}-saving` : '',
							hiddenWhiteSpace > 0 && state.open ? `part-${String(at)}-white-space` : ''
						]
							.filter((id) => id !== '')
							.join(' ') || undefined}
						onchange={async (event) => {
							const box = event.currentTarget;
							// Never disabled while the tick is saved, so focus stays on it; a press
							// meanwhile is ignored.
							if (state.busy) {
								box.checked = !box.checked;
								return;
							}
							viewer.current = at;
							await ontick(at, box.checked);
							// A tick that was refused leaves the box as the diff has it.
							showTally(box, state.part.tally);
						}}
					/>
					Reviewed
				</label>
				{#if state.busy}<span class="visually-hidden" id="part-{at}-saving">Saving</span>{/if}
			{/if}
		</div>
	</header>
	{#if sortingProblem !== undefined || state.problem !== ''}
		<div class="refused">
			<TickRefused message={sortingProblem ?? state.problem} behind={state.behind} {onshownewer} />
		</div>
	{/if}
	<div class="body" id="part-{at}-body" hidden={!state.open && !closing}>
		{#if state.open || closing}
			{#if part.note !== null}
				<div class="step-note">
					<AgentMarkdown markdown={part.note} kind="step note" />
				</div>
			{/if}
			{#each fileRequests as request (request.id)}
				<AgentRequest {request} {viewer} {comments} act={canComment && canReview} />
			{/each}
			{#if comparedHeadToHead}
				<p class="since-note">{HEAD_TO_HEAD_NOTE}</p>
			{/if}
			{#if state.nothingToTick > 0}
				<p class="since-note">
					{nothingToTickNote(state.nothingToTick)}
				</p>
			{/if}
			{#if part.tally.unmarked > 0}
				<p class="unmarked">
					You had marked {countOf(part.tally.unmarked, 'change', 'changes')} here as reviewed. {part
						.tally.unmarked === 1
						? 'It is'
						: 'They are'} unmarked now because lines close to {part.tally.unmarked === 1
						? 'it'
						: 'them'} changed in this version, so {part.tally.unmarked === 1 ? 'it is' : 'they are'} worth
					reading again.
				</p>
			{/if}
			{#if hiddenWhiteSpace > 0}
				<div class="white-space">
					<p id="part-{at}-white-space">
						{countOf(hiddenWhiteSpace, 'change', 'changes')} here only {hiddenWhiteSpace === 1
							? 'changes'
							: 'change'} white space, so {hiddenWhiteSpace === 1 ? 'it is' : 'they are'} drawn as unchanged
						lines. Marking this file as reviewed covers {hiddenWhiteSpace === 1 ? 'it' : 'them'} too.
						{#if whiteSpaceMatters !== undefined}
							In {whiteSpaceMatters}, white space can change what a line means, so {hiddenWhiteSpace ===
							1
								? 'it is'
								: 'they are'} worth a look.
						{/if}
					</p>
					<button
						type="button"
						class="small"
						onclick={() => {
							viewer.showWhiteSpace(at);
							// The button goes with what it showed; focus stays in the part, on its name.
							document.getElementById(`part-${String(at)}-toggle`)?.focus();
						}}
					>
						Show them<span class="visually-hidden">: {shown}</span>
					</button>
				</div>
			{/if}
			{#if part.fileUnit !== null && part.added + part.removed > 0}
				<p class="file-change" class:mode-change={part.modeChange !== null}>
					{#if part.modeChange === null}
						{capitalised(part.fileUnit)}
					{:else}
						{part.fileUnit === '' ? 'Its' : `${capitalised(part.fileUnit)}: its`} mode changed from
						<code>{part.modeChange.from}</code> to <code>{part.modeChange.to}</code>.
					{/if}
				</p>
			{/if}
			{#if part.content === 'submodule'}
				<p class="about muted">
					A submodule: its files belong to another repository, so only the commit it points at
					changed.
				</p>
			{:else if large}
				<p class="about muted">
					This is a large change: {countOf(part.rows, 'line', 'lines')}. It is not shown until you
					ask, so the page stays quick.
				</p>
				<button
					type="button"
					onclick={() => {
						state.showLarge = true;
						void viewer.load(at);
						// The button goes; focus stays in the part, on its name.
						document.getElementById(`part-${String(at)}-toggle`)?.focus();
					}}
				>
					Show this large change
				</button>
			{:else if state.lines.kind === 'loaded'}
				{@const lines = state.lines}
				{#if lines.image !== null}
					<ImageDiff
						image={lines.image}
						name={shown}
						mode={imageMode}
						saving={imageModeSaving}
						onmode={onimagemode}
						names={sideNames(viewer.since)}
						address={(side: Side) =>
							viewer.client.imageAddress(viewer.id, {
								version: viewer.version,
								side,
								path: part.path,
								// In the changes since, the earlier side is the file as it was then.
								...(side === 'old' && viewer.since !== undefined ? { compare: viewer.since } : {})
							})}
					/>
				{/if}
				{#if lines.sizes !== null}
					{#if lines.image === null}
						<p class="about muted">
							A binary file, so it is not shown as text:
							{describeSizes(lines.sizes, sideNames(viewer.since))}.
						</p>
					{/if}
				{:else if lines.blocks.length > 0}
					{#if markdown}
						<div class="markdown-ways">
							<div class="switch" role="group" aria-label="Draw {shown}">
								{#each MARKDOWN_VIEWS as way (way)}
									<button
										type="button"
										class="small"
										id="part-{at}-markdown-{way}"
										aria-pressed={markdownView === way}
										aria-busy={markdownViewSaving}
										onclick={() => {
											viewer.current = at;
											onmarkdownview(way);
										}}
									>
										{markdownViewName(way)}
									</button>
								{/each}
							</div>
							<span class="muted keys-hint" aria-hidden="true"><kbd>m</kbd> switches</span>
						</div>
					{/if}
					{#if rendered && firstPart !== undefined}
						<p class="about muted">
							{shown} is drawn rendered, whole, in its first part, in {viewer.groupOfPart(
								firstPart.index
							)?.name ?? 'another group'}.
						</p>
						<button
							type="button"
							class="small"
							onclick={() => {
								ongo(part.path, firstPart.part.group);
							}}
						>
							Go to it<span class="visually-hidden">: {shown}</span>
						</button>
					{:else if rendered}
						<MarkdownView
							{viewer}
							{at}
							path={part.path}
							name={shown}
							{comments}
							onsource={(side: Side, line: LineNumber) => {
								onsource(at, side, line);
							}}
							{onthing}
							{onopenfile}
							{ontop}
						/>
					{:else if fellBack !== undefined && firstPart === undefined}
						<p class="about muted">{fellBack}</p>
					{/if}
				{/if}
				{#if lines.sizes === null && lines.blocks.length > 0 && !rendered}
					{@render sourceLines(lines)}
				{/if}
			{:else if state.lines.kind === 'failed'}
				<p class="problem" role="alert">{state.lines.message}</p>
				<button
					type="button"
					onclick={() => {
						state.lines = { kind: 'waiting' };
						void viewer.load(at);
						// The button goes while the lines come; focus stays in the part, on its name.
						document.getElementById(`part-${String(at)}-toggle`)?.focus();
					}}
				>
					Try again
				</button>
			{:else}
				<p class="about loading muted">Loading the lines…</p>
			{/if}
		{/if}
	</div>
</article>

<style>
	.part {
		margin: 0 0 var(--space-16);
		scroll-margin-top: var(--space-16);
	}

	header {
		position: sticky;
		top: var(--sticky-top, 0px);
		overflow-anchor: none;
		z-index: 1;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-4) var(--space-12);
		padding: var(--space-4) var(--space-12);
		background: var(--color-subtle);
		border-radius: var(--radius) var(--radius) 0 0;
	}

	.part:has(.body[hidden]) header {
		border-radius: var(--radius);
	}

	.part:not(:has(.body[hidden])) header {
		border-bottom: 1px solid var(--color-border);
	}

	h3 {
		margin: 0;
		min-width: 0;
	}

	.toggle {
		margin-inline: calc(-1 * var(--space-8)) calc(-1 * var(--space-4));
		padding: var(--space-2) var(--space-8);
		font-weight: var(--weight-semibold);
		text-align: left;
	}

	.toggle .chevron {
		color: var(--color-muted);
	}

	.toggle .path {
		overflow-wrap: anywhere;
	}

	/* Where else the file is: small and quiet, a long section's name cut short. */
	.also {
		max-width: 16rem;
		overflow: hidden;
		white-space: nowrap;
		text-overflow: ellipsis;
		font-size: var(--size-small);
		color: var(--color-muted);
	}

	/* How much there is and what to do with it, kept together at the right. */
	.end {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: flex-end;
		gap: var(--space-4) var(--space-12);
		min-height: 1.75rem;
		margin-left: auto;
	}

	/* A phone's header keeps to the path and one line of controls: the tick shows how far the file is, and these words are only read out. */
	@media (max-width: 30rem) {
		.tally,
		.ordinary {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
			white-space: nowrap;
		}
	}

	.body {
		overflow: hidden;
		border-radius: 0 0 var(--radius) var(--radius);
	}

	.unmarked,
	.since-note,
	.file-change,
	.about,
	.body > .problem {
		margin: 0;
		padding: var(--space-8) var(--space-12);
	}

	.since-note {
		color: var(--color-muted);
		border-bottom: 1px solid var(--color-border);
	}

	.step-note {
		padding: 0 var(--space-12);
		border-bottom: 1px solid var(--color-border);
	}

	.unmarked {
		background: var(--color-attention-background);
		border-bottom: 1px solid var(--color-attention-border);
	}

	.white-space {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-4) var(--space-12);
		padding: var(--space-8) var(--space-12);
		background: var(--color-subtle);
		border-bottom: 1px solid var(--color-border);
	}

	.markdown-ways {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: var(--space-8) var(--space-12);
		padding: var(--space-8) var(--space-12);
		border-bottom: 1px solid var(--color-border);
	}

	.white-space p {
		margin: 0;
	}

	.file-change {
		font-weight: var(--weight-semibold);
		border-bottom: 1px solid var(--color-border);
	}

	/* A change of mode or kind is easy to miss and can matter a great deal. */
	.file-change.mode-change {
		background: var(--color-attention-background);
		border-bottom-color: var(--color-attention-border);
	}

	.modes code {
		font-size: inherit;
	}

	.plain {
		border-bottom: 1px solid var(--color-border);
	}

	.body > button {
		margin: 0 var(--space-12) var(--space-12);
	}

	.refused {
		border-bottom: 1px solid var(--color-border);
	}

	/*
	 * A narrow window gives the code as much of its width as still keeps things
	 * apart: the part runs the window's full width, edge to edge, with no border or
	 * corners at its sides, and its words keep the page's margin.
	 */
	@media (max-width: 60rem) {
		.part {
			margin-inline: calc(-1 * var(--page-margin));
			border-inline: 0;
			border-radius: 0;
		}

		header,
		.part:has(.body[hidden]) header,
		.body {
			border-radius: 0;
		}

		header,
		.unmarked,
		.since-note,
		.file-change,
		.about,
		.body > .problem,
		.white-space,
		.markdown-ways,
		.step-note {
			padding-inline: var(--page-margin);
		}

		.body > button {
			margin-inline: var(--page-margin);
		}
	}
</style>
