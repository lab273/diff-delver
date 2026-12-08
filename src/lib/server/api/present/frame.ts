/** A diff's frame as the API gives it: its groups, parts and files, and a tick's answer. */
import {
	type PartSummary,
	type FrameFile,
	type PartMarks,
	frameOf,
	sectionStoodFor,
	fileParts,
	fileTally,
	fileLineCounts
} from '#lib/core/viewer/parts.ts';
import type { PartView, FileView, DiffPage, Marked, CrossReferenceView } from '#lib/api/schemas.ts';
import { crossReferencesOf } from '#lib/core/viewer/cross-references.ts';
import { placeId } from '#lib/core/diff/slices.ts';
import { escapedRepoPath } from '#lib/core/path-bytes.ts';
import { groupKeyId } from '#lib/core/group-key-id.tiny.ts';
import type { LoadedReport, SinceViewContent, MarkedReport } from '../../reports/index.ts';
import type { Timestamp } from '#lib/core/timestamp.tiny.ts';
import type { ViewKind } from '#lib/core/diff/slices.ts';
import type { SinceStart } from '#lib/core/since/since-files.ts';
import { StepLookup } from '#lib/core/reports/reading-order.ts';
import { describeEarlierNotes } from '#lib/core/review/agent-note.ts';
import { formatSourceSpec } from '#lib/core/sources/source-spec.ts';
import { sourceSpecOf } from '#lib/core/reports/report.ts';
import type { SectionId } from '#lib/core/section-id.tiny.ts';
import { type SectionTitle, parseSectionTitle } from '#lib/core/section-title.tiny.ts';
import type { RepoPath } from '#lib/core/repo-path.tiny.ts';
import type { Progress } from '#lib/core/review/progress.ts';
import type { UnitSet } from '#lib/core/diff/unit-set.ts';
import { describeFileChange } from '#lib/core/diff/file-unit.ts';
import { sinceStartText } from '#lib/core/since/since-view.ts';
import { summaryView, updateView } from './delves.ts';
import { notesView, promotedNotes, requestsView, threadsView } from './notes-and-threads.ts';
import { sinceFileView } from './since.ts';

/** How a part's file holds its content. */
function contentOf(part: PartSummary): PartView['content'] {
	return part.file.file.content.kind;
}

export function partView(part: PartSummary): PartView {
	return {
		group: part.group,
		path: escapedRepoPath(part.file.file.path),
		step: part.step ?? null,
		steps: part.steps,
		note: part.note ?? null,
		change: part.change,
		added: part.added,
		removed: part.removed,
		fileUnit: part.fileUnit ?? null,
		modeChange: part.modeChange ?? null,
		ignored: [...part.ignored],
		tests: part.tests ?? null,
		tally: part.tally,
		rows: part.rows,
		position: part.position,
		of: part.of,
		others: [...part.others],
		content: contentOf(part)
	};
}

export function fileView(file: FrameFile): FileView {
	return {
		path: escapedRepoPath(file.file.file.path),
		change: file.change,
		added: file.added,
		removed: file.removed,
		tally: file.tally,
		ignored: file.ignored,
		// A file over several steps of a section is in that section once.
		parts: [...new Map(file.parts.map((p) => [groupKeyId(p.group), p.group])).values()]
	};
}

/** The sets a loaded report's parts are counted against. */
export function marksOf(loaded: Pick<LoadedReport, 'reviewed' | 'fresh' | 'unmarked'>): PartMarks {
	return { reviewed: loaded.reviewed, fresh: loaded.fresh, unmarked: loaded.unmarked };
}

/**
 * A diff's page as the API gives it. The threads of earlier reviews are the
 * reviewer's, so only a browser that may read reviews (`reviews`) gets them.
 */
export function pageView(
	loaded: LoadedReport,
	now: Timestamp,
	view: ViewKind,
	reviews = true,
	/** The changes since a review, which the frame then holds alone (DESIGN 6.5). */
	since?: { readonly start: SinceStart; readonly content: SinceViewContent }
): DiffPage {
	const update = loaded.update;
	const sections = new Map(loaded.sections.map((section) => [section.id, section]));
	const steps = new StepLookup(loaded.readingOrders);
	const frame = frameOf(
		loaded.diff,
		loaded.state,
		marksOf(loaded),
		view,
		loaded.sections.map((s) => s.id),
		steps,
		since?.content.units
	);
	const listed = new Set(frame.groups.map((g) => groupKeyId(g.key)));
	// Where each part is read, to say which cross-references this page can go to.
	const drawn = new Set(
		frame.groups.flatMap((g) =>
			g.parts.map((p) => `${placeId({ group: p.group, step: p.step })}\u0000${p.file.file.path}`)
		)
	);
	const referencesOf = (section: SectionId): CrossReferenceView[] => {
		const set = loaded.references.get(section);
		if (set === undefined) return [];
		return crossReferencesOf(loaded.diff, loaded.state, view, steps, set).map((r) => {
			const place = {
				path: escapedRepoPath(r.path),
				home: { group: r.home.group, step: r.home.step ?? null },
				// The changes since a review draw no lines this version deletes.
				shown:
					drawn.has(`${placeId(r.home)}\u0000${r.path}`) &&
					!(since !== undefined && r.lines?.side === 'old')
			};
			return r.lines === undefined
				? { ...place, lines: null, itself: r.itself }
				: { ...place, lines: r.lines, itself: null };
		});
	};
	return {
		now,
		asOf:
			loaded.asOf === undefined
				? null
				: { review: loaded.asOf.number, submittedAt: loaded.asOf.submittedAt },
		latestReview: reviews ? (loaded.latestReview ?? null) : null,
		sinceChoices: reviews
			? [...loaded.sinceChoices]
			: loaded.sinceChoices.filter((c) => c.kind === 'version'),
		summary: summaryView(loaded.summary),
		overview: loaded.overview ?? null,
		overviewWriting: loaded.read.overview ?? null,
		notes: notesView(loaded.notes),
		notesPromoted: promotedNotes(loaded.notes),
		earlierNotes:
			loaded.earlierNotes === undefined ? null : describeEarlierNotes(loaded.earlierNotes),
		requests: requestsView(loaded.requests, {
			id: loaded.report.id,
			title: loaded.summary.title,
			repository: loaded.summary.repository,
			version: loaded.summary.revision
		}),
		agentConnected: loaded.agentListening,
		threads: reviews ? threadsView(loaded.threads) : null,
		comparison:
			since === undefined
				? null
				: {
						from: since.content.since.from,
						review: since.content.since.review ?? null,
						movement: since.content.since.movement,
						base: since.content.since.base ?? null,
						movementWords: since.content.since.movementWords,
						files: since.content.files.map(sinceFileView)
					},
		frame: `${framePrefix(view, reviews, since?.start)}${loaded.frame}`,
		sorting: loaded.sorting,
		assignments: loaded.assignments,
		source: formatSourceSpec(sourceSpecOf(loaded.report.source)),
		leftOut: [...loaded.leftOut],
		view,
		groups: frame.groups.map(({ key, parts }) => {
			const sectionId = key.kind === 'section' || key.kind === 'tests' ? key.section : undefined;
			const section = sectionId === undefined ? undefined : sections.get(sectionId);
			// The agent's writing is shown once: with the section's code, or with its tests when it has none.
			const writes = sectionStoodFor(key, listed);
			const written = writes === undefined ? undefined : section;
			const read = writes === undefined ? undefined : loaded.read.sections.get(writes);
			return {
				key,
				title: sectionId === undefined ? null : (section?.title ?? sectionTitleOf(sectionId)),
				summary: written?.summary ?? null,
				lookFor: written?.lookFor ?? null,
				writing: read ?? null,
				references: writes === undefined ? [] : referencesOf(writes),
				parts: parts.map(partView)
			};
		}),
		files: frame.files.map(fileView),
		hasTests: frame.hasTests,
		sorted: loaded.sections.length > 0,
		update:
			update === undefined
				? null
				: { ...updateView(update.revision, update.summary), at: update.at }
	};
}

/** A section the state uses but the list lacks is shown by its id, never dropped. */
function sectionTitleOf(section: SectionId): SectionTitle {
	const title = parseSectionTitle(section);
	if (!title.ok) throw new Error(`A section id is not a title: ${section}`);
	return title.value;
}

/** What marking changed, for the page: its summary, and the touched files' parts and files. */
export function markedView(
	loaded: MarkedReport,
	view: ViewKind,
	paths: Iterable<RepoPath>,
	progress: Progress,
	/** The changes since a review, when the page shows them: what its parts and groups count. */
	within?: UnitSet
): Marked {
	const sections = loaded.sections.map((s) => s.id);
	const steps = new StepLookup(loaded.readingOrders);
	const parts: PartView[] = [];
	const files: FileView[] = [];
	for (const path of paths) {
		const file = loaded.diff.byPath.get(path);
		if (file === undefined) continue;
		const own = fileParts(file, loaded.state, marksOf(loaded), view, sections, steps, within);
		parts.push(...own.map(partView));
		const { tally, ignored } = fileTally(own);
		files.push(
			fileView({
				file,
				change: describeFileChange(file.file),
				// In the changes since, the counts since, as the frame gives them.
				...fileLineCounts(file, own, within),
				tally,
				ignored,
				parts: own
			})
		);
	}
	return {
		summary: summaryView(loaded.summary),
		sorting: loaded.sorting,
		parts,
		files,
		groups:
			within === undefined
				? [...progress.groups.values()].map((g) => ({
						key: g.key,
						units: g.tally.units,
						reviewed: g.tally.reviewedUnits
					}))
				: frameOf(
						loaded.diff,
						loaded.state,
						marksOf(loaded),
						view,
						sections,
						steps,
						within
					).groups.map((g) => ({ key: g.key, units: g.tally.units, reviewed: g.tally.reviewed }))
	};
}

/**
 * What a frame's stamp starts with: the view, and whether the browser may
 * read reviews, so a page that is let write its drafts gets the threads it
 * could not read before.
 */
export function framePrefix(view: ViewKind, reviews: boolean, since?: SinceStart): string {
	const compared = since === undefined ? '' : `since-${sinceStartText(since)}:`;
	return `${compared}${view}:${reviews ? 'review' : 'view'}:`;
}
