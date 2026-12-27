/**
 * What a diff's page holds while a person reads it: its parts in reading order
 * with whether each is open and what of its lines has been fetched, the
 * by-file list, the filter, where the person is, and what to announce. The
 * page draws it; everything it changes on the daemon goes through the typed
 * client, on the version the page shows.
 *
 * Lines are fetched a part at a time, when a part comes near the screen or is
 * opened, and unchanged lines a step at a time, so a diff of 2,000 files opens
 * as fast as a small one. A very large part waits behind "Show this large
 * change" until asked.
 *
 * Code is coloured by language when the person wants it: once a part's lines
 * are shown, the colours of the lines it shows are asked for, a few parts at a
 * time, and drawn when they come; until then the lines are plain, in the same
 * place. Lines opened later are coloured the same way.
 *
 * Parts' lines are fetched at most `PART_REQUESTS_AT_ONCE` at a time
 * (`requests.ts`), and a large diff is drawn a batch a frame after its first
 * screen. The stamp of the frame applied last is the page's `data-frame`, on
 * its main content, which a spec waits on to know a refresh was applied, since
 * a tick's answer leaves it as it was.
 */
import type { ReviewNumber } from '#lib/core/review-number.tiny.ts';
import { describeApiError, type ApiClient, type ApiError } from '#lib/api/client.ts';
import { MOST_ROWS_READ } from '#lib/api/schemas.ts';
import type {
	DeclarationRowView,
	DeclarationsView,
	RowColoursView,
	DiffPage,
	DiffPageGroup,
	DiffSummary,
	DiscussionView,
	FileView,
	GroupKeyView,
	Marked,
	NoteAction,
	RequestAction,
	PartView,
	ShownLineView,
	SideColoursView,
	TallyView,
	ViewName
} from '#lib/api/schemas.ts';
import { groupKeyId } from '#lib/core/group-key-id.tiny.ts';
import { lineNumberOf, type LineNumber } from '#lib/core/line-number.tiny.ts';
import { resolveEscapedPath, type EscapedPath } from '#lib/core/path-bytes.ts';
import type { Side } from '#lib/core/side.tiny.ts';
import { namedAsImage } from '#lib/core/image/image-format.ts';
import { shownPath } from '#lib/core/shown-path.tiny.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { unitCountOf } from '#lib/core/unit-count.tiny.ts';
import {
	EXPANSION_STEP,
	linesToOpen,
	stillHidden,
	type Direction,
	type Opened
} from '#lib/core/viewer/expansion.ts';
import { bookmarkContext, openedContext, type BookmarkLine } from './bookmark.ts';
import type { BlockState, LineColours, OpenLine, PartState } from './part-state.ts';
import type { LineSpan } from '#lib/core/viewer/part-lines.ts';
import {
	nextShown,
	nextWaiting,
	previousShown,
	shownParts
} from '#lib/core/viewer/reading-order.ts';
import { partIndexOf, type PartIndex } from '#lib/core/part-index.tiny.ts';
import {
	nextUnreadPlace,
	summariesLeft,
	summariesWaiting,
	type HeadPlace,
	type HeadsLeft,
	type ReadingPlace,
	type ToRead
} from '#lib/core/viewer/reading-places.ts';
import { sectionStoodFor } from '#lib/core/viewer/parts.ts';
import { inReadingOrder, type PlacedRow } from '#lib/core/viewer/declaration-lines.ts';
import type { DeclarationToken } from '#lib/core/code/declaration-token.tiny.ts';
import type { WritingToken } from '#lib/core/review/writing-token.tiny.ts';
import type { SummaryPlace } from '#lib/core/review/summary-read.ts';
import type { OrderStep } from '#lib/core/order-step.tiny.ts';
import type { SectionId } from '#lib/core/section-id.tiny.ts';
import { countOf, describeChanges, formatCount } from '#lib/core/viewer/words.ts';
import { pageClient } from '#lib/ui/client.ts';
import { isMarkdownPath } from '#lib/core/markdown/markdown-file.ts';
import { markdownProblem, type MarkdownRead } from './markdown-sides.ts';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import type { Layout, ViewSettings } from '#lib/core/settings.ts';
import { spansOf } from '#lib/core/viewer/line-spans.ts';
import { couldBeColoured, languageOf } from '#lib/core/highlight/language.ts';
import { hasPack } from '#lib/core/code/packs.ts';
import {
	quietWhiteSpace,
	type LineForWhiteSpace,
	type Quieted
} from '#lib/core/viewer/white-space.ts';
import { AskedLines, COLOUR_REQUESTS_AT_ONCE, PART_REQUESTS_AT_ONCE, Turns } from './requests.ts';
import { hiddenIn } from './white-space-notice.ts';
import { DiffSearch, type CarriedSearch } from './search.svelte.ts';
import { pageNow, refusalOf, type ChangeRefused } from './said.ts';
import type { Milliseconds } from '#lib/core/milliseconds.tiny.ts';
import type { SinceStart } from '#lib/core/since/since-files.ts';
import {
	describeSinceStart,
	filesApart,
	sameSinceStart,
	sinceStartText
} from '#lib/core/since/since-view.ts';
import { describeProgress } from '#lib/core/viewer/outline.ts';
import { map as mapResult } from '#lib/core/result.ts';

/** Where the changes since a frame shows start, read from it; undefined for the whole diff. */
/** A file of the changes since, as the frame gives it. */
type SinceFileView = NonNullable<DiffPage['comparison']>['files'][number];

export function startOf(comparison: DiffPage['comparison']): SinceStart | undefined {
	if (comparison === null) return undefined;
	return comparison.review === null
		? { kind: 'version', version: comparison.from }
		: { kind: 'review', review: comparison.review };
}

/** How many parts are drawn at first, and how many more after each frame. */
export const FIRST_BATCH = 40;
export const NEXT_BATCH = 30;

/** A part with more rows than this waits behind "Show this large change". */
export const LARGE_PART_ROWS = 800;

/**
 * Each hunk's lines as drawn, with white space shown and hidden, worked out
 * once: a hunk of 80,000 rows is drawn a chunk at a time, and each chunk would
 * otherwise work them out again.
 */
const DRAWN = new WeakMap<
	readonly ShownLineView[],
	{
		readonly plain?: readonly Quieted<ShownLineView>[];
		readonly quiet?: readonly Quieted<ShownLineView>[];
	}
>();

/** What the white-space rule needs of a line: its kind, text and group. */
function forWhiteSpace(line: ShownLineView): LineForWhiteSpace {
	return {
		kind: line.kind,
		text: line.text,
		group:
			line.kind === 'context' || line.home.kind === 'here'
				? ''
				: placeKey(line.home.group, line.home.step)
	};
}

/** Puts the colours of one side's lines that came where the page draws them from. */
function putColours(into: LineColours['old'], side: SideColoursView): void {
	if (side?.kind !== 'coloured') return;
	for (const line of side.lines) into.set(line.number, line.runs);
}

/**
 * The lines a part's blocks show, by the side whose colours they take: a
 * removed line its old line, an added, unchanged or opened line its new one.
 * Changes of another group are shown muted, so they are not coloured.
 */
export function shownLineNumbers(blocks: readonly BlockState[]): {
	readonly old: readonly LineNumber[];
	readonly new: readonly LineNumber[];
} {
	const old: LineNumber[] = [];
	const now: LineNumber[] = [];
	for (const block of blocks) {
		if (block.kind === 'hidden') {
			for (const line of openedContext(block)) now.push(line.new);
			continue;
		}
		for (const line of block.lines) {
			switch (line.kind) {
				case 'context':
					now.push(line.new);
					break;
				case 'deleted':
					if (line.home.kind === 'here') old.push(line.old);
					break;
				case 'added':
					if (line.home.kind === 'here') now.push(line.new);
					break;
			}
		}
	}
	return { old, new: now };
}

/** How long the page waits before it asks again for declarations not read yet. */
const DECLARATIONS_AGAIN_MS = 3_000;
/** How many times, at most, the page asks for declarations. */
const DECLARATIONS_TRIES = 3;

/** Whether a file's language has a pack, so it may have declarations changed (DESIGN 8.7). */
function mayDeclare(path: EscapedPath): boolean {
	const language = languageOf(path);
	return language !== undefined && hasPack(language);
}

/** Declarations changed of a panel, each row with its file, in the order they are read (DESIGN 8.7). */
export type DeclaredRows = readonly PlacedRow<DeclarationRowView, EscapedPath>[];

export interface GroupInfo {
	readonly key: GroupKeyView;
	readonly id: string;
	/** Its element's id on the page. */
	readonly anchor: string;
	/** As the page names it: a section's title, "Ignored", "Not sorted yet". */
	readonly name: string;
	/** A section's title, its Tests group's too; null for the other groups. */
	readonly title: DiffPageGroup['title'];
	/** The section it stands for: its own, or its tests' when the section is not listed. */
	readonly section: SectionId | undefined;
	readonly summary: DiffPage['overview'];
	/** What the agent says to look for in it. */
	readonly lookFor: DiffPageGroup['lookFor'];
	/** Names its section's summary and what to look for, when it has either. */
	readonly writing: WritingToken | undefined;
	/** Its section's cross-references, listed under "See also", on the group that shows its summary. */
	readonly references: DiffPageGroup['references'];
	/** Its parts' places in reading order: `first` to `first + count - 1`. */
	readonly first: PartIndex;
	readonly count: number;
}

/** A place written as text: a group, and its step in a section's reading order. */
export function placeKey(group: GroupKeyView, step: OrderStep | null): string {
	return step === null ? groupKeyId(group) : `${groupKeyId(group)}#${String(step)}`;
}

function keyOf(group: GroupKeyView, path: EscapedPath, step: OrderStep | null): string {
	return `${placeKey(group, step)}\u0000${path}`;
}

/**
 * The same group with tests shown the other way: a section and its Tests
 * group, which hold each other's parts when tests are put apart or back.
 */
function acrossViews(key: GroupKeyView): GroupKeyView | undefined {
	switch (key.kind) {
		case 'section':
			return { kind: 'tests', section: key.section };
		case 'tests':
			return { kind: 'section', section: key.section };
		case 'ignored':
		case 'uncategorised':
			return undefined;
	}
}

/** Whether two tallies count the same changes. */
function sameUnits(a: PartView, b: PartView): boolean {
	return a.added === b.added && a.removed === b.removed && a.tally.units === b.tally.units;
}

/** The section whose summary a group shows, if it is a section's or its Tests group. */
function sectionOf(key: GroupKeyView): SummaryPlace | undefined {
	return key.kind === 'section' || key.kind === 'tests'
		? { kind: 'section', section: key.section }
		: undefined;
}

/** The agent's writing, as the page keeps it read: where it is and what names its words. */
function readKey(place: SummaryPlace, writing: WritingToken): string {
	return `${place.kind === 'overview' ? '' : place.section}\u0000${writing}`;
}

/** Whether a part still waits for the reviewer. */
export function waits(part: PartView): boolean {
	return part.group.kind !== 'ignored' && part.tally.reviewed < part.tally.units;
}

/** Whether every change of a part, file or group is reviewed. */
export function done(tally: TallyView): boolean {
	return tally.units > 0 && tally.reviewed === tally.units;
}

/**
 * Whether a part is open after a regroup: as it was, but a part done now that
 * was part of one that was not is put away, as a tick would. One made of two,
 * the code and the tests of a section, is open if either was.
 */
function openAfter(part: PartView, before: readonly PartState[]): boolean {
	if (before.length === 0) return part.group.kind !== 'ignored' && !done(part.tally);
	if (!before.some((b) => b.open)) return false;
	return !done(part.tally) || before.some((b) => b.open && done(b.part.tally));
}

/** Whether some but not all changes of a part, file or group are reviewed: its box is partly ticked. */
export function partly(tally: TallyView): boolean {
	return tally.reviewed > 0 && tally.reviewed < tally.units;
}

/**
 * Puts a tick box back as the diff has it, ticked, partly ticked or not, after
 * a press whose tick may not have happened: the browser changed the box when
 * pressed, and only a change of the tally would change it back.
 */
export function showTally(box: HTMLInputElement, tally: TallyView): void {
	box.checked = done(tally);
	box.indeterminate = partly(tally);
}

function shownOf(path: EscapedPath | undefined): string {
	return path === undefined ? '' : shownPath(path);
}

function sameTally(a: TallyView, b: TallyView): boolean {
	return (
		a.units === b.units &&
		a.reviewed === b.reviewed &&
		a.fresh === b.fresh &&
		a.unmarked === b.unmarked
	);
}

export function sumTallies(tallies: readonly TallyView[]): TallyView {
	let units = 0;
	let reviewed = 0;
	let fresh = 0;
	let unmarked = 0;
	for (const t of tallies) {
		units += t.units;
		reviewed += t.reviewed;
		fresh += t.fresh;
		unmarked += t.unmarked;
	}
	return {
		units: unitCountOf(units),
		reviewed: unitCountOf(reviewed),
		fresh: unitCountOf(fresh),
		unmarked: unitCountOf(unmarked)
	};
}

/** A group as the page names it. */
export function groupName(key: GroupKeyView, title: string | null): string {
	switch (key.kind) {
		case 'section':
			return title ?? key.section;
		case 'tests':
			return `Tests: ${title ?? key.section}`;
		case 'ignored':
			return 'Ignored';
		case 'uncategorised':
			return 'Not sorted yet';
	}
}

/** What the reviewer ticks, as the API names it. */
export type TickTarget =
	| { readonly kind: 'part'; readonly at: PartIndex }
	| { readonly kind: 'file'; readonly path: FileView['path'] }
	| { readonly kind: 'group'; readonly group: GroupInfo };

/** A tick of a file or a group that did not happen, and why. */
export interface Refusal {
	readonly kind: 'file' | 'group';
	/** The file's path, or the group's id. */
	readonly key: string;
	/** "Nothing was marked." and why, with what to do. */
	readonly message: string;
	/** The diff has a newer version than the page shows. */
	readonly behind: boolean;
}

/** What a tick came to, for the page to move focus and say so. */
export type TickOutcome =
	| {
			readonly kind: 'marked';
			readonly groupFinished: GroupInfo | undefined;
			readonly allDone: boolean;
			readonly refresh: boolean;
	  }
	| { readonly kind: 'refused'; readonly outOfDate: boolean }
	| { readonly kind: 'sorting-changed'; readonly message: string };

/** What can be done to the agent's notes, without the version, which is the one shown. */
export type NoteActionKind = DistributiveOmit<NoteAction, 'version'>;

/** What can be done to the reviewer's questions for the agent, without the version shown. */
export type RequestActionKind = DistributiveOmit<RequestAction, 'version'>;
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** A frame the page read, with when its request was sent, by the page's clock (`pageNow`). */
export interface FrameRead {
	readonly frame: DiffPage;
	readonly sentAt: Milliseconds;
}

export class Viewer {
	/** Posted comments for this PR, independent of the local review draft. */
	discussion = $state.raw<DiscussionView>();
	readonly id: ReportId;
	readonly version: RevisionNumber;
	/** The finished review the page shows the Delve as of, read-only; undefined for the Delve as it is. */
	readonly asOf: ReviewNumber | undefined;
	readonly view: ViewName;
	/** In the changes since a review (DESIGN 6.5): where they start; undefined for the whole diff. */
	readonly since: SinceStart | undefined;
	/** The comparison the changes since are of, with its files; null for the whole diff. */
	readonly comparison: DiffPage['comparison'];
	/**
	 * Declarations changed (DESIGN 8.7), each file's part's rows in each group,
	 * once they have come; null while they are on their way. Asked for once
	 * per viewer, so a regroup asks again, and only when a file's language
	 * has a pack, so a page with none waits for nothing.
	 */
	declarations = $state.raw<DeclarationsView['parts'] | null>(null);
	/**
	 * Whether Declarations changed is still on its way, so a placeholder where
	 * it will be says it is busy; only a place kept after a regroup waits on
	 * it (`declarationsSoon`).
	 */
	declarationsWaiting = $state(true);
	/** Why Declarations changed could not be read, in words, to say where it would be. */
	declarationsProblem = $state<string | null>(null);
	/** The files whose code diff delver could not read, which list no declarations. */
	declarationsUnread = $state.raw<readonly EscapedPath[]>([]);
	/** The files diff delver has not read yet, as when it was busy, which may have some. */
	declarationsPending = $state.raw<readonly EscapedPath[]>([]);
	/** Whether the page asks again, in a moment, for the files not read yet. */
	declarationsAskingAgain = $state(false);
	/**
	 * The colours of Declarations changed's headers (DESIGN 8.3), by file and
	 * by row's place among its file's rows, once they have come: until then,
	 * and where they cannot be had, the rows are drawn plain. Asked for after
	 * the rows, which never wait for them.
	 */
	declarationColours = $state.raw<ReadonlyMap<EscapedPath, ReadonlyMap<number, RowColoursView>>>(
		new SvelteMap()
	);
	/** How many times the colours of Declarations changed were asked for: only the newest answer is drawn. */
	#colourAsks = 0;
	/** The timer that asks again for declarations not read yet. */
	#askAgain: ReturnType<typeof setTimeout> | undefined;
	/** Settled once the first answer for Declarations changed has come, or none is asked for. */
	#declarationsCame = Promise.withResolvers<undefined>();
	/**
	 * Whether the version's declarations were all read for the viewer this one
	 * replaced, so the daemon has them kept and answers at once.
	 */
	#declarationsKept = false;
	/**
	 * Whether Declarations changed is shown (DESIGN 8.7), the person's
	 * setting: hidden, no group lists any, nor has it as a step, and it is
	 * not asked for (`showDeclarationsNow`).
	 */
	showDeclarations = $state(true);
	/** Whether the diff has a file in a language with a pack, outside the changes since. */
	readonly #mayDeclare: boolean;
	/** Whether the diff may have Declarations changed, so the View menu offers to hide it. */
	get mayDeclare(): boolean {
		return this.#mayDeclare;
	}
	/** Whether Declarations changed was asked for, as it is once it is shown. */
	#declarationsAsked = false;
	/** Set once a newer viewer replaced this one, or the page was left: it asks for nothing more. */
	#stopped = false;
	/**
	 * Why the changes since could not be shown when they were asked for, in
	 * words, for the page to say in place and show the whole diff instead.
	 */
	sinceRefused = $state<{ readonly message: string; readonly reason: string }>();
	/**
	 * How a file of the diff changed, in the words its head shows: in the
	 * changes since (DESIGN 6.5), how it changed since, "changed" for a file
	 * the whole diff calls added; otherwise `whole`, the whole diff's words.
	 */
	changeOf(path: PartView['path'], whole: PartView['change']): PartView['change'] {
		// The comparison's files are the few the author changed since, not the whole diff's.
		const since = this.comparison?.files.find((f) => f.inDiff === path && f.kind !== 'base-only');
		return since?.change ?? whole;
	}
	/**
	 * The comparison's files the changes since show apart, after the sections
	 * (`SinceApart.svelte`), which no search of the diff reads: the author's
	 * that no part holds, with nothing of this version to tick, such as one
	 * put back as it was or one whose only change since is a line put back,
	 * and those only the base changed (`filesApart` in `core/since/since-view.ts`).
	 * None for the whole diff.
	 */
	get filesApart(): {
		readonly untickable: readonly SinceFileView[];
		readonly baseOnly: readonly SinceFileView[];
	} {
		return filesApart(this.comparison?.files ?? [], (path) =>
			this.parts.some((p) => p.part.path === path)
		);
	}
	#frame: string;
	/** The stamp of the frame the page applied last, for the page to mark (`data-frame`). */
	get frame(): string {
		return this.#frame;
	}
	#sorting: string;
	readonly assignments: DiffPage['assignments'];
	/** A lazy request found that this frame's assignments are no longer current. */
	assignmentsChanged = $state(false);
	readonly sorted: boolean;
	/** Whether any change outside Ignored is a test or a snapshot, so tests can be shown apart. */
	readonly hasTests: boolean;
	groups: readonly GroupInfo[];
	overview = $state<DiffPage['overview']>(null);
	/** The agent's notes on this version, dismissed ones too; promoted ones are comments by then. */
	notes = $state.raw<DiffPage['notes']>([]);
	/** The first note waiting in reading order, which says what a note is. */
	readonly firstNote = $derived.by(() => {
		const waiting = this.notes.filter((n) => !n.dismissed).map((n) => n.anchor.path);
		const first = this.parts.find((p) => waiting.includes(p.part.path))?.part.path;
		return this.notes
			.filter((n) => !n.dismissed && n.anchor.path === first)
			.sort((a, b) => a.anchor.first - b.anchor.first)[0]?.id;
	});
	/** How many of the agent's notes on this version were promoted into the draft, which `notes` leaves out. */
	notesPromoted = $state(0);
	/** What to say of notes left on an earlier version that were not carried to this one. */
	earlierNotes = $state.raw<DiffPage['earlierNotes']>(null);
	/** Whether the agent's notes are drawn at their lines; the person's setting. */
	showNotes = $state(true);
	/** Whether Markdown files that may be are drawn rendered, so none of their lines are; the person's setting. */
	markdownRendered = $state(false);
	/** The reviewer's questions for the agent, on every version (DESIGN 7.2). */
	requests = $state.raw<DiffPage['requests']>([]);
	/** Whether an agent is listening for them now: "Agent connected". */
	agentConnected = $state(false);
	/** The Delve's latest finished review, so the page offers its history; null before the first. */
	latestReview = $state<ReviewNumber | null>(null);
	/** Where the changes since can start, newest first, each with when (DESIGN 6.5). */
	sinceChoices = $state.raw<DiffPage['sinceChoices']>([]);
	/** The threads of earlier reviews on this version (DESIGN 6.3). */
	threads = $state.raw<NonNullable<DiffPage['threads']>>([]);
	summary: DiffSummary;
	/**
	 * When the request that brought `summary` was sent, by the page's clock, so
	 * an answer sent before a refusal says nothing of it (`Comments.readOpen`).
	 */
	summarySentAt: Milliseconds;
	parts: PartState[];
	files: FileView[];
	/** "Only what I have not reviewed". */
	onlyWaiting: boolean;
	/** The part the person is on: the last moved to, or the one holding focus. */
	current = $state<PartIndex>();
	/**
	 * The agent's overview, a group's summary or its panel of Declarations
	 * changed, when the page took the person there and they have not moved
	 * since: moving on from it marks it read.
	 */
	atSummary = $state<HeadPlace>();
	readonly savingFiles = new SvelteSet<EscapedPath>();
	readonly savingGroups = new SvelteSet<string>();
	/** A manual fold or a row in use overrides the default until the next review action. */
	readonly #panelOpen: SvelteMap<string, boolean>;
	/** Local overrides of the rows sent with the panel. Keep them through a regroup, including pending ticks. */
	readonly #panelMarks: {
		read: SvelteMap<DeclarationToken, boolean>;
		saving: SvelteSet<DeclarationToken>;
		problems: SvelteMap<string, string>;
	};
	/** What names the overview's words, when there is one. */
	#overviewWriting = $state<WritingToken>();
	/** The agent's texts the reviewer has read, by where each is and what names its words (`readKey`). */
	readonly #read = new SvelteSet<string>();
	/**
	 * How many parts, in reading order, are drawn. A large diff is drawn a
	 * batch at a time after its first screen, so the first file is readable at
	 * once and the page stays responsive while the rest are drawn.
	 */
	rendered = $state(FIRST_BATCH);
	/** What the page says to screen readers, politely. */
	announcement = $state('');
	/** Why the last tick of a file or a group did not happen; a part's is the part's own. */
	refused = $state<Refusal>();
	/** Whether changes that only change white space are drawn as unchanged lines; the person's setting. */
	hideWhiteSpace = $state(false);
	/** Whether code is coloured by language; the person's setting. */
	colouring = $state(true);
	/**
	 * How parts' lines are drawn: the person's setting, but one column when the
	 * window is too narrow for two.
	 */
	layout = $state<Layout>('unified');

	/** Searching within the diff. */
	readonly search: DiffSearch;
	/** How it asks the daemon: the page's own client, or a test's. */
	readonly client: ApiClient;

	/** Where each part is; fixed for the viewer's life, so not reactive. */
	readonly #byKey: ReadonlyMap<string, PartIndex>;
	readonly #groupOf: number[] = [];
	/** Where each file is in the by-file list. */
	readonly #fileAt: ReadonlyMap<EscapedPath, number>;
	/** Parts' lines being fetched, and those waiting their turn (`PART_REQUESTS_AT_ONCE`). */
	readonly #lineTurns = new Turns(PART_REQUESTS_AT_ONCE);
	/** Parts' colours being fetched, and those waiting their turn. */
	readonly #colourTurns = new Turns(COLOUR_REQUESTS_AT_ONCE);
	/** Parts' lines on their way, so a second asker waits for the same answer. */
	readonly #loading = new WeakMap<PartState, Promise<void>>();
	/** Unchanged lines being opened in each part, so a key pressed meanwhile can wait for them. */
	readonly #opening = new WeakMap<PartState, Promise<unknown>>();
	/** Which lines' colours each part has asked for, so none is asked for twice. */
	readonly #askedColours = new AskedLines();
	/** How many ticks have been answered, so a slower refresh never undoes a newer tick. */
	#ticks = 0;

	constructor(
		read: FrameRead,
		onlyWaiting: boolean,
		settings: ViewSettings,
		client: ApiClient = pageClient(),
		/** The search of the version shown before, which this one takes over. */
		search?: CarriedSearch,
		/** The same version before the agent changed its sorting, or with tests shown the other way. */
		previous?: Viewer
	) {
		const page = read.frame;
		this.client = client;
		this.summary = $state.raw(page.summary);
		this.summarySentAt = read.sentAt;
		this.colouring = settings.colours;
		this.hideWhiteSpace = settings.hideWhiteSpace;
		this.showNotes = settings.agentNotes;
		this.markdownRendered = settings.markdownView === 'rendered';
		this.onlyWaiting = $state(onlyWaiting);
		this.id = page.summary.id;
		this.version = page.summary.version;
		this.asOf = page.asOf?.review;
		this.view = page.view;
		this.comparison = page.comparison;
		this.since = startOf(page.comparison);
		this.#frame = $state(page.frame);
		this.#sorting = page.sorting;
		this.assignments = page.assignments;
		this.sorted = page.sorted;
		this.hasTests = page.hasTests;
		this.overview = page.overview;
		this.notes = page.notes;
		this.notesPromoted = page.notesPromoted;
		this.earlierNotes = page.earlierNotes;
		this.requests = page.requests;
		this.agentConnected = page.agentConnected;
		this.latestReview = page.latestReview;
		this.sinceChoices = page.sinceChoices;
		this.threads = page.threads;
		this.#takeRead(page);
		// The same version's colours, drawn at once after a regroup.
		if (previous !== undefined && previous.version === this.version) {
			this.declarationColours = previous.declarationColours;
		}
		this.#declarationsKept =
			previous !== undefined &&
			previous.version === this.version &&
			previous.declarations !== null &&
			previous.declarationsPending.length === 0;
		// Read on the page before a regroup, whether or not it has been saved yet.
		if (previous !== undefined) for (const key of previous.#read) this.#read.add(key);
		// A new overview or other frame update must not close a row the reader is using.
		this.#panelOpen =
			previous !== undefined &&
			previous.version === this.version &&
			previous.assignments === page.assignments
				? previous.#panelOpen
				: new SvelteMap();
		this.#panelMarks =
			previous === undefined
				? { read: new SvelteMap(), saving: new SvelteSet(), problems: new SvelteMap() }
				: previous.#panelMarks;
		// Only the way tests are shown has changed: what is fetched of a part is kept.
		const regrouped =
			previous !== undefined &&
			previous.view !== page.view &&
			previous.assignments === page.assignments &&
			sameSinceStart(previous.since, this.since);
		const partsOfFile = new SvelteMap<EscapedPath, number>();
		if (regrouped) for (const p of previous.parts) partsOfFile.set(p.part.path, p.part.of);
		const listed = new SvelteSet(page.groups.map((g) => groupKeyId(g.key)));
		const groups: GroupInfo[] = [];
		const parts: PartState[] = [];
		const byKey = new SvelteMap<string, PartIndex>();
		for (const group of page.groups) {
			const info: GroupInfo = {
				key: group.key,
				id: groupKeyId(group.key),
				anchor: `group-${groupKeyId(group.key)}`,
				name: groupName(group.key, group.title),
				title: group.title,
				section: sectionStoodFor(group.key, listed),
				summary: group.summary,
				lookFor: group.lookFor,
				writing: group.writing?.token,
				references: group.references,
				first: partIndexOf(parts.length),
				count: group.parts.length
			};
			groups.push(info);
			for (const part of group.parts) {
				const index = partIndexOf(parts.length);
				const key = keyOf(part.group, part.path, part.step);
				const before = previous === undefined ? [] : previous.#partsBefore(part, regrouped);
				const same = before.length === 1 ? before[0] : undefined;
				// Its lines are the same when its file is split as it was: a line of another
				// part names the place it is shown in, which may be another in this view.
				const kept =
					regrouped &&
					same !== undefined &&
					sameUnits(same.part, part) &&
					partsOfFile.get(part.path) === part.of &&
					(part.of === 1 || (same.key === key && previous.#partsStay(part.path, page)))
						? same
						: undefined;
				byKey.set(key, index);
				this.#groupOf.push(groups.length - 1);
				parts.push({
					index,
					key,
					measuring: false,
					part,
					open: openAfter(part, before),
					near: before.some((b) => b.near),
					showLarge: before.some((b) => b.showLarge),
					lines: kept?.lines.kind === 'loaded' ? kept.lines : { kind: 'waiting' },
					busy: false,
					problem: '',
					behind: false,
					colours: kept?.colours ?? { old: new SvelteMap(), new: new SvelteMap() },
					colouring: 0,
					plain: kept?.plain,
					nothingToTick: kept?.nothingToTick ?? 0
				});
				// Colours still on their way are asked for again.
				if (kept !== undefined && previous !== undefined && kept.colouring === 0) {
					this.#askedColours.take(index, previous.#askedColours, kept.index);
				}
			}
		}
		this.groups = $state.raw(groups);
		this.#byKey = byKey;
		this.parts = $state(parts);
		// Only a diff with a file in a language with a pack can have any, and only shown are they asked for.
		this.#mayDeclare = parts.some((p) => mayDeclare(p.part.path)) && this.since === undefined;
		this.showDeclarations = settings.declarations;
		if (this.#mayDeclare && this.showDeclarations) {
			this.#declarationsAsked = true;
			void this.#readDeclarations();
		} else {
			this.declarations = [];
			this.declarationsWaiting = false;
			this.#declarationsCame.resolve(undefined);
		}
		if (previous?.current !== undefined) {
			const before = previous.parts[previous.current];
			this.current = before === undefined ? undefined : this.nearestPart(before);
			if (this.current !== undefined) this.drawUpTo(this.current);
		}
		// The summary the person is on stays theirs, found again by its group, whose key names its section.
		const was = previous?.atSummary;
		if (was?.kind === 'overview') this.atSummary = was;
		else if (was?.kind === 'declarations' && previous !== undefined) {
			const id = previous.groups[was.group]?.id;
			const group = groups.findIndex((g) => g.id === id);
			if (group >= 0) this.atSummary = { kind: 'declarations', group };
		} else if (was !== undefined && previous !== undefined) {
			const id = previous.groups[was.group]?.id;
			const found = groups.findIndex((g) => g.id === id);
			const at = id === undefined ? undefined : this.groupAcross(previous, id);
			const group =
				groups[found]?.writing === undefined && at !== undefined ? groups.indexOf(at) : found;
			if (group >= 0) this.atSummary = { kind: 'summary', group };
		}
		this.files = $state([...page.files]);
		const fileAt = new SvelteMap<EscapedPath, number>();
		for (const [at, file] of page.files.entries()) fileAt.set(file.path, at);
		this.#fileAt = fileAt;
		this.search = new DiffSearch(
			this,
			{
				matchCase: settings.searchMatchCase,
				changedOnly: settings.searchChangedOnly,
				skipClosed: settings.searchSkipClosed
			},
			search
		);
	}

	#partWithKey(key: string): PartState | undefined {
		const index = this.#byKey.get(key);
		return index === undefined ? undefined : this.parts[index];
	}

	/**
	 * The parts that held a part's changes before: the same part, and, when tests
	 * are shown another way now, the one its section's tests or code were in.
	 */
	#partsBefore(part: PartView, regrouped: boolean): PartState[] {
		const other = regrouped ? acrossViews(part.group) : undefined;
		return [
			this.#partWithKey(keyOf(part.group, part.path, part.step)),
			other === undefined ? undefined : this.#partWithKey(keyOf(other, part.path, part.step))
		].filter((state) => state !== undefined);
	}

	/** Whether none of a file's parts, here or in another view's frame, is in a Tests group. */
	#partsStay(path: EscapedPath, page: DiffPage): boolean {
		const at = this.#fileAt.get(path);
		return [
			at === undefined ? undefined : this.files[at],
			at === undefined ? undefined : page.files[at]
		].every((file) => file?.path === path && file.parts.every((group) => group.kind !== 'tests'));
	}

	/** The group that stands where one of another viewer's did: the same, or its section's tests or code. */
	groupAcross(before: Viewer, id: string): GroupInfo | undefined {
		const was = before.groups.find((g) => g.id === id);
		if (was === undefined) return undefined;
		const other = acrossViews(was.key);
		return (
			this.groupWithKey(was.key) ?? (other === undefined ? undefined : this.groupWithKey(other))
		);
	}

	/** A section's title, whether the section or only its tests are listed. */
	sectionTitle(section: SectionId): string {
		return (
			this.groups.find(
				(g) => (g.key.kind === 'section' || g.key.kind === 'tests') && g.key.section === section
			)?.title ?? section
		);
	}

	/**
	 * Same slice, or the same with tests shown the other way, then the same file,
	 * then the closest displayed slice.
	 */
	nearestPart(before: PartState): PartIndex | undefined {
		const { group, path, step } = before.part;
		const same = this.#byKey.get(before.key);
		if (same !== undefined && this.shows(same)) return same;
		const other = acrossViews(group);
		const across = other === undefined ? undefined : this.partOf(other, path, step);
		if (across !== undefined && this.shows(across)) return across;
		const file = this.parts.find(
			(part) => part.part.path === before.part.path && this.shows(part.index)
		);
		if (file !== undefined) return file.index;
		const near = Math.min(before.index, this.parts.length - 1);
		if (near < 0) return undefined;
		const index = partIndexOf(near);
		return this.shows(index)
			? index
			: (nextShown(this.shown, index) ?? previousShown(this.shown, index));
	}

	/** The group a part is in. */
	groupOfPart(at: PartIndex): GroupInfo | undefined {
		const group = this.#groupOf[at];
		return group === undefined ? undefined : this.groups[group];
	}

	/** The group with this key, if the page has it. */
	/**
	 * Asks for Declarations changed of the version and view shown; when some
	 * files were not read yet, asks again a moment later, a few times at most.
	 */
	async #readDeclarations(tries = 1): Promise<void> {
		const read = await this.client.readDeclarations(this.id, {
			version: this.version,
			view: this.view
		});
		if (this.#stopped) return;
		// Not there, the page shows the diff without them, and says why.
		this.declarations = read.ok ? read.value.parts : [];
		this.declarationsUnread = read.ok ? read.value.unread : [];
		this.declarationsPending = read.ok ? read.value.pending : [];
		this.declarationsProblem = read.ok ? null : describeApiError(read.error);
		this.declarationsWaiting = false;
		this.#declarationsCame.resolve(undefined);
		if (read.ok && read.value.parts.length > 0) void this.#readDeclarationColours();
		this.declarationsAskingAgain =
			this.declarationsPending.length > 0 && tries < DECLARATIONS_TRIES;
		if (this.declarationsAskingAgain) {
			this.#askAgain = setTimeout(() => {
				void this.#readDeclarations(tries + 1);
			}, DECLARATIONS_AGAIN_MS);
		}
	}

	/**
	 * Asks for the colours of Declarations changed's headers; drawn plain when
	 * they cannot be had. An answer to an earlier ask, which may know fewer
	 * files, never replaces a later one's.
	 */
	async #readDeclarationColours(): Promise<void> {
		this.#colourAsks += 1;
		const ask = this.#colourAsks;
		const read = await this.client.readDeclarationColours(this.id, this.version);
		if (this.#stopped || !read.ok || ask !== this.#colourAsks) return;
		this.declarationColours = new SvelteMap(
			read.value.files.map((file) => [
				file.path,
				new SvelteMap(file.rows.map((r) => [r.number, r]))
			])
		);
	}

	/** The colours of a row's headers, by its file and its place among the file's rows, while code is coloured. */
	declarationColoursOf = (path: EscapedPath, number: number): RowColoursView | undefined =>
		this.colouring ? this.declarationColours.get(path)?.get(number) : undefined;

	/**
	 * Shows Declarations changed, or hides it, as the person chose: shown for
	 * the first time, it is asked for then, the page drawn without it till it
	 * comes.
	 */
	showDeclarationsNow(shown: boolean): void {
		this.showDeclarations = shown;
		if (!shown || this.#declarationsAsked || !this.#mayDeclare || this.#stopped) return;
		this.#declarationsAsked = true;
		this.declarations = null;
		this.declarationsWaiting = true;
		void this.#readDeclarations();
	}

	/**
	 * Settles once Declarations changed has come, when it comes at once
	 * because the viewer this one replaced had it all, as on a regroup: what is
	 * kept in place waits for it, since it moves everything below it. Settles
	 * now otherwise, as reading the code may take long and is not waited for.
	 */
	declarationsSoon(): Promise<undefined> {
		return this.#declarationsKept ? this.#declarationsCame.promise : Promise.resolve(undefined);
	}

	/**
	 * Stops what this viewer would still ask the daemon for by itself: called
	 * when a newer viewer replaces it, as on a regroup or a refresh, and when
	 * the page is left.
	 */
	stop(): void {
		this.#stopped = true;
		this.#declarationsCame.resolve(undefined);
		clearTimeout(this.#askAgain);
		this.#askAgain = undefined;
	}

	/**
	 * The rows each group lists, by its key, in the order they are read: its
	 * files in the order the group shows them, each file's by where its first
	 * change in the group is; none for Ignored, and none in the changes since,
	 * whose files are another comparison's. Worked out once each time
	 * Declarations changed comes or is shown or hidden, as the page asks for
	 * a group's rows many times a tick.
	 */
	readonly #declaredByGroup: ReadonlyMap<string, DeclaredRows> = $derived.by(() => {
		const byGroup = new SvelteMap<string, DeclaredRows>();
		const all = this.declarations;
		if (all === null || !this.showDeclarations || this.since !== undefined) return byGroup;
		const listed = new SvelteMap<string, DeclarationsView['parts'][number]>();
		// The first of a group and path, as a search from the start would find.
		for (const part of all) {
			const key = `${groupKeyId(part.group)} ${part.path}`;
			if (!listed.has(key)) listed.set(key, part);
		}
		for (const group of this.groups) {
			if (group.key.kind === 'ignored') continue;
			const id = groupKeyId(group.key);
			const seen = new SvelteSet<EscapedPath>();
			const files: { path: EscapedPath; rows: DeclarationRowView[] }[] = [];
			for (const state of this.parts.slice(group.first, group.first + group.count)) {
				const path = state.part.path;
				if (seen.has(path)) continue;
				seen.add(path);
				const found = listed.get(`${id} ${path}`);
				if (found !== undefined) files.push({ path, rows: found.rows });
			}
			byGroup.set(id, inReadingOrder(files));
		}
		return byGroup;
	});

	/** The rows a group lists, in the order they are read (`#declaredByGroup`). */
	groupDeclarations(group: GroupInfo): DeclaredRows {
		return this.#declaredByGroup.get(groupKeyId(group.key)) ?? [];
	}

	/** A file's own rows, in every group but Ignored, each once, in its order, as By file lists them. */
	fileDeclarations(path: EscapedPath): DeclaredRows {
		const all = this.declarations;
		if (all === null || !this.showDeclarations || this.since !== undefined) return [];
		const rows: DeclarationRowView[] = [];
		for (const part of all) {
			if (part.path !== path || part.group.kind === 'ignored') continue;
			for (const row of part.rows) {
				if (!rows.some((r) => r.number === row.number)) rows.push(row);
			}
		}
		return rows.toSorted((a, b) => a.number - b.number).map((row) => ({ path, row }));
	}

	/**
	 * Whether a group shows a file in a language with a pack, so it may list
	 * Declarations changed; not in the changes since.
	 */
	groupMayDeclare(group: GroupInfo): boolean {
		if (!this.showDeclarations || group.key.kind === 'ignored' || this.since !== undefined) {
			return false;
		}
		return this.parts
			.slice(group.first, group.first + group.count)
			.some((state) => mayDeclare(state.part.path));
	}

	/** The files of a group whose code could not be read, each once. */
	groupUnread(group: GroupInfo): readonly EscapedPath[] {
		return this.#groupHas(group, this.declarationsUnread);
	}

	/** The files of a group whose code was not read yet, each once. */
	groupPending(group: GroupInfo): readonly EscapedPath[] {
		return this.#groupHas(group, this.declarationsPending);
	}

	#groupHas(group: GroupInfo, among: readonly EscapedPath[]): readonly EscapedPath[] {
		if (!this.groupMayDeclare(group)) return [];
		const paths = this.parts.slice(group.first, group.first + group.count).map((s) => s.part.path);
		return among.filter((path) => paths.includes(path));
	}

	groupWithKey(key: GroupKeyView): GroupInfo | undefined {
		const id = groupKeyId(key);
		return this.groups.find((g) => g.id === id);
	}

	/**
	 * Where a file's part in a group is in reading order: the part of `step`
	 * (null for the part after the steps), or with `step` left out the file's
	 * first part in the group.
	 */
	partOf(group: GroupKeyView, path: EscapedPath, step?: OrderStep | null): PartIndex | undefined {
		if (step !== undefined) return this.#byKey.get(keyOf(group, path, step));
		const id = groupKeyId(group);
		return this.parts.find((p) => p.part.path === path && groupKeyId(p.part.group) === id)?.index;
	}

	groupTally(group: GroupInfo): TallyView {
		return sumTallies(
			this.parts.slice(group.first, group.first + group.count).map((p) => p.part.tally)
		);
	}

	/**
	 * Whether lines of the version shown are drawn among the lines: their file
	 * has a part, and, in the changes since a review, they are on the side that
	 * is now. The old side there is the earlier code, so nothing of this
	 * version on the lines it deletes is drawn; the dock lists it instead.
	 * Nor are the lines of a Markdown file drawn rendered (DESIGN 8.4).
	 */
	readonly drawsAt = (anchor: { readonly path: EscapedPath; readonly side: Side }): boolean => {
		if (this.since !== undefined && anchor.side === 'old') return false;
		return this.parts.some(
			(p) => p.part.path === anchor.path && !(this.markdownRendered && this.mayDrawMarkdown(p))
		);
	};

	/** Whether lines of a file are not drawn because it is drawn rendered as Markdown (DESIGN 8.4). */
	readonly renderedAt = (path: EscapedPath): boolean =>
		this.markdownRendered &&
		this.parts.some((p) => p.part.path === path && this.mayDrawMarkdown(p));

	/**
	 * Whether going to lines of the version shown can bring them into view:
	 * they are drawn, or are in a Markdown file drawn rendered, whose source
	 * going to them shows.
	 */
	readonly reachesAt = (anchor: { readonly path: EscapedPath; readonly side: Side }): boolean =>
		this.drawsAt(anchor) || this.renderedAt(anchor.path);

	/**
	 * Whether lines of the version shown are read in the file reader, not
	 * among the lines: the new side of a file this version's diff does not
	 * change, which is the same on both (DESIGN 8.7).
	 */
	readonly readsInReader = (anchor: { readonly path: EscapedPath; readonly side: Side }): boolean =>
		this.since === undefined &&
		anchor.side === 'new' &&
		!this.parts.some((p) => p.part.path === anchor.path);

	/** How many changes the parts under Ignored have: in the changes since, only those since. */
	get ignoredUnits(): number {
		return this.parts
			.filter((p) => p.part.group.kind === 'ignored')
			.reduce((sum, p) => sum + p.part.tally.units, 0);
	}

	/** Every part outside Ignored. */
	get overall(): TallyView {
		return sumTallies(
			this.parts.filter((p) => p.part.group.kind !== 'ignored').map((p) => p.part.tally)
		);
	}

	get waiting(): readonly boolean[] {
		return this.parts.map((p) => waits(p.part));
	}

	/** Whether the page shows a part, with the filter as it is. */
	shows(at: PartIndex): boolean {
		const part = this.parts[at];
		return part !== undefined && (!this.onlyWaiting || waits(part.part));
	}

	/** Whether a part is drawn yet (see `rendered`). */
	drawn(at: PartIndex): boolean {
		return at < this.rendered;
	}

	/** Draws every part up to `at`, so it can be moved to. */
	drawUpTo(at: PartIndex): void {
		if (at >= this.rendered) this.rendered = at + 1;
	}

	/** The next part that waits after the one the person is on, or the first. */
	nextUnread(): PartIndex | undefined {
		return nextWaiting(this.waiting, this.current);
	}

	/** What is left to read, the agent's unread overview and summaries among it. */
	get toRead(): ToRead {
		return {
			overviewUnread: this.overviewUnread,
			groups: this.groups.map((group) => {
				const place = sectionOf(group.key);
				return {
					first: group.first,
					count: group.count,
					section: place?.kind === 'section' ? place.section : undefined,
					unreadSummary:
						place?.kind === 'section' && this.summaryUnread(group) ? place.section : undefined,
					unreadDeclarations: this.panelUnread(group)
				};
			}),
			waiting: this.waiting
		};
	}

	/**
	 * The next unread thing after where the person is, the agent's overview and
	 * summaries among it (DESIGN 8.1), or undefined when nothing is left.
	 */
	nextUnreadPlace(from: ReadingPlace | undefined = this.here()): ReadingPlace | undefined {
		return nextUnreadPlace(this.toRead, from);
	}

	/** Whether the agent wrote an overview the person has not read. */
	get overviewUnread(): boolean {
		return (
			this.#overviewWriting !== undefined &&
			!this.#isRead({ kind: 'overview' }, this.#overviewWriting)
		);
	}

	/** Where the person is: the summary the page took them to, or the part they are on. */
	here(): ReadingPlace | undefined {
		return (
			this.atSummary ??
			(this.current === undefined ? undefined : { kind: 'part', at: this.current })
		);
	}

	/** The groups whose summary waits: their heads are drawn, so it can be read. */
	readonly summariesWaiting: ReadonlySet<string> = $derived.by(() => {
		const waits = summariesWaiting(this.toRead);
		return new SvelteSet(this.groups.filter((_, i) => waits[i] === true).map((g) => g.id));
	});

	/** How much of the agent's writing, and how many panels of Declarations changed, are left to read. */
	get summariesLeft(): HeadsLeft {
		return summariesLeft(this.toRead);
	}

	/** Optional once all changed lines have been reviewed, so absent from summariesLeft. */
	readonly firstUnreadPanel = $derived.by(() =>
		this.groups.findIndex((group) => this.panelUnread(group))
	);

	/** Reading a declaration or summary does not move the line counter. */
	get startedReading(): boolean {
		return (
			this.overall.reviewed > 0 ||
			this.here() !== undefined ||
			this.latestReview !== null ||
			(this.#overviewWriting !== undefined && !this.overviewUnread) ||
			this.groups.some(
				(group) =>
					(group.writing !== undefined && !this.summaryUnread(group)) ||
					this.groupDeclarations(group).some(({ row }) => this.#rowRead(row))
			)
		);
	}

	/** Every section with visible declarations has its own reading step. */
	declarationsStep(group: GroupInfo): boolean {
		return this.groupDeclarations(group).length > 0;
	}

	/** Whether a group's panel is a step the person has not read: a row it lists is not read as listed. */
	panelUnread(group: GroupInfo): boolean {
		return (
			this.declarationsStep(group) &&
			this.groupDeclarations(group).some(({ row }) => !this.#rowRead(row))
		);
	}

	#rowRead(row: DeclarationRowView): boolean {
		return this.#panelMarks.read.get(row.token) ?? row.read;
	}

	/** The panel's tick counts declarations independently of the lines in its files. */
	panelReview(group: GroupInfo) {
		if (!this.declarationsStep(group)) return undefined;
		const rows = this.groupDeclarations(group);
		const read = rows.every(({ row }) => this.#rowRead(row));
		return {
			open: this.#panelOpen.get(group.id) ?? !read,
			setOpen: (open: boolean) => this.#panelOpen.set(group.id, open),
			select: () => {
				const index = this.groups.indexOf(group);
				if (index >= 0) this.atSummary = { kind: 'declarations', group: index };
			},
			read,
			partial: !read && rows.some(({ row }) => this.#rowRead(row)),
			saving: rows.some(({ row }) => this.#panelMarks.saving.has(row.token)),
			problem: this.#panelMarks.problems.get(group.id)
		};
	}

	/** Whether a group's summary, or what to look for in it, is unread. */
	summaryUnread(group: GroupInfo): boolean {
		const place = sectionOf(group.key);
		return (
			place !== undefined && group.writing !== undefined && !this.#isRead(place, group.writing)
		);
	}

	/**
	 * The person moves on from the overview or a summary the page took them to:
	 * it is read, kept at once on the page and saved for the Delve. A save that
	 * fails leaves it read on this page only, so it is read again next time.
	 * Gives where the person was, to go on from.
	 */
	moveOnFromSummary(): ReadingPlace | undefined {
		const from = this.here();
		const at = this.atSummary;
		this.atSummary = undefined;
		if (at === undefined) return from;
		if (at.kind === 'declarations') {
			const group = this.groups[at.group];
			if (group !== undefined) void this.reviewPanel(group, true);
			return from;
		}
		const group = at.kind === 'summary' ? this.groups[at.group] : undefined;
		const place = group === undefined ? { kind: 'overview' as const } : sectionOf(group.key);
		const writing = group === undefined ? this.#overviewWriting : group.writing;
		if (place === undefined || writing === undefined || this.#isRead(place, writing)) return from;
		this.#read.add(readKey(place, writing));
		// As of a finished review nothing is saved: it is read on this page only.
		if (this.asOf === undefined) {
			void this.client.markSummaryRead(this.id, {
				version: this.version,
				place,
				writing
			});
		}
		return from;
	}

	/** A row action counts as reading, but keep the menu, comment or jump target available. */
	usePanel(group: GroupInfo): void {
		this.#panelOpen.set(group.id, true);
		void this.#savePanel(group, true);
	}

	/** As with a file, fold on review and reopen on undo, before the request finishes. */
	async reviewPanel(group: GroupInfo, read: boolean): Promise<void> {
		const before = this.#panelOpen.get(group.id);
		this.#panelOpen.delete(group.id);
		await this.#savePanel(group, read);
		// A refused tick restores a manual fold unless the reader has since used the chevron.
		if (
			before !== undefined &&
			this.#panelMarks.problems.has(group.id) &&
			!this.#panelOpen.has(group.id)
		) {
			this.#panelOpen.set(group.id, before);
		}
	}

	async #savePanel(group: GroupInfo, read: boolean): Promise<void> {
		const rows = this.groupDeclarations(group);
		const { saving, problems, read: marks } = this.#panelMarks;
		// Avoid crossing an earlier request, including a retry after a lost reply.
		if (rows.some(({ row }) => saving.has(row.token))) return;
		const tokens = rows
			.filter(({ row }) => this.#rowRead(row) !== read)
			.map(({ row }) => row.token);
		if (tokens.length === 0) return;
		if (
			!read &&
			this.atSummary?.kind === 'declarations' &&
			this.groups[this.atSummary.group] === group
		) {
			// Tabbing into a file after unticking must not immediately mark the list read again.
			this.atSummary = undefined;
		}
		problems.delete(group.id);
		for (const token of tokens) marks.set(token, read);
		// As of a finished review nothing is saved: it is read on this page only.
		if (this.asOf !== undefined) return;
		for (const token of tokens) saving.add(token);
		// A group can span more rows than the API accepts in one request.
		for (let start = 0; start < tokens.length; start += MOST_ROWS_READ) {
			const batch = tokens.slice(start, start + MOST_ROWS_READ);
			const saved = await this.client.markDeclarationsRead(this.id, { tokens: batch, read });
			if (!saved.ok) {
				// Keep acknowledged batches. The next tick only needs the remaining rows.
				for (const token of tokens.slice(start)) marks.set(token, !read);
				problems.set(group.id, describeApiError(saved.error));
				break;
			}
		}
		for (const token of tokens) saving.delete(token);
	}

	#isRead(place: SummaryPlace, writing: WritingToken): boolean {
		return this.#read.has(readKey(place, writing));
	}

	/** What a frame says was read, kept beside what this page has read since. */
	#takeRead(page: DiffPage): void {
		this.#overviewWriting = page.overviewWriting?.token;
		if (page.overviewWriting?.read === true) {
			this.#read.add(readKey({ kind: 'overview' }, page.overviewWriting.token));
		}
		for (const group of page.groups) {
			const place = sectionOf(group.key);
			if (place !== undefined && group.writing?.read === true) {
				this.#read.add(readKey(place, group.writing.token));
			}
		}
	}

	/** Which parts the page shows, with the filter as it is. */
	get shown(): readonly boolean[] {
		return shownParts(this.waiting, this.onlyWaiting);
	}

	/**
	 * The part shown after the one the person is on (or the first), stopping at
	 * the end; from a part the filter has just hidden, the one shown after where
	 * it was.
	 */
	nextShown(): PartIndex | undefined {
		return nextShown(this.shown, this.current);
	}

	/** The part shown before the one the person is on (or the last), stopping at the top. */
	previousShown(): PartIndex | undefined {
		return previousShown(this.shown, this.current);
	}

	/** Whether the diff changes a Markdown file, whether or not it can be drawn rendered (DESIGN 8.4). */
	hasMarkdown(): boolean {
		return this.parts.some((state) => isMarkdownPath(state.part.path));
	}

	/** Each Markdown file's sides as read for drawing it rendered, by its path in the diff. */
	readonly #markdown = new SvelteMap<EscapedPath, MarkdownRead>();

	/** A Markdown file's sides as read for drawing it rendered, if they have been asked for. */
	markdownOf(path: EscapedPath): MarkdownRead | undefined {
		return this.#markdown.get(path);
	}

	/** The reads of Markdown files' sides under way, by path, so a second asker waits on the first. */
	readonly #markdownReads = new SvelteMap<EscapedPath, Promise<void>>();

	/**
	 * Reads a Markdown file's sides for drawing it rendered, once for the version
	 * shown, or again after a read that failed; settles once they are read or
	 * failed again.
	 */
	readMarkdown(path: EscapedPath): Promise<void> {
		const under = this.#markdownReads.get(path);
		if (under !== undefined) return under;
		if (this.#markdown.get(path)?.kind === 'loaded') return Promise.resolve();
		this.#markdown.set(path, { kind: 'waiting' });
		const reading = this.client
			.readMarkdown(this.id, { version: this.version, path })
			.then((read) => {
				this.#markdown.set(
					path,
					read.ok
						? { kind: 'loaded', sides: read.value, problem: markdownProblem(read.value) }
						: { kind: 'failed', message: describeApiError(read.error) }
				);
			})
			.finally(() => this.#markdownReads.delete(path));
		this.#markdownReads.set(path, reading);
		return reading;
	}

	/** Why a Markdown file is drawn as its source although Rendered is chosen, once that is known. */
	markdownProblem(path: EscapedPath): string | undefined {
		const read = this.#markdown.get(path);
		return read?.kind === 'loaded' ? read.problem : undefined;
	}

	/**
	 * Whether a part is a changed Markdown file the page offers to draw
	 * rendered (DESIGN 8.4): text, in the whole diff and not the changes since
	 * a review, which compare other sides than the diff's, with lines to draw:
	 * once they have come, lines that are text, and before, some rows.
	 */
	#markdownFile(state: PartState): boolean {
		if (!isMarkdownPath(state.part.path) || state.part.content !== 'text') return false;
		if (this.since !== undefined) return false;
		const lines = state.lines;
		if (lines.kind !== 'loaded') return state.part.rows > 0;
		return lines.image === null && lines.sizes === null && lines.blocks.length > 0;
	}

	/** Whether a part offers Source and Rendered: a Markdown file whose lines have come. */
	offersMarkdown(state: PartState): boolean {
		return this.#markdownFile(state) && state.lines.kind === 'loaded';
	}

	/**
	 * Whether a part may be drawn rendered when Markdown is: offered, and not
	 * known to be drawn as its source instead, its sides too large or not text.
	 */
	mayDrawMarkdown(state: PartState): boolean {
		return this.#markdownFile(state) && this.markdownProblem(state.part.path) === undefined;
	}

	/** Whether a part is drawn rendered when Markdown is: it may be, and its lines have come. */
	drawsMarkdown(state: PartState): boolean {
		return this.mayDrawMarkdown(state) && state.lines.kind === 'loaded';
	}

	/** Whether any part is offered rendered, so that choosing Rendered changes what is drawn. */
	canDrawMarkdown(): boolean {
		return this.parts.some((state) => this.#markdownFile(state));
	}

	/**
	 * Whether any part may have an image changed in place to compare: one whose
	 * lines have come with a picture on both sides, or one named as an image
	 * whose lines have not come yet.
	 */
	hasImagesToCompare(): boolean {
		return this.parts.some((state) => {
			if (state.lines.kind === 'loaded') {
				const image = state.lines.image;
				return image?.old?.kind === 'image' && image.new?.kind === 'image';
			}
			const path = resolveEscapedPath(state.part.path);
			return path !== undefined && namedAsImage(path);
		});
	}

	/** Whether a part is drawn large, behind its control. */
	isLarge(part: PartState): boolean {
		return part.part.rows > LARGE_PART_ROWS && !part.showLarge;
	}

	/**
	 * Fetches a part's lines, once. When they are already on their way, waits
	 * for them; afterwards they are loaded, or failed with the reason.
	 */
	async load(at: PartIndex): Promise<void> {
		const state = this.parts[at];
		if (state === undefined || state.lines.kind === 'loaded') return;
		if (state.lines.kind === 'loading') {
			await this.#loading.get(state);
			return;
		}
		const fetching = this.#fetchLines(state);
		this.#loading.set(state, fetching);
		try {
			await fetching;
		} finally {
			this.#loading.delete(state);
		}
	}

	async #fetchLines(state: PartState): Promise<void> {
		if (state.part.content !== 'text' && state.part.content !== 'binary') {
			state.lines = {
				kind: 'loaded',
				blocks: [],
				sizes: null,
				image: null,
				tooLarge: null,
				language: null
			};
			return;
		}
		state.lines = { kind: 'loading' };
		const release = await this.#lineTurns.take();
		let read: Awaited<ReturnType<ApiClient['readPart']>>;
		const query = {
			version: this.version,
			assignments: this.assignments,
			view: this.view,
			group: state.part.group,
			path: state.part.path,
			step: state.part.step ?? undefined
		};
		try {
			// In the changes since, the part draws its file as it was against as it is now.
			read =
				this.since === undefined
					? await this.client.readPart(this.id, query)
					: mapResult(await this.client.readSincePart(this.id, query, this.since), (since) => {
							state.nothingToTick = since.nothingToTick;
							return {
								blocks: since.blocks,
								sizes: since.sizes,
								image: since.image,
								tooLarge: since.tooLarge,
								language: since.language
							};
						});
		} finally {
			release();
		}
		if (!read.ok) {
			this.noteReadRefusal(read.error);
			state.lines = { kind: 'failed', message: describeApiError(read.error) };
			return;
		}
		state.lines = {
			kind: 'loaded',
			sizes: read.value.sizes,
			image: read.value.image,
			tooLarge: read.value.tooLarge,
			language: read.value.language,
			blocks: read.value.blocks.map((block): BlockState => {
				switch (block.kind) {
					case 'hidden':
						return {
							...block,
							top: [],
							bottom: [],
							bookmark: [],
							busy: false,
							problem: '',
							gatheredOpen: false
						};
					case 'hunk':
						return { ...block, showWhiteSpace: false };
					case 'elsewhere':
						return { ...block, shown: false, gatheredOpen: false };
				}
			})
		};
	}

	noteReadRefusal(error: ApiError): void {
		if (error.kind === 'refused' && error.reason === 'AssignmentsChanged') {
			this.assignmentsChanged = true;
		}
	}

	/**
	 * Asks for the colours of the lines a part shows that it has not asked for
	 * yet, when code is coloured, and draws them when they come. Lines are plain
	 * until then, and stay plain if the colours cannot be had.
	 */
	async colour(at: PartIndex): Promise<void> {
		const state = this.parts[at];
		if (!this.colouring || state?.lines.kind !== 'loaded' || state.lines.sizes !== null) return;
		if (!couldBeColoured(state.part.path)) return;
		const shown = shownLineNumbers(state.lines.blocks);
		// In the changes since, the old side is the earlier code, coloured from the comparison's file.
		const { old, new: now } = this.#askedColours.ask(at, shown.old, shown.new);
		if (old.length === 0 && now.length === 0) return;
		state.colouring += 1;
		try {
			await this.#lineTurns.idle();
			const release = await this.#colourTurns.take();
			let read: Awaited<ReturnType<ApiClient['readColours']>>;
			try {
				read = await this.client.readColours(this.id, {
					version: this.version,
					path: state.part.path,
					old: spansOf(old.map(lineNumberOf)),
					new: spansOf(now.map(lineNumberOf)),
					...(this.since === undefined ? {} : { compare: this.since })
				});
			} finally {
				release();
			}
			if (!read.ok) return;
			putColours(state.colours.old, read.value.old);
			putColours(state.colours.new, read.value.new);
			for (const side of [read.value.new, read.value.old]) {
				if (side?.kind === 'plain' && side.reason !== 'language' && side.reason !== 'binary') {
					state.plain = side.reason;
				}
			}
		} finally {
			state.colouring -= 1;
		}
	}

	/**
	 * Opens hidden lines of a part's block: a step down, a step up, or all of
	 * them. A press while the block's lines are coming does nothing more.
	 */
	openLines(at: PartIndex, block: number, direction: Direction): Promise<void> {
		const state = this.parts[at];
		const hidden = state?.lines.kind === 'loaded' ? state.lines.blocks[block] : undefined;
		if (hidden?.kind === 'hidden' && hidden.busy) return Promise.resolve();
		return this.#whileOpening(at, () => this.#openLines(at, block, direction));
	}

	/**
	 * Waits for a part's lines and for any of its unchanged lines being opened,
	 * so what is drawn next, such as the line `c` goes to, is among them.
	 */
	async settled(at: PartIndex): Promise<void> {
		await this.load(at);
		const state = this.parts[at];
		const opening = state === undefined ? undefined : this.#opening.get(state);
		if (opening !== undefined) await opening;
	}

	/**
	 * Does `work` on a part once the work begun on it before has ended, one at
	 * a time, so none finds a block busy with another's and opens nothing;
	 * `settled` waits for all of it. The work's own promise is given back, so
	 * its caller waits for it and what was before it alone.
	 */
	#whileOpening(at: PartIndex, work: () => Promise<void>): Promise<void> {
		const state = this.parts[at];
		if (state === undefined) return Promise.resolve();
		const before = this.#opening.get(state);
		// What is chained never rejects (`allSettled`), so the work runs whatever came before it.
		const done = before === undefined ? work() : before.then(work);
		const all = Promise.allSettled([before, done]);
		this.#opening.set(state, all);
		void all.then(() => {
			if (this.#opening.get(state) === all) this.#opening.delete(state);
		});
		return done;
	}

	async #openLines(at: PartIndex, block: number, direction: Direction): Promise<void> {
		const state = this.parts[at];
		if (state?.lines.kind !== 'loaded') return;
		const hidden = state.lines.blocks[block];
		if (hidden?.kind !== 'hidden' || hidden.busy) return;
		const opened = openedOf(hidden);
		const range = linesToOpen(opened, direction);
		if (range === undefined) return;
		const lines = await this.#readContext(state, hidden, range);
		if (lines === undefined) return;
		if (direction === 'up') hidden.bottom = [...lines, ...hidden.bottom];
		else hidden.top = [...hidden.top, ...lines];
	}

	/**
	 * Opens a bounded window around a saved line in the middle of unchanged
	 * context, once what the part is opening already is done: lines being opened
	 * may hold the line, and a block being opened opens nothing more till then.
	 */
	async openBookmarkContext(at: PartIndex, block: number, target: BookmarkLine): Promise<void> {
		await this.load(at);
		return this.#whileOpening(at, () => this.#openBookmarkContext(at, block, target));
	}

	async #openBookmarkContext(at: PartIndex, block: number, target: BookmarkLine): Promise<void> {
		const state = this.parts[at];
		if (state?.lines.kind !== 'loaded') return;
		const hidden = state.lines.blocks[block];
		if (hidden?.kind !== 'hidden' || hidden.busy) return;
		const line = target.line - hidden[target.side].first + hidden.new.first;
		const firstHidden = hidden.new.first + hidden.top.length;
		const lastHidden = hidden.new.last - hidden.bottom.length;
		if (line < firstHidden || line > lastHidden) return;
		const first = Math.max(firstHidden, line - EXPANSION_STEP);
		const last = Math.min(lastHidden, line + EXPANSION_STEP);
		// A window opened around another line, such as the reader's place going back after a
		// reload, may hold this line near its edge: the window is opened again around this one.
		const opened = hidden.bookmark;
		if ((opened[0]?.new ?? Infinity) <= first && (opened.at(-1)?.new ?? 0) >= last) return;
		const lines = await this.#readContext(state, hidden, {
			first: lineNumberOf(first),
			last: lineNumberOf(last)
		});
		if (lines !== undefined) hidden.bookmark = lines;
	}

	async #readContext(
		state: PartState,
		hidden: Extract<BlockState, { kind: 'hidden' }>,
		range: LineSpan
	): Promise<OpenLine[] | undefined> {
		hidden.busy = true;
		hidden.problem = '';
		const read = await this.client.readLines(this.id, {
			version: this.version,
			side: 'new',
			path: state.part.path,
			first: range.first,
			last: range.last
		});
		hidden.busy = false;
		if (!read.ok) {
			hidden.problem = describeApiError(read.error);
			return undefined;
		}
		const offset = hidden.old.first - hidden.new.first;
		return read.value.lines.map((l): OpenLine => ({
			old: lineNumberOf(l.number + offset),
			new: l.number,
			text: l.text
		}));
	}

	/** Whether a hunk's white-space changes are hidden: the setting, unless the reader showed them in it. */
	hidesWhiteSpaceIn(block: Extract<BlockState, { kind: 'hunk' | 'elsewhere' }>): boolean {
		return this.hideWhiteSpace && !(block.kind === 'hunk' && block.showWhiteSpace);
	}

	/** A hunk's lines as drawn: with the white-space changes as unchanged lines, when they are hidden. */
	drawnLines(
		block: Extract<BlockState, { kind: 'hunk' | 'elsewhere' }>
	): readonly Quieted<ShownLineView>[] {
		const quiet = this.hidesWhiteSpaceIn(block);
		const kept = DRAWN.get(block.lines);
		const found = quiet ? kept?.quiet : kept?.plain;
		if (found !== undefined) return found;
		const made = quiet
			? quietWhiteSpace(block.lines, forWhiteSpace)
			: block.lines.map((line): Quieted<ShownLineView> => ({ kind: 'line', line }));
		DRAWN.set(block.lines, { ...kept, [quiet ? 'quiet' : 'plain']: made });
		return made;
	}

	/**
	 * How many of a part's own changes are drawn as unchanged lines because
	 * they only change white space: the page says so, and that a tick covers them.
	 */
	hiddenWhiteSpace(at: PartIndex): number {
		const state = this.parts[at];
		if (!this.hideWhiteSpace || state?.lines.kind !== 'loaded') return 0;
		let hidden = 0;
		for (const block of state.lines.blocks) {
			if (block.kind !== 'hunk') continue;
			hidden += hiddenIn(this.drawnLines(block));
		}
		return hidden;
	}

	/** Shows a part's white-space changes as changes again, in every hunk. */
	showWhiteSpace(at: PartIndex): void {
		const state = this.parts[at];
		if (state?.lines.kind !== 'loaded') return;
		for (const block of state.lines.blocks) if (block.kind === 'hunk') block.showWhiteSpace = true;
	}

	/** Whether every unchanged line of a part is open: the whole file is shown. */
	wholeShown(at: PartIndex): boolean {
		const state = this.parts[at];
		if (state?.lines.kind !== 'loaded') return false;
		return state.lines.blocks.every((b) => b.kind !== 'hidden' || hiddenCount(b) === 0);
	}

	/** Whether a part has hidden lines at all. */
	hasHidden(at: PartIndex): boolean {
		const state = this.parts[at];
		if (state?.lines.kind !== 'loaded') return false;
		return state.lines.blocks.some((b) => b.kind === 'hidden');
	}

	/** Shows the whole file of a part, every hidden line opened; or, when it is shown, only its changes again. */
	async wholeFile(at: PartIndex): Promise<void> {
		const state = this.parts[at];
		if (state === undefined) return;
		state.open = true;
		await this.load(at);
		if (state.lines.kind !== 'loaded') return;
		if (this.wholeShown(at)) {
			for (const block of state.lines.blocks) {
				if (block.kind === 'hidden') {
					block.top = [];
					block.bottom = [];
					block.bookmark = [];
				}
			}
			return;
		}
		// Every block at once, as one piece of the part's opening, so their lines are asked for
		// together, and a block busy with an opening before is opened once that has ended.
		const blocks = state.lines.blocks;
		await this.#whileOpening(at, async () => {
			await Promise.all(
				blocks.map((block, i) =>
					block.kind === 'hidden' ? this.#openLines(at, i, 'all') : Promise.resolve()
				)
			);
		});
	}

	/** Marks a part, a file or a group reviewed, or not, on the version the page shows. */
	async tick(
		target: TickTarget,
		reviewed: boolean,
		beforeClose?: (part: PartState) => void,
		beforeApply?: () => void
	): Promise<TickOutcome> {
		const busy = this.#partsOf(target);
		if (busy.some((part) => part.busy)) return { kind: 'refused', outOfDate: false };
		if (target.kind === 'file') this.savingFiles.add(target.path);
		if (target.kind === 'group') this.savingGroups.add(target.group.id);
		// Fold locally, but leave the counts and the unread filter authoritative.
		// A late acknowledgement must not fold a part the reader reopened.
		const closed: PartState[] = [];
		for (const part of busy) {
			if (reviewed && part.open && waits(part.part)) {
				beforeClose?.(part);
				part.open = false;
				closed.push(part);
			}
			part.busy = true;
			part.problem = '';
			part.behind = false;
		}
		this.refused = undefined;
		const before = target.kind === 'group' ? undefined : this.groupOfPartIn(target);
		const sentAt = pageNow();
		const sent = await this.client.markReviewed(this.id, {
			version: this.version,
			view: this.view,
			...(this.since === undefined ? {} : { compare: sinceStartText(this.since) }),
			reviewed,
			target:
				target.kind === 'part'
					? {
							kind: 'slice',
							sorting: this.#sorting,
							group: this.parts[target.at]?.part.group ?? { kind: 'uncategorised' },
							path: this.parts[target.at]?.part.path ?? '',
							step: this.parts[target.at]?.part.step ?? null
						}
					: target.kind === 'file'
						? { kind: 'file', path: target.path }
						: { kind: 'group', group: target.group.key, sorting: this.#sorting }
		});
		if (target.kind === 'file') this.savingFiles.delete(target.path);
		if (target.kind === 'group') this.savingGroups.delete(target.group.id);
		for (const part of busy) part.busy = false;
		this.#ticks += 1;
		if (!sent.ok) {
			for (const part of closed) part.open = true;
			return this.#refused(sent.error, busy, target);
		}
		if (sent.value.sorting !== this.#sorting) {
			return { kind: 'marked', groupFinished: undefined, allDone: false, refresh: true };
		}
		beforeApply?.();
		this.summary = sent.value.summary;
		this.summarySentAt = sentAt;
		for (const part of sent.value.parts) {
			const at = this.#byKey.get(keyOf(part.group, part.path, part.step));
			const state = at === undefined ? undefined : this.parts[at];
			if (state === undefined) continue;
			const wasDone = done(state.part.tally);
			state.part = part;
			// Unticking opens the part. Only parts near the screen fetch lines.
			if (wasDone && !done(part.tally) && part.group.kind !== 'ignored') state.open = true;
		}
		this.#putFiles(sent.value.files);
		// What is stored differs from what the page holds: another page on the same
		// diff ticked or unticked something. Its ticks and progress are fetched again.
		const refresh = !this.#agrees(sent.value.groups);
		const overall = this.overall;
		const allDone = overall.units > 0 && overall.reviewed === overall.units;
		const finished =
			reviewed && before !== undefined && done(this.groupTally(before)) ? before : undefined;
		this.announcement = this.#describeTick(target, reviewed, finished, allDone);
		return {
			kind: 'marked',
			groupFinished: target.kind === 'group' && reviewed ? target.group : finished,
			allDone,
			refresh
		};
	}

	/**
	 * Checks the version the page shows, in its view or, to put tests apart or
	 * back, another. A tick made while the request was
	 * in flight takes precedence over its answer.
	 */
	async readRefresh(
		force: boolean,
		view: ViewName,
		/** Where the changes since start, or undefined for the whole diff: never defaulted, since undefined is a view. */
		since: SinceStart | undefined
	): Promise<FrameRead | undefined> {
		if (this.parts.some((p) => p.busy)) return;
		const ticks = this.#ticks;
		const sentAt = pageNow();
		const comparing = !sameSinceStart(since, this.since);
		const loaded =
			force || view !== this.view || comparing
				? await this.client.loadDiff(this.id, view, this.version, this.asOf, since)
				: await this.client.refreshDiff(
						this.id,
						this.view,
						this.version,
						this.#frame,
						this.asOf,
						this.since
					);
		if (!loaded.ok && comparing && since !== undefined && loaded.error.kind === 'refused') {
			// The changes since cannot be made: the page says why and stays on the whole diff.
			this.sinceRefused = {
				message: describeApiError(loaded.error),
				reason: loaded.error.reason
			};
			return;
		}
		if (!loaded.ok && view !== this.view) {
			this.announcement = `The way tests are shown could not be changed yet, and is tried again. ${describeApiError(loaded.error)}`;
		}
		if (!loaded.ok || ticks !== this.#ticks || this.parts.some((p) => p.busy)) return;
		return loaded.value === null ? undefined : { frame: loaded.value, sentAt };
	}

	sameLayout(frame: DiffPage): boolean {
		return (
			this.view === frame.view &&
			sameSinceStart(this.since, startOf(frame.comparison)) &&
			this.assignments === frame.assignments &&
			this.groups.length === frame.groups.length &&
			frame.groups.every((group, index) => groupKeyId(group.key) === this.groups[index]?.id)
		);
	}

	/** Replaces only metadata and marks, keeping the mounted parts and loaded lines. */
	applyFrame(read: FrameRead): void {
		const frame = read.frame;
		this.#frame = frame.frame;
		this.#sorting = frame.sorting;
		this.overview = frame.overview;
		this.#takeRead(frame);
		this.notes = frame.notes;
		this.notesPromoted = frame.notesPromoted;
		this.earlierNotes = frame.earlierNotes;
		this.requests = frame.requests;
		this.agentConnected = frame.agentConnected;
		this.latestReview = frame.latestReview;
		this.sinceChoices = frame.sinceChoices;
		this.threads = frame.threads;
		this.summary = frame.summary;
		this.summarySentAt = read.sentAt;
		for (const group of frame.groups) {
			for (const part of group.parts) {
				const at = this.#byKey.get(keyOf(part.group, part.path, part.step));
				const state = at === undefined ? undefined : this.parts[at];
				if (state !== undefined && !sameTally(state.part.tally, part.tally)) state.part = part;
			}
		}
		this.groups = this.groups.map((info, index) => {
			const group = frame.groups[index];
			if (group === undefined) return info;
			const name = groupName(group.key, group.title);
			return name === info.name && group.writing?.token === info.writing
				? info
				: {
						...info,
						name,
						title: group.title,
						summary: group.summary,
						lookFor: group.lookFor,
						writing: group.writing?.token
					};
		});
		this.#putFiles(frame.files);
	}

	/**
	 * Dismisses an agent note, promotes one into the draft, or brings back
	 * those dismissed, on the version shown. The notes are those the daemon
	 * gives back; why it was refused, or undefined.
	 */
	async changeNotes(action: NoteActionKind): Promise<ChangeRefused | undefined> {
		const changed = await this.client.changeNotes(this.id, { ...action, version: this.version });
		if (!changed.ok) return refusalOf(changed.error);
		this.notes = changed.value.notes;
		this.notesPromoted = changed.value.promoted;
		this.announcement =
			action.action === 'dismiss'
				? 'Agent note dismissed. “Bring back dismissed notes”, above the diff, shows it again.'
				: action.action === 'promote'
					? 'Agent note promoted: it is a comment of yours now, which you can edit.'
					: 'Dismissed agent notes are back.';
		return undefined;
	}

	/**
	 * Asks the agent, cancels a question or promotes one into the draft, on
	 * the version shown. The questions are those the daemon gives back; why it was
	 * refused, or undefined.
	 */
	async changeRequests(action: RequestActionKind): Promise<ChangeRefused | undefined> {
		const changed = await this.client.changeRequests(this.id, { ...action, version: this.version });
		if (!changed.ok) return refusalOf(changed.error);
		this.requests = changed.value.requests;
		this.lastAsked = changed.value.asked ?? undefined;
		this.announcement =
			action.action === 'ask'
				? this.agentConnected
					? 'Asked. The agent’s answer appears with your question.'
					: 'Asked. No agent is connected: copy it as a prompt for your agent.'
				: action.action === 'cancel'
					? 'Question cancelled.'
					: 'Question and answer promoted: they are a comment of yours now, which you can edit.';
		return undefined;
	}

	/** The question asked last from this page, to put the keyboard on once it is drawn. */
	lastAsked = $state<DiffPage['requests'][number]['id']>();

	/** Puts files the daemon sent in place of the page's own. */
	#putFiles(files: readonly FileView[]): void {
		for (const file of files) {
			const at = this.#fileAt.get(file.path);
			if (at !== undefined) this.files[at] = file;
		}
	}

	/** Whether every group's figures, as stored, are those the page holds. */
	#agrees(groups: Marked['groups']): boolean {
		return groups.every((stored) => {
			const group = this.groupWithKey(stored.key);
			if (group === undefined) return stored.units === 0;
			const held = this.groupTally(group);
			return held.units === stored.units && held.reviewed === stored.reviewed;
		});
	}

	groupOfPartIn(target: TickTarget): GroupInfo | undefined {
		return target.kind === 'part' ? this.groupOfPart(target.at) : undefined;
	}

	#partsOf(target: TickTarget): PartState[] {
		switch (target.kind) {
			case 'part': {
				const part = this.parts[target.at];
				return part === undefined ? [] : [part];
			}
			case 'file':
				return this.parts.filter((p) => p.part.path === target.path);
			case 'group':
				return this.parts.slice(target.group.first, target.group.first + target.group.count);
		}
	}

	#refused(error: ApiError, parts: readonly PartState[], target: TickTarget): TickOutcome {
		const message = `Nothing was marked. ${describeApiError(error)}`;
		if (error.kind === 'refused' && error.reason === 'SortingChanged') {
			return { kind: 'sorting-changed', message };
		}
		const first = parts[0];
		const outOfDate = error.kind === 'refused' && error.reason === 'VersionOutOfDate';
		// Said where the tick was made, as an alert, in either view.
		switch (target.kind) {
			case 'part':
				if (first !== undefined) {
					first.problem = message;
					first.behind = outOfDate;
				}
				break;
			case 'file':
				this.refused = { kind: 'file', key: target.path, message, behind: outOfDate };
				break;
			case 'group':
				this.refused = { kind: 'group', key: target.group.id, message, behind: outOfDate };
				break;
		}
		return { kind: 'refused', outOfDate };
	}

	#describeTick(
		target: TickTarget,
		reviewed: boolean,
		finished: GroupInfo | undefined,
		allDone: boolean
	): string {
		const what =
			target.kind === 'part'
				? shownOf(this.parts[target.at]?.part.path)
				: target.kind === 'file'
					? shownPath(target.path)
					: target.group.name;
		const overall = this.overall;
		// In the changes since, the words say what they count: only what changed since.
		const since = this.since === undefined ? undefined : describeSinceStart(this.since);
		const progress =
			since === undefined
				? `${formatCount(overall.reviewed)} of ${describeChanges(overall.units)} reviewed.`
				: `${describeProgress(overall.reviewed, overall.units, since).full}.`;
		const hidden = target.kind === 'part' ? this.hiddenWhiteSpace(target.at) : 0;
		const including =
			hidden > 0
				? ` That includes ${countOf(hidden, 'change', 'changes')} to white space that ${hidden === 1 ? 'is' : 'are'} not shown.`
				: '';
		const said = `${what} ${reviewed ? 'marked as reviewed' : 'no longer marked as reviewed'}.${including} ${progress}`;
		if (allDone && this.firstUnreadPanel >= 0) return `${said} Unread declarations remain.`;
		if (allDone) return since === undefined ? `${said} Everything is reviewed.` : said;
		if (finished !== undefined) return `${said} ${finished.name} is all reviewed.`;
		return said;
	}
}

function openedOf(block: Extract<BlockState, { kind: 'hidden' }>): Opened {
	return { span: block.new, top: block.top.length, bottom: block.bottom.length };
}

/** How many lines of a hidden block are still hidden. */
export function hiddenCount(block: Extract<BlockState, { kind: 'hidden' }>): number {
	return stillHidden(openedOf(block)) - bookmarkContext(block).length;
}

/** The lines the next step in a direction would open, for its label. */
export function nextStep(
	block: Extract<BlockState, { kind: 'hidden' }>,
	direction: Direction
): { readonly first: LineNumber; readonly last: LineNumber } | undefined {
	return linesToOpen(openedOf(block), direction);
}
