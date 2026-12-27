/**
 * The one typed client of the daemon's API, used by the pages (with SvelteKit's
 * `fetch`, so a page rendered on the server makes its requests in-process), by
 * the command and by tests (with the daemon's address and its token).
 *
 * Every call returns a `Result`: the response parsed with its schema, or an
 * `ApiError` with a message for the reviewer. A refused request carries the
 * daemon's own message; one that never got an answer, or got one this client
 * cannot read, says so.
 */
import type { ThreadId } from '#lib/core/thread-id.tiny.ts';
import type { z } from 'zod';
import type { DaemonToken } from '#lib/core/daemon-token.tiny.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import { err, ok, type Result } from '#lib/core/result.ts';
import { reviewerMessage, type ReviewerMessage } from '#lib/core/reviewer-message.tiny.ts';
import {
	ApiErrorBodySchema,
	DraftCommentSchema,
	NotesChangedSchema,
	ThreadsChangedSchema,
	type ThreadAction,
	type ThreadsChangedView,
	RequestsChangedSchema,
	type RequestAction,
	type RequestsChangedView,
	type NoteAction,
	type NotesChangedView,
	DraftCommentsSchema,
	JustFinishedSchema,
	FinishedReviewsSchema,
	DiscussionSchema,
	type DiscussionView,
	PullRequestAuthorshipSchema,
	DelveHistorySchema,
	PastReviewSchema,
	HandoverNotedSchema,
	ReviewPreviewSchema,
	OverallReviewSchema,
	type OverallReviewView,
	type SaveOverallReview,
	type SaveWriting,
	SaveWritingSchema,
	type FinishReview,
	type JustFinishedView,
	type FinishedReviewsView,
	type PullRequestAuthorshipView,
	type DelveHistoryView,
	type PastReviewView,
	type HandoverNoted,
	type ReviewPreviewView,
	type DraftCommentView,
	type DraftCommentsView,
	type AddDraftComment,
	type DeleteDraftComment,
	type EditDraftComment,
	ChangeCheckSchema,
	CommitsSchema,
	HistorySchema,
	RemoteCheckSchema,
	PullRequestsSchema,
	RunSizeSchema,
	type CommitsQuery,
	type CommitsView,
	type HistoryQuery,
	type HistoryView,
	type RemoteCheckRequest,
	type RemoteCheckView,
	type PullRequestsRequest,
	type PullRequestsView,
	type RunSizeQuery,
	type RunSizeView,
	DaemonInfoSchema,
	TailnetChangeSchema,
	TailnetStateSchema,
	NewerReleaseSchema,
	DeletedSchema,
	DiffListSchema,
	StorageSchema,
	type Storage,
	DiffPageSchema,
	DiffRefreshSchema,
	LinesSchema,
	MarkdownSidesSchema,
	MarkdownColoursSchema,
	FileMatchesSchema,
	FileReaderSchema,
	type FileMatch,
	type FileReaderView,
	MarkedSchema,
	SummaryReadSchema,
	PartLinesSchema,
	ChangesSinceSchema,
	DeclarationsSchema,
	DeclarationColoursSchema,
	DeclarationsReadSchema,
	NamesSchema,
	DefinitionSchema,
	ReferencesSchema,
	type ReferencesQuery,
	type ReferencesView,
	type NamesQuery,
	type NamesView,
	type DefinitionQuery,
	type DefinitionView,
	SinceFileLinesSchema,
	ThreadChangeSchema,
	type ThreadChangeView,
	SincePartLinesSchema,
	ColoursSchema,
	DiffSearchSchema,
	RepositorySearchSchema,
	type RepositorySearchQuery,
	type RepositorySearchView,
	type DiffSearchQuery,
	type DiffSearchView,
	SettingsSchema,
	type SettingsView,
	type SettingChangeRequest,
	type ColoursQuery,
	type ColoursView,
	OpenResponseSchema,
	StartResponseSchema,
	StateChangeSchema,
	AgentSortingSchema,
	StoppingSchema,
	SuggestResponseSchema,
	UpdateResponseSchema,
	type ChangeCheckResponse,
	type DaemonInfo,
	type TailnetChangeView,
	type TailnetStateView,
	type NewerReleaseView,
	type DeletedResponse,
	type DiffList,
	type DiffPage,
	type ImageQuery,
	type LinesQuery,
	type LinesView,
	type MarkdownQuery,
	type MarkdownSidesView,
	type MarkdownColoursView,
	type Marked,
	type LinkPullRequest,
	type MarkReviewedRequest,
	type SummaryRead,
	type SummaryReadRequest,
	type PartLines,
	type ChangesSinceView,
	type DeclarationsView,
	type DeclarationColoursView,
	type DeclarationsRead,
	type DeclarationsReadRequest,
	type SinceFileLines,
	type SincePartLines,
	type PartQuery,
	type AgentSorting,
	type ViewName,
	type OpenRequest,
	type OpenResponse,
	type StartRequest,
	type StartResponse,
	type StateChange,
	type Stopping,
	type StopRequest,
	type SuggestResponse,
	type UpdateResponse
} from './schemas.ts';
import type { DraftCommentId } from '#lib/core/draft-comment-id.tiny.ts';
import { StructureSchema, type StructureView } from './schemas/structure.ts';
import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';
import type { ReviewNumber } from '#lib/core/review-number.tiny.ts';
import { groupKeyId } from '#lib/core/group-key-id.tiny.ts';
import type { SinceStart } from '#lib/core/since/since-files.ts';
import { sinceStartText } from '#lib/core/since/since-view.ts';
import type { EscapedPath } from '#lib/core/path-bytes.ts';
import { writeSpans } from '#lib/core/viewer/line-spans.ts';

export type ApiError =
	/** The daemon answered with an error: its message says what happened and what to do. */
	| {
			readonly kind: 'refused';
			readonly status: number;
			/** The kind of error, such as `ReportNotFound`. */
			readonly reason: string;
			readonly message: ReviewerMessage;
	  }
	/** No answer, and none to a check that it is running: the daemon has stopped, or cannot be reached. */
	| { readonly kind: 'unreachable'; readonly detail: string }
	/**
	 * No answer to this request, though the daemon answers: the browser gave up
	 * on it, such as when it had too many under way.
	 */
	| { readonly kind: 'interrupted'; readonly detail: string }
	/** An answer this client cannot read, from another build of diff delver. */
	| { readonly kind: 'unreadable'; readonly status: number; readonly detail: string };

export function describeApiError(error: ApiError): ReviewerMessage {
	switch (error.kind) {
		case 'refused':
			return error.message;
		case 'unreachable':
			return reviewerMessage(
				`diff delver is not answering (${error.detail}). It may have stopped: run diff-delver in a terminal, in your repository, to start it again.`
			);
		case 'interrupted':
			return reviewerMessage(
				`This did not reach diff delver (${error.detail}), though diff delver is running. Try again.`
			);
		case 'unreadable':
			return reviewerMessage(
				`diff delver sent an answer this page cannot read (${error.detail}). It may have been updated while the page was open: reload the page. If that does not help, run diff-delver again in a terminal.`
			);
	}
}

export interface SyncRequest {
	readonly method: Method;
	readonly path: string;
	readonly signal?: AbortSignal | undefined;
}

export interface ClientOptions {
	/** Browser clients count every call and retry only operations safe to repeat. */
	readonly sync?: <T>(
		request: SyncRequest,
		attempt: (signal: AbortSignal, key: string) => Promise<Result<T, ApiError>>
	) => Promise<Result<T, ApiError>>;
	/** The fetch to use: SvelteKit's in a load function, the global one elsewhere. */
	readonly fetch: typeof fetch;
	/** The daemon's address, such as `http://127.0.0.1:43210`, or '' for the page's own. */
	readonly base: string;
	/** The command's token, for the command; a page has none, and needs none. */
	readonly token?: DaemonToken;
}

type Method = 'GET' | 'POST' | 'DELETE';

export class ApiClient {
	readonly #options: ClientOptions;

	constructor(options: ClientOptions) {
		this.#options = options;
	}

	#call<T>(
		method: Method,
		path: string,
		schema: z.ZodType<T>,
		body?: unknown,
		signal?: AbortSignal,
		latest?: () => unknown
	): Promise<Result<T, ApiError>> {
		let number = 0;
		const attempt = (current?: AbortSignal, key?: string): Promise<Result<T, ApiError>> =>
			this.#request(
				method,
				path,
				schema,
				latest === undefined ? body : latest(),
				current,
				key,
				++number
			);
		return this.#options.sync?.({ method, path, signal }, attempt) ?? attempt(signal);
	}

	async #request<T>(
		method: Method,
		path: string,
		schema: z.ZodType<T>,
		body?: unknown,
		signal?: AbortSignal,
		action?: string,
		attempt = 1
	): Promise<Result<T, ApiError>> {
		const headers: Record<string, string> = { accept: 'application/json' };
		// Every change is sent as JSON, with or without a body: never as a form, which
		// SvelteKit refuses from a caller with no Origin, such as the command.
		if (action !== undefined && method !== 'GET') {
			headers['x-review-action'] = action;
			headers['x-review-attempt'] = String(attempt);
		}
		if (method !== 'GET') headers['content-type'] = 'application/json';
		if (this.#options.token !== undefined)
			headers['authorization'] = `Bearer ${this.#options.token}`;
		let response: Response;
		try {
			response = await this.#options.fetch(`${this.#options.base}${path}`, {
				method,
				headers,
				...(body === undefined ? {} : { body: JSON.stringify(body) }),
				...(signal === undefined ? {} : { signal })
			});
		} catch (error) {
			// Called off by the caller, which wants no answer: the daemon is not asked after it.
			if (signal?.aborted === true || action !== undefined)
				return err({ kind: 'interrupted', detail: 'called off' });
			const detail =
				error instanceof Error
					? error.cause instanceof Error
						? error.cause.message
						: error.message
					: String(error);
			// Only a daemon that does not answer either has stopped; one that answers
			// was not reached by this request for some other reason.
			return err({ kind: (await this.#answers()) ? 'interrupted' : 'unreachable', detail });
		}
		let json: unknown;
		try {
			json = await response.json();
		} catch (error) {
			if (action !== undefined && response.ok && !(error instanceof SyntaxError))
				return err({ kind: 'interrupted', detail: 'response interrupted' });
			return err({
				kind: 'unreadable',
				status: response.status,
				detail: `HTTP ${String(response.status)}, not JSON`
			});
		}
		if (!response.ok) {
			const refused = ApiErrorBodySchema.safeParse(json);
			return refused.success
				? err({
						kind: 'refused',
						status: response.status,
						reason: refused.data.error.kind,
						message: refused.data.error.message
					})
				: err({
						kind: 'unreadable',
						status: response.status,
						detail: `HTTP ${String(response.status)}`
					});
		}
		const parsed = schema.safeParse(json);
		if (parsed.success) return ok(parsed.data);
		const issue = parsed.error.issues[0];
		return err({
			kind: 'unreadable',
			status: response.status,
			detail: `${issue?.path.join('.') ?? ''}: ${issue?.message ?? 'not as expected'}`
		});
	}

	/** Whether the daemon answers at all, after a request that got no answer. */
	async #answers(): Promise<boolean> {
		try {
			const response = await this.#options.fetch(`${this.#options.base}/api/daemon`, {
				headers: {
					accept: 'application/json',
					...(this.#options.token === undefined
						? {}
						: { authorization: `Bearer ${this.#options.token}` })
				}
			});
			return response.ok;
		} catch {
			return false;
		}
	}

	listDiffs(): Promise<Result<DiffList, ApiError>> {
		return this.#call('GET', '/api/diffs', DiffListSchema);
	}

	/** What diff delver takes on disk, for the Storage page. */
	storage(): Promise<Result<Storage, ApiError>> {
		return this.#call('GET', '/api/storage', StorageSchema);
	}

	start(request: StartRequest): Promise<Result<StartResponse, ApiError>> {
		return this.#call('POST', '/api/start', StartResponseSchema, request);
	}

	open(request: OpenRequest): Promise<Result<OpenResponse, ApiError>> {
		return this.#call('POST', '/api/open', OpenResponseSchema, request);
	}

	/** What could be opened in a folder; with `asked`, also whether that source can be. */
	suggest(directory: string, asked?: string): Promise<Result<SuggestResponse, ApiError>> {
		const query = new URLSearchParams({ directory });
		if (asked !== undefined) query.set('asked', asked);
		return this.#call('GET', `/api/suggest?${query.toString()}`, SuggestResponseSchema);
	}

	/** A repository's branches, and when it last fetched; with `find`, the branches whose name holds it. */
	history(query: HistoryQuery): Promise<Result<HistoryView, ApiError>> {
		const params = new URLSearchParams({ directory: query.directory });
		if (query.find !== '') params.set('find', query.find);
		return this.#call('GET', `/api/history?${params.toString()}`, HistorySchema);
	}

	/** A page of a branch's commits, from `from` and `onMain` (a page's `next`) or its newest. */
	commits(query: CommitsQuery): Promise<Result<CommitsView, ApiError>> {
		const params = new URLSearchParams({ directory: query.directory, branch: query.branch });
		if (query.from !== undefined) params.set('from', query.from);
		if (query.onMain !== undefined) params.set('onMain', String(query.onMain));
		return this.#call('GET', `/api/history/commits?${params.toString()}`, CommitsSchema);
	}

	/** The size of the diff a run of commits makes. */
	runSize(query: RunSizeQuery): Promise<Result<RunSizeView, ApiError>> {
		const params = new URLSearchParams({ directory: query.directory, to: query.to });
		if (query.from !== undefined) params.set('from', query.from);
		return this.#call('GET', `/api/history/size?${params.toString()}`, RunSizeSchema);
	}

	/** Asks the repository's remotes what they have. A network call: only when the person asks. */
	checkRemotes(request: RemoteCheckRequest): Promise<Result<RemoteCheckView, ApiError>> {
		return this.#call('POST', '/api/history/check', RemoteCheckSchema, request);
	}

	/** The repository's open pull requests on GitHub: a network call, only when the person asks. */
	pullRequests(request: PullRequestsRequest): Promise<Result<PullRequestsView, ApiError>> {
		return this.#call('POST', '/api/history/pull-requests', PullRequestsSchema, request);
	}

	/**
	 * A diff's page: of its newest version, or of `version`, the one a page
	 * shows; with `review`, as it stood when that review was finished.
	 */
	loadDiff(
		id: ReportId,
		view: ViewName = 'sections',
		version?: RevisionNumber,
		review?: ReviewNumber,
		/** The changes since a review or an earlier version, instead of the whole diff (DESIGN 6.5). */
		compare?: SinceStart
	): Promise<Result<DiffPage, ApiError>> {
		const query = new URLSearchParams();
		if (view !== 'sections') query.set('view', view);
		if (version !== undefined) query.set('version', String(version));
		if (review !== undefined) query.set('review', String(review));
		if (compare !== undefined) query.set('compare', sinceStartText(compare));
		const text = query.toString();
		return this.#call('GET', `/api/diffs/${id}${text === '' ? '' : `?${text}`}`, DiffPageSchema);
	}

	/** Reads the pinned frame only if it changed since the one on screen. */
	refreshDiff(
		id: ReportId,
		view: ViewName,
		version: RevisionNumber,
		frame: string,
		review?: ReviewNumber,
		compare?: SinceStart
	): Promise<Result<DiffPage | null, ApiError>> {
		const query = new URLSearchParams({ view, version: String(version), since: frame });
		if (review !== undefined) query.set('review', String(review));
		if (compare !== undefined) query.set('compare', sinceStartText(compare));
		return this.#call('GET', `/api/diffs/${id}?${query.toString()}`, DiffRefreshSchema);
	}

	/** One part's lines, of the version the page shows. */
	readPart(id: ReportId, part: PartQuery): Promise<Result<PartLines, ApiError>> {
		const query = new URLSearchParams({
			version: String(part.version),
			assignments: part.assignments,
			view: part.view,
			group: groupKeyId(part.group),
			path: part.path,
			...(part.step === undefined ? {} : { step: String(part.step) })
		});
		return this.#call('GET', `/api/diffs/${id}/part?${query.toString()}`, PartLinesSchema);
	}

	/** One part's lines in the changes since a review or an earlier version (DESIGN 6.5). */
	readSincePart(
		id: ReportId,
		part: PartQuery,
		compare: SinceStart
	): Promise<Result<SincePartLines, ApiError>> {
		const query = new URLSearchParams({
			version: String(part.version),
			assignments: part.assignments,
			view: part.view,
			compare: sinceStartText(compare),
			group: groupKeyId(part.group),
			path: part.path,
			...(part.step === undefined ? {} : { step: String(part.step) })
		});
		return this.#call(
			'GET',
			`/api/diffs/${id}/since/part?${query.toString()}`,
			SincePartLinesSchema
		);
	}

	/**
	 * The changes since a finished review, or an earlier version, of the
	 * version the page shows, which must be the current one (DESIGN 6.5).
	 */
	changesSince(
		id: ReportId,
		version: RevisionNumber,
		start: SinceStart
	): Promise<Result<ChangesSinceView, ApiError>> {
		const query = sinceQuery(version, start);
		return this.#call('GET', `/api/diffs/${id}/since?${query.toString()}`, ChangesSinceSchema);
	}

	readStructure(id: ReportId, version: RevisionNumber): Promise<Result<StructureView, ApiError>> {
		return this.#call(
			'GET',
			`/api/diffs/${id}/structure?version=${String(version)}`,
			StructureSchema
		);
	}
	/** Declarations changed (DESIGN 8.7) of a version, as the groups of a view list them. */
	readDeclarations(
		id: ReportId,
		{ version, view }: { readonly version: RevisionNumber; readonly view: ViewName }
	): Promise<Result<DeclarationsView, ApiError>> {
		const query = new URLSearchParams({ version: String(version), view });
		return this.#call(
			'GET',
			`/api/diffs/${id}/declarations?${query.toString()}`,
			DeclarationsSchema
		);
	}

	/** The colours of the headers of a version's Declarations changed (DESIGN 8.3, 8.7). */
	readDeclarationColours(
		id: ReportId,
		version: RevisionNumber
	): Promise<Result<DeclarationColoursView, ApiError>> {
		const query = new URLSearchParams({ version: String(version) });
		return this.#call(
			'GET',
			`/api/diffs/${id}/declarations/colours?${query.toString()}`,
			DeclarationColoursSchema
		);
	}

	/** The names lines of a file use, each where it is written (DESIGN 8.7). */
	readNames(id: ReportId, names: NamesQuery): Promise<Result<NamesView, ApiError>> {
		const query = new URLSearchParams({
			version: String(names.version),
			side: names.side,
			path: names.path,
			first: String(names.first),
			last: String(names.last)
		});
		if (names.exact !== undefined) query.set('exact', names.exact);
		return this.#call('GET', `/api/diffs/${id}/names?${query.toString()}`, NamesSchema);
	}

	/** Where a name written on a line is defined, on the side the line is on (DESIGN 8.7). */
	findDefinition(
		id: ReportId,
		definition: DefinitionQuery
	): Promise<Result<DefinitionView, ApiError>> {
		const query = new URLSearchParams({
			version: String(definition.version),
			side: definition.side,
			path: definition.path,
			line: String(definition.line),
			name: definition.name
		});
		if (definition.exact !== undefined) query.set('exact', definition.exact);
		if (definition.column !== undefined) query.set('column', String(definition.column));
		return this.#call('GET', `/api/diffs/${id}/definition?${query.toString()}`, DefinitionSchema);
	}

	/** Where a definition's name is used, on the definition's side (DESIGN 8.7). */
	findReferences(
		id: ReportId,
		references: ReferencesQuery
	): Promise<Result<ReferencesView, ApiError>> {
		const query = new URLSearchParams({
			version: String(references.version),
			side: references.side,
			path: references.path,
			line: String(references.line),
			name: references.name
		});
		return this.#call('GET', `/api/diffs/${id}/references?${query.toString()}`, ReferencesSchema);
	}

	/** One file of the changes since, by its path in them, as it draws. */
	readSinceFile(
		id: ReportId,
		version: RevisionNumber,
		start: SinceStart,
		path: EscapedPath
	): Promise<Result<SinceFileLines, ApiError>> {
		const query = sinceQuery(version, start);
		query.set('path', path);
		return this.#call(
			'GET',
			`/api/diffs/${id}/since/file?${query.toString()}`,
			SinceFileLinesSchema
		);
	}

	/**
	 * A thread's change (DESIGN 6.5), for the version the page shows, or,
	 * with `review`, the Delve as of that finished review.
	 */
	readThreadChange(
		id: ReportId,
		version: RevisionNumber,
		thread: ThreadId,
		review?: ReviewNumber
	): Promise<Result<ThreadChangeView, ApiError>> {
		const query = new URLSearchParams({ version: String(version), thread: String(thread) });
		if (review !== undefined) query.set('review', String(review));
		return this.#call(
			'GET',
			`/api/diffs/${id}/threads/change?${query.toString()}`,
			ThreadChangeSchema
		);
	}

	/** Searches the version the page shows, part by part. */
	searchDiff(id: ReportId, search: DiffSearchQuery): Promise<Result<DiffSearchView, ApiError>> {
		const query = new URLSearchParams({
			version: String(search.version),
			assignments: search.assignments,
			view: search.view,
			text: search.text,
			matchCase: String(search.matchCase),
			changedOnly: String(search.changedOnly)
		});
		if (search.compare !== undefined) query.set('compare', sinceStartText(search.compare));
		return this.#call('GET', `/api/diffs/${id}/search?${query.toString()}`, DiffSearchSchema);
	}

	/** Searches the whole repository as the version the page shows has it. */
	searchRepository(
		id: ReportId,
		search: RepositorySearchQuery,
		signal?: AbortSignal
	): Promise<Result<RepositorySearchView, ApiError>> {
		const query = new URLSearchParams({
			version: String(search.version),
			text: search.text,
			matchCase: String(search.matchCase)
		});
		return this.#call(
			'GET',
			`/api/diffs/${id}/search-repository?${query.toString()}`,
			RepositorySearchSchema,
			undefined,
			signal
		);
	}

	/** How the person likes diffs shown. */
	readSettings(): Promise<Result<SettingsView, ApiError>> {
		return this.#call('GET', '/api/settings', SettingsSchema);
	}

	/** Changes one setting; gives the settings as they now are. */
	changeSetting(change: SettingChangeRequest): Promise<Result<SettingsView, ApiError>> {
		return this.#call('POST', '/api/settings', SettingsSchema, change);
	}

	/** The colours of lines of each side of a file, of the version the page shows. */
	readColours(id: ReportId, colours: ColoursQuery): Promise<Result<ColoursView, ApiError>> {
		const query = new URLSearchParams({
			version: String(colours.version),
			path: colours.path,
			old: writeSpans(colours.old),
			new: writeSpans(colours.new)
		});
		if (colours.exact !== undefined) query.set('exact', colours.exact);
		if (colours.compare !== undefined) query.set('compare', sinceStartText(colours.compare));
		if (colours.apart !== undefined) query.set('apart', colours.apart);
		return this.#call('GET', `/api/diffs/${id}/colours?${query.toString()}`, ColoursSchema);
	}

	searchFiles(
		id: ReportId,
		version: RevisionNumber,
		name: string
	): Promise<Result<FileMatch[], ApiError>> {
		const query = new URLSearchParams({ version: String(version), name });
		return this.#call('GET', `/api/diffs/${id}/files?${query}`, FileMatchesSchema);
	}

	readFile(id: ReportId, file: LinesQuery): Promise<Result<FileReaderView, ApiError>> {
		const query = new URLSearchParams({
			version: String(file.version),
			path: file.path,
			side: file.side,
			first: String(file.first),
			last: String(file.last)
		});
		return this.#call('GET', `/api/diffs/${id}/file?${query}`, FileReaderSchema);
	}

	/**
	 * The address of one side of an image of the version the page shows, for an
	 * `<img>`, which the browser fetches itself.
	 */
	imageAddress(id: ReportId, image: ImageQuery): string {
		const query = new URLSearchParams({
			version: String(image.version),
			side: image.side,
			path: image.path
		});
		if (image.compare !== undefined) query.set('compare', sinceStartText(image.compare));
		if (image.apart !== undefined) query.set('apart', image.apart);
		if (image.tree !== undefined) query.set('tree', image.tree);
		return `${this.#options.base}/api/diffs/${id}/image?${query.toString()}`;
	}

	/** Both sides of a changed file, whole, for drawing a Markdown file rendered (DESIGN 8.4). */
	readMarkdown(id: ReportId, file: MarkdownQuery): Promise<Result<MarkdownSidesView, ApiError>> {
		const query = new URLSearchParams({ version: String(file.version), path: file.path });
		return this.#call('GET', `/api/diffs/${id}/markdown?${query.toString()}`, MarkdownSidesSchema);
	}

	/** The colours of a changed Markdown file's fenced code blocks, for drawing it rendered (DESIGN 8.4). */
	readMarkdownColours(
		id: ReportId,
		file: MarkdownQuery
	): Promise<Result<MarkdownColoursView, ApiError>> {
		const query = new URLSearchParams({ version: String(file.version), path: file.path });
		return this.#call(
			'GET',
			`/api/diffs/${id}/markdown/colours?${query.toString()}`,
			MarkdownColoursSchema
		);
	}

	/** Lines of one side of a file, of the version the page shows, for unchanged lines a part opens. */
	readLines(id: ReportId, lines: LinesQuery): Promise<Result<LinesView, ApiError>> {
		const query = new URLSearchParams({
			version: String(lines.version),
			side: lines.side,
			path: lines.path,
			first: String(lines.first),
			last: String(lines.last)
		});
		return this.#call('GET', `/api/diffs/${id}/lines?${query.toString()}`, LinesSchema);
	}

	/** The reviewer's whole draft: every comment, on whichever version, oldest first. */
	draftComments(id: ReportId): Promise<Result<DraftCommentsView, ApiError>> {
		return this.#call('GET', `/api/diffs/${id}/comments`, DraftCommentsSchema);
	}

	addDraftComment(
		id: ReportId,
		request: AddDraftComment
	): Promise<Result<DraftCommentView, ApiError>> {
		return this.#call('POST', `/api/diffs/${id}/comments`, DraftCommentSchema, request);
	}

	/** Changes a comment's words, from a page that shows the Delve's current version. */
	editDraftComment(
		id: ReportId,
		comment: DraftCommentId,
		request: EditDraftComment
	): Promise<Result<DraftCommentView, ApiError>> {
		return this.#call(
			'POST',
			`/api/diffs/${id}/comments/${String(comment)}`,
			DraftCommentSchema,
			request
		);
	}

	/** Deletes a comment, from a page that shows the Delve's current version; gives what it was. */
	deleteDraftComment(
		id: ReportId,
		comment: DraftCommentId,
		request: DeleteDraftComment
	): Promise<Result<DraftCommentView, ApiError>> {
		return this.#call(
			'DELETE',
			`/api/diffs/${id}/comments/${String(comment)}`,
			DraftCommentSchema,
			request
		);
	}

	/** Keeps just the latest text of an unfinished line comment, until saved or discarded. */
	saveWriting(
		id: ReportId,
		latest: () => SaveWriting,
		signal: AbortSignal
	): Promise<Result<SaveWriting, ApiError>> {
		return this.#call(
			'POST',
			`/api/diffs/${id}/writing`,
			SaveWritingSchema,
			undefined,
			signal,
			latest
		);
	}

	/** Replaces the words of the draft's overall review, on the words the page read. */
	saveOverallReview(
		id: ReportId,
		request: SaveOverallReview,
		latest?: () => string
	): Promise<Result<OverallReviewView, ApiError>> {
		return this.#call(
			'POST',
			`/api/diffs/${id}/overall`,
			OverallReviewSchema,
			request,
			undefined,
			latest === undefined ? undefined : () => ({ ...request, body: latest() })
		);
	}

	/** Dismisses, promotes or brings back the agent's notes, from a page that shows the current version. */
	/** Replies to a thread of an earlier review, resolves it, opens it again, or takes that back. */
	changeThread(id: ReportId, request: ThreadAction): Promise<Result<ThreadsChangedView, ApiError>> {
		return this.#call('POST', `/api/diffs/${id}/threads`, ThreadsChangedSchema, request);
	}

	changeNotes(id: ReportId, request: NoteAction): Promise<Result<NotesChangedView, ApiError>> {
		return this.#call('POST', `/api/diffs/${id}/notes`, NotesChangedSchema, request);
	}

	/** Asks the agent, cancels a question or promotes one, from a page that shows the current version. */
	changeRequests(
		id: ReportId,
		request: RequestAction
	): Promise<Result<RequestsChangedView, ApiError>> {
		return this.#call('POST', `/api/diffs/${id}/requests`, RequestsChangedSchema, request);
	}

	/** What finishing the draft now would hand over, for a page that shows `version`. */
	previewReview(
		id: ReportId,
		version: RevisionNumber
	): Promise<Result<ReviewPreviewView, ApiError>> {
		return this.#call(
			'GET',
			`/api/diffs/${id}/reviews/preview?version=${String(version)}`,
			ReviewPreviewSchema
		);
	}

	/** Finishes the draft the page showed as the Delve's next review. */
	finishReview(id: ReportId, request: FinishReview): Promise<Result<JustFinishedView, ApiError>> {
		return this.#call('POST', `/api/diffs/${id}/reviews`, JustFinishedSchema, request);
	}

	/** The Delve's finished reviews, oldest first. */
	reviews(id: ReportId): Promise<Result<FinishedReviewsView, ApiError>> {
		return this.#call('GET', `/api/diffs/${id}/reviews`, FinishedReviewsSchema);
	}

	discussion(id: ReportId): Promise<Result<DiscussionView, ApiError>> {
		return this.#call('GET', `/api/diffs/${id}/discussion`, DiscussionSchema);
	}

	/** For a pull request's Delve: whether the person signed in to GitHub opened it. */
	pullRequestAuthorship(id: ReportId): Promise<Result<PullRequestAuthorshipView, ApiError>> {
		return this.#call('GET', `/api/diffs/${id}/reviews/authorship`, PullRequestAuthorshipSchema);
	}

	/** The Delve's versions and finished reviews in the order they happened (DESIGN 6.4). */
	delveHistory(id: ReportId): Promise<Result<DelveHistoryView, ApiError>> {
		return this.#call('GET', `/api/diffs/${id}/history`, DelveHistorySchema);
	}

	/** One finished review, read-only, with where each of its comments stands today. */
	pastReview(id: ReportId, review: ReviewNumber): Promise<Result<PastReviewView, ApiError>> {
		return this.#call('GET', `/api/diffs/${id}/reviews/${String(review)}`, PastReviewSchema);
	}

	/** Notes that the page copied a finished review, for its delivery log. */
	noteCopied(id: ReportId, review: ReviewNumber): Promise<Result<HandoverNoted, ApiError>> {
		return this.#call(
			'POST',
			`/api/diffs/${id}/reviews/${String(review)}/copied`,
			HandoverNotedSchema,
			{}
		);
	}

	/** Records whether the reviewer read rows of Declarations changed, by the tokens the page was sent. */
	markDeclarationsRead(
		id: ReportId,
		request: DeclarationsReadRequest
	): Promise<Result<DeclarationsRead, ApiError>> {
		return this.#call(
			'POST',
			`/api/diffs/${id}/declarations/read`,
			DeclarationsReadSchema,
			request
		);
	}

	/** Records that the reviewer read the agent's overview or a section's summary, as `version` has it. */
	markSummaryRead(
		id: ReportId,
		request: SummaryReadRequest
	): Promise<Result<SummaryRead, ApiError>> {
		return this.#call('POST', `/api/diffs/${id}/read`, SummaryReadSchema, request);
	}

	/** Marks a part, a file or a group of the version the page shows as reviewed, or not. */
	markReviewed(id: ReportId, request: MarkReviewedRequest): Promise<Result<Marked, ApiError>> {
		return this.#call('POST', `/api/diffs/${id}/reviewed`, MarkedSchema, request);
	}

	/** Whether the diff has moved on from the version `seen`, which a page shows, or its files have. */
	checkForChanges(
		id: ReportId,
		seen?: RevisionNumber
	): Promise<Result<ChangeCheckResponse, ApiError>> {
		const query = seen === undefined ? '' : `?seen=${String(seen)}`;
		return this.#call('GET', `/api/diffs/${id}/changes${query}`, ChangeCheckSchema);
	}

	/** Brings the diff up to date with its files. */
	updateDiff(id: ReportId): Promise<Result<UpdateResponse, ApiError>> {
		return this.#call('POST', `/api/diffs/${id}/update`, UpdateResponseSchema);
	}

	linkPullRequest(id: ReportId, request: LinkPullRequest): Promise<Result<StateChange, ApiError>> {
		return this.#call('POST', `/api/diffs/${id}/link-pull-request`, StateChangeSchema, request);
	}

	closeDiff(id: ReportId): Promise<Result<StateChange, ApiError>> {
		return this.#call('POST', `/api/diffs/${id}/close`, StateChangeSchema);
	}

	reopenDiff(id: ReportId): Promise<Result<StateChange, ApiError>> {
		return this.#call('POST', `/api/diffs/${id}/reopen`, StateChangeSchema);
	}

	deleteDiff(id: ReportId): Promise<Result<DeletedResponse, ApiError>> {
		return this.#call('DELETE', `/api/diffs/${id}`, DeletedSchema);
	}

	daemonInfo(): Promise<Result<DaemonInfo, ApiError>> {
		return this.#call('GET', '/api/daemon', DaemonInfoSchema);
	}

	/** How to have a coding agent sort this Delve: what to copy, for this daemon and this Delve. */
	agentSorting(id: ReportId): Promise<Result<AgentSorting, ApiError>> {
		return this.#call('GET', `/api/diffs/${id}/agent`, AgentSortingSchema);
	}

	/** The newer release the daemon knows of, if any, while the person lets it ask. */
	newerRelease(): Promise<Result<NewerReleaseView, ApiError>> {
		return this.#call('GET', '/api/release', NewerReleaseSchema);
	}

	/** Whether diff delver is on the person's tailnet, and where. */
	tailnetState(): Promise<Result<TailnetStateView, ApiError>> {
		return this.#call('GET', '/api/tailnet', TailnetStateSchema);
	}

	/** Turns serving on the tailnet on or off, for the command; what became of it. */
	changeTailnet(on: boolean): Promise<Result<TailnetChangeView, ApiError>> {
		return this.#call('POST', '/api/daemon/tailnet', TailnetChangeSchema, { on });
	}

	/** Asks the daemon to stop, saying why, for its log. */
	stopDaemon(request: StopRequest): Promise<Result<Stopping, ApiError>> {
		return this.#call('POST', '/api/daemon/stop', StoppingSchema, request);
	}
}

/** The address's query for the changes since: the version shown, and the review or version they start from. */
function sinceQuery(version: RevisionNumber, start: SinceStart): URLSearchParams {
	const query = new URLSearchParams({ version: String(version) });
	switch (start.kind) {
		case 'review':
			query.set('review', String(start.review));
			break;
		case 'version':
			query.set('from', String(start.version));
			break;
	}
	return query;
}
