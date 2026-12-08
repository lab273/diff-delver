/**
 * Searching a Delve, for the report service (DESIGN 8.3): a revision's diff,
 * part by part, with each revision's index kept while its sorting stays the
 * same, or the changes since as their view draws them; its files by name,
 * for Open file; and the whole repository as the revision has it, with
 * `git grep` in the store.
 */
import { escapedRepoPath } from '#lib/core/path-bytes.ts';
import {
	byFile,
	MOST_MATCHING_LINES,
	pathspecBatches,
	MOST_OUTPUT_BYTES,
	SEARCH_TIME_LIMIT_SECONDS,
	shownMatchLine,
	type GrepLine
} from '#lib/core/search/repository-search.ts';
import { FILE_MATCHES, fileMatchScore } from '#lib/core/viewer/file-reader.ts';
import type { FileMatch } from '#lib/api/schemas.ts';
import type { GroupKey, ViewKind } from '#lib/core/diff/slices.ts';
import type { Side } from '#lib/core/side.tiny.ts';
import { partBlocks, type PartBlock } from '#lib/core/viewer/part-lines.ts';
import { frameOf, NO_PART_MARKS } from '#lib/core/viewer/parts.ts';
import {
	DiffSearchIndex,
	searchedLines,
	type DiffSearchOptions
} from '#lib/core/search/diff-search.ts';
import type { SearchText } from '#lib/core/search/search-text.tiny.ts';
import { shownRepoPath } from '#lib/core/shown-path.tiny.ts';
import type { RepoPath } from '#lib/core/repo-path.tiny.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import type { OrderStep } from '#lib/core/order-step.tiny.ts';
import { effectiveOrders, StepLookup } from '#lib/core/reports/reading-order.ts';
import { err, ok, type Result } from '#lib/core/result.ts';
import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { assignmentStateFromRows } from '#lib/core/storage/stored-units.ts';
import { assignmentRowsFor } from '../db/tables/assignments.ts';
import { sectionsOf } from '../db/tables/sections.ts';
import { writesElsewhere } from '../db/data-version.ts';
import { grepSnapshot, listSnapshotPaths } from '../store/index.ts';
import { readingOrdersOf } from './reading-orders.ts';
import { asOf, current } from './current-revision.ts';
import type { ServiceContext } from './service-context.ts';
import type { Comparison } from './changes-since.ts';
import type { SinceStart } from '#lib/core/since/since-files.ts';
import { sincePartBlocks, sinceStartText } from '#lib/core/since/since-view.ts';
import type { ReportError } from './report-error.ts';
import type { RepositoryMatches, PartMatches } from './service-types.ts';

/** Every part of a revision as a search reads it, in reading order, with its group and path. */
interface SearchIndex {
	readonly parts: readonly {
		readonly group: GroupKey;
		readonly path: RepoPath;
		readonly step: OrderStep | undefined;
	}[];
	readonly index: DiffSearchIndex;
}

/** How many diffs' search indexes to keep in memory, most recently searched last. */
const CACHED_SEARCH_INDEXES = 4;

export class Searches {
	readonly #context: ServiceContext;
	/** The comparison of the changes since, which `Comparisons` keeps. */
	readonly #compare: (
		id: ReportId,
		version: RevisionNumber,
		start: SinceStart
	) => Promise<Result<Comparison, ReportError>>;
	/**
	 * Search indexes of the diffs searched last, by revision, view and how the
	 * revision's lines are sorted, so sorting them again makes a new one.
	 */
	readonly #searchIndexes = new Map<string, SearchIndex>();
	/** The paths of the head tree searched by name last. */
	#headPaths: { key: string; rows: ReturnType<typeof listSnapshotPaths> } | undefined;

	constructor(
		context: ServiceContext,
		compare: (
			id: ReportId,
			version: RevisionNumber,
			start: SinceStart
		) => Promise<Result<Comparison, ReportError>>
	) {
		this.#context = context;
		this.#compare = compare;
	}

	/**
	 * Searches the revision numbered `version` for `query` (DESIGN 8.3): each
	 * part of `view`, in reading order, with how many matches it has in its path
	 * and its hunks' lines (`core/search/diff-search.ts`); parts with none are
	 * left out. The answer is one entry per part, never one per match, so it is
	 * bounded by the size of the diff's frame; where each match is, the page
	 * finds in the part's lines when it has them. What a revision's parts read
	 * is worked out once and kept while its sorting stays the same.
	 *
	 * With `compare`, it searches the changes since (DESIGN 6.5) as the view
	 * shows them: only the parts the view shows, each read as
	 * `readSincePart` draws its lines (`sincePartBlocks`), from the comparison
	 * the view keeps. The files it shows apart are not searched.
	 */
	async searchDiff(
		id: ReportId,
		version: RevisionNumber,
		view: ViewKind,
		query: SearchText,
		options: DiffSearchOptions,
		assignments?: string,
		compare?: SinceStart
	): Promise<Result<readonly PartMatches[], ReportError>> {
		const shown = this.#context.db.read((q) => asOf(q, id, version));
		if (!shown.ok) return shown;
		const content = await this.#context.contentOf(shown.value.report, shown.value.revision);
		if (!content.ok) return content;
		const { diff, revision } = content.value;
		/**
		 * The index kept for this search, or, when there is none, `undefined`
		 * until `compared` is given, or made from it. The changes since are only
		 * of the current version, so another is refused as `Comparisons.compare` refuses it
		 * before any index is looked up, and a kept index is given without the
		 * comparison, which another Delve's may have pushed out.
		 */
		const indexOf = (
			compared: Comparison | undefined
		): Result<SearchIndex | undefined, ReportError> =>
			this.#context.db.read((q): Result<SearchIndex | undefined, ReportError> => {
				if (compare !== undefined) {
					const now = current(q, id);
					if (!now.ok) return now;
					const latest = now.value.revision.number;
					if (version !== latest) {
						return err({
							kind: version > latest ? 'VersionNotFound' : 'VersionOutOfDate',
							report: id,
							seen: version,
							current: latest
						});
					}
				}
				const elsewhere = writesElsewhere(q);
				if (
					assignments !== undefined &&
					assignments !== this.#context.assignmentsOf(revision.id, elsewhere)
				) {
					return err({ kind: 'AssignmentsChanged' });
				}
				// The stamp, the cached index and its inputs belong to the same snapshot.
				const since = compare === undefined ? '' : `\u0000${sinceStartText(compare)}`;
				const key = `${this.#context.sortingOf(revision.id, elsewhere)}\u0000${view}${since}`;
				const cached = this.#searchIndexes.get(key);
				if (cached !== undefined) {
					this.#keepSearchIndex(key, cached);
					return ok(cached);
				}
				if (compare !== undefined && compared === undefined) return ok(undefined);
				const sections = sectionsOf(q, revision.id);
				if (!sections.ok) return sections;
				const rows = assignmentRowsFor(q, revision.id);
				if (!rows.ok) return rows;
				const state = assignmentStateFromRows(diff, rows.value);
				if (!state.ok) return state;
				const orders = readingOrdersOf(q, revision.id, diff);
				if (!orders.ok) return orders;
				const steps = new StepLookup(effectiveOrders(diff, state.value, orders.value));
				const sectionIds = sections.value.map((s) => s.id);
				const frame = frameOf(
					diff,
					state.value,
					NO_PART_MARKS,
					view,
					sectionIds,
					steps,
					compared?.units
				);
				const parts = frame.groups.flatMap((g) => g.parts);
				const blocksOf = (part: (typeof parts)[number]): readonly PartBlock[] => {
					const place = { group: part.group, step: part.step };
					if (compared === undefined) {
						return partBlocks(
							part.file,
							place,
							state.value,
							view,
							NO_PART_MARKS.fresh,
							undefined,
							steps
						);
					}
					const path = part.file.file.path;
					const file = compared.files.find((f) => f.inDiff === path && f.kind !== 'base-only');
					if (file === undefined) return [];
					// The hunks `readSincePart` draws; only the unchanged lines below the last differ, which are not searched.
					const blocks = compared.blocks.get(file.change.path) ?? [];
					return sincePartBlocks(
						{ file, blocks },
						part.file,
						place,
						state.value,
						view,
						NO_PART_MARKS.fresh,
						compared.units,
						sectionIds,
						steps
					).blocks;
				};
				const found = {
					parts: parts.map((p) => ({ group: p.group, path: p.file.file.path, step: p.step })),
					index: new DiffSearchIndex(
						parts.map((p) => ({
							path: shownRepoPath(p.file.file.path),
							lines: searchedLines(blocksOf(p))
						}))
					)
				};
				this.#keepSearchIndex(key, found);
				return ok(found);
			});
		let indexed = indexOf(undefined);
		if (indexed.ok && indexed.value === undefined && compare !== undefined) {
			const made = await this.#compare(id, version, compare);
			if (!made.ok) return made;
			indexed = indexOf(made.value);
		}
		if (!indexed.ok) return indexed;
		const found = indexed.value;
		if (found === undefined) throw new Error('A search index was neither kept nor made.');
		const counts = found.index.counts(query, options);
		const matches: PartMatches[] = [];
		for (const [i, part] of found.parts.entries()) {
			const count = counts[i];
			if (count !== undefined && count > 0) matches.push({ ...part, matches: count });
		}
		return ok(matches);
	}

	/** Keeps a search index, as the most recently used, and lets the oldest go. */
	#keepSearchIndex(key: string, found: SearchIndex): void {
		this.#searchIndexes.delete(key);
		this.#searchIndexes.set(key, found);
		while (this.#searchIndexes.size > CACHED_SEARCH_INDEXES) {
			const oldest = this.#searchIndexes.keys().next();
			if (oldest.done === true) break;
			this.#searchIndexes.delete(oldest.value);
		}
	}

	async searchFiles(
		id: ReportId,
		version: RevisionNumber,
		name: string
	): Promise<Result<FileMatch[], ReportError>> {
		const shown = this.#context.db.read((q) => asOf(q, id, version));
		if (!shown.ok) return shown;
		const snapshot = await this.#context.snapshotOf(shown.value.report, shown.value.revision);
		if (!snapshot.ok) return snapshot;
		const key = `${snapshot.value.store.id}/${snapshot.value.head}`;
		const cached =
			this.#headPaths?.key === key
				? this.#headPaths
				: { key, rows: listSnapshotPaths(snapshot.value, 'new') };
		this.#headPaths = cached;
		const [paths, diff] = await Promise.all([cached.rows, this.#context.diffOf(snapshot.value)]);
		if (!paths.ok) {
			if (this.#headPaths === cached) this.#headPaths = undefined;
			return paths;
		}
		if (!diff.ok) return diff;
		const query = name.trim().toLowerCase();
		const ranked: { match: FileMatch; score: number }[] = [];
		const include = (path: RepoPath, side: Side, changed: boolean): void => {
			const escaped = escapedRepoPath(path);
			const score = fileMatchScore(escaped.toLowerCase(), query);
			if (score !== Infinity) ranked.push({ match: { path: escaped, side, changed }, score });
		};
		for (const entry of paths.value) {
			include(entry.path, 'new', diff.value.byPath.get(entry.path)?.file.new !== undefined);
		}
		for (const { file } of diff.value.files) {
			if (file.status === 'deleted') include(file.path, 'old', true);
		}
		ranked.sort((a, b) => Number(b.match.changed) - Number(a.match.changed) || a.score - b.score);
		return ok(ranked.slice(0, FILE_MATCHES).map(({ match }) => match));
	}

	/**
	 * Searches the whole repository as the revision numbered `version` has it
	 * (DESIGN 8.3), from the store alone: every file of its head tree, and the
	 * files its diff deletes from its base tree, as Open file finds them. Lines
	 * are given in git's order, the head tree's then the deleted files', each
	 * shortened around its match (`core/search/repository-search.ts`), at
	 * most `MOST_MATCHING_LINES` of them and within `timeLimitMs` between both
	 * trees; `stopped` says when a limit cut the search short. `stopWhen` stops
	 * git at once, as when the page that asked has gone.
	 */
	async searchRepository(
		id: ReportId,
		version: RevisionNumber,
		text: SearchText,
		matchCase: boolean,
		limits: { readonly timeLimitMs?: number; readonly stopWhen?: AbortSignal } = {}
	): Promise<Result<RepositoryMatches, ReportError>> {
		const shown = this.#context.db.read((q) => asOf(q, id, version));
		if (!shown.ok) return shown;
		const snapshot = await this.#context.snapshotOf(shown.value.report, shown.value.revision);
		if (!snapshot.ok) return snapshot;
		const diff = await this.#context.diffOf(snapshot.value);
		if (!diff.ok) return diff;
		const deleted = diff.value.files.flatMap(({ file }) =>
			file.status === 'deleted' ? [file.path] : []
		);
		const timeLimitMs = limits.timeLimitMs ?? SEARCH_TIME_LIMIT_SECONDS * 1000;
		const began = performance.now();
		const request = {
			text,
			matchCase,
			mostLines: MOST_MATCHING_LINES,
			mostBytes: MOST_OUTPUT_BYTES,
			timeLimitMs,
			...(limits.stopWhen === undefined ? {} : { stopWhen: limits.stopWhen })
		};
		const head = await grepSnapshot(snapshot.value, 'new', request);
		if (!head.ok) return head;
		const found: { path: RepoPath; side: Side; line: GrepLine }[] = head.value.lines.map(
			(line) => ({ path: line.path, side: 'new', line })
		);
		let stopped = head.value.stopped;
		// A batch of deleted files at a time, so a large deleted folder never makes too long a command line.
		for (const batch of pathspecBatches(deleted)) {
			if (stopped !== undefined) break;
			// With none left, git still says whether there was one more, so the search is said to be cut short.
			const left = MOST_MATCHING_LINES - found.length;
			const base = await grepSnapshot(snapshot.value, 'old', {
				...request,
				paths: batch,
				mostLines: left,
				timeLimitMs: Math.max(0, timeLimitMs - (performance.now() - began))
			});
			if (!base.ok) return base;
			for (const line of base.value.lines) found.push({ path: line.path, side: 'old', line });
			stopped = base.value.stopped;
		}
		return ok({
			files: byFile(found).map((file) => ({
				path: file.path,
				side: file.side,
				lines: file.lines.map(({ line }) => ({
					number: line.number,
					...shownMatchLine(line.text, text, matchCase)
				}))
			})),
			lines: found.length,
			stopped
		});
	}
}
