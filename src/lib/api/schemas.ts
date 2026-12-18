/**
 * The daemon's HTTP API: one Zod schema for each request and each response,
 * written once. The routes parse what they are sent with the request schemas and
 * build values of the response types; the client (`client.ts`) parses what it
 * receives with the response schemas, so the page and any test get the same
 * domain values, tiny types included, that the route sent.
 *
 * Optional values are `null` in JSON, never left out, so a value and its JSON
 * have the same keys.
 *
 * The schemas are in `schemas/`, one module for each part of the API; this
 * module gives them all.
 */

export type { ViewName } from './schemas/fields.ts';
export {
	DiffListSchema,
	StorageSchema,
	StartRequestSchema,
	StartResponseSchema,
	OpenRequestSchema,
	OpenResponseSchema,
	SuggestResponseSchema
} from './schemas/delves.ts';
export type {
	DiffSizeView,
	DiffSummary,
	UpdateView,
	Candidate,
	NextSourceOffer,
	DiffList,
	Storage,
	ListedDiff,
	ListedRepository,
	StartRequest,
	StartResponse,
	OpenRequest,
	OpenResponse,
	SuggestResponse
} from './schemas/delves.ts';
export { GroupKeySchema, OrderStepSchema } from './schemas/places.ts';
export type { GroupKeyView, PlaceView } from './schemas/places.ts';
export { DiffPageSchema, DiffRefreshSchema, PageQuerySchema } from './schemas/frame.ts';
export type {
	TallyView,
	PartView,
	FileView,
	AgentNoteView,
	AgentRequestView,
	EarlierThreadView,
	DiffPage,
	DiffPageGroup,
	CrossReferenceView
} from './schemas/frame.ts';
export {
	PartQuerySchema,
	LinesQuerySchema,
	ImageQuerySchema,
	MarkdownQuerySchema,
	MarkdownSidesSchema,
	PartLinesSchema,
	LinesSchema,
	FileSearchQuerySchema,
	FileMatchesSchema,
	FileReaderQuerySchema,
	FileReaderSchema
} from './schemas/lines.ts';
export type {
	PartQuery,
	LinesQuery,
	ImageSideView,
	PartImageView,
	ImageQuery,
	MarkdownQuery,
	MarkdownSideView,
	MarkdownSidesView,
	ShownLineView,
	PartLines,
	PartBlockView,
	LinesView,
	FileMatch,
	FileReaderView
} from './schemas/lines.ts';
export {
	ReaderSearchSchema,
	DiffSearchQuerySchema,
	DiffSearchSchema,
	RepositorySearchQuerySchema,
	RepositorySearchSchema
} from './schemas/search.ts';
export type {
	ReaderSearch,
	DiffSearchQuery,
	DiffSearchView,
	RepositorySearchQuery,
	RepositorySearchView
} from './schemas/search.ts';
export { SettingsSchema, SettingChangeSchema } from './schemas/settings.ts';
export type { SettingsView, SettingChangeRequest } from './schemas/settings.ts';
export { ColoursQuerySchema, ColoursSchema, MarkdownColoursSchema } from './schemas/colours.ts';
export type {
	ColoursQuery,
	SideColoursView,
	ColoursView,
	MarkdownColoursView
} from './schemas/colours.ts';
export {
	ChangeCheckSchema,
	UpdateResponseSchema,
	LinkPullRequestSchema,
	MarkReviewedRequestSchema,
	SummaryReadRequestSchema,
	SummaryReadSchema,
	MarkedSchema,
	StateChangeSchema,
	DeletedSchema
} from './schemas/changes.ts';
export type {
	ChangeCheckResponse,
	UpdateResponse,
	LinkPullRequest,
	MarkReviewedRequest,
	SummaryReadRequest,
	SummaryRead,
	Marked,
	StateChange,
	DeletedResponse
} from './schemas/changes.ts';
export {
	DaemonInfoSchema,
	StopRequestSchema,
	StoppingSchema,
	NewerReleaseSchema,
	TailnetStateSchema,
	TailnetChangeRequestSchema,
	TailnetChangeSchema
} from './schemas/daemon.ts';
export type {
	DaemonInfo,
	StopRequest,
	Stopping,
	NewerReleaseView,
	TailnetStateView,
	TailnetChangeView
} from './schemas/daemon.ts';
export {
	HistoryQuerySchema,
	HistorySchema,
	CommitsQuerySchema,
	CommitsSchema,
	RunSizeQuerySchema,
	RunSizeSchema,
	RemoteCheckRequestSchema,
	RemoteCheckSchema,
	PullRequestsRequestSchema,
	PullRequestsSchema
} from './schemas/choose.ts';
export type {
	HistoryQuery,
	HistoryView,
	BranchView,
	CommitsQuery,
	CommitsView,
	CommitView,
	RunSizeQuery,
	RunSizeView,
	RemoteCheckRequest,
	RemoteCheckView,
	PullRequestsRequest,
	PullRequestsView
} from './schemas/choose.ts';
export { ApiErrorBodySchema } from './schemas/api-error.ts';
export type { ApiErrorBody } from './schemas/api-error.ts';
export {
	AddDraftCommentSchema,
	EditDraftCommentSchema,
	DeleteDraftCommentSchema,
	DraftCommentSchema,
	OverallReviewSchema,
	SaveOverallReviewSchema,
	SaveWritingSchema,
	DraftCommentsSchema,
	NoteActionSchema,
	NotesChangedSchema,
	RequestActionSchema,
	RequestsChangedSchema,
	ThreadActionSchema,
	ThreadsChangedSchema,
	ThreadChangeQuerySchema,
	ThreadChangeSchema,
	DraftCommentIdInAddressSchema,
	ReviewNumberInAddressSchema
} from './schemas/drafts.ts';
export type {
	AddDraftComment,
	EditDraftComment,
	DeleteDraftComment,
	DraftCommentView,
	OverallReviewView,
	SaveOverallReview,
	SaveWriting,
	DraftCommentsView,
	NoteAction,
	NotesChangedView,
	RequestAction,
	RequestsChangedView,
	ThreadAction,
	ThreadsChangedView,
	ThreadChangeLineView,
	ThreadChangeView
} from './schemas/drafts.ts';
export {
	ReviewPreviewQuerySchema,
	ReviewPreviewSchema,
	FinishReviewSchema,
	JustFinishedSchema,
	FinishedReviewsSchema,
	PullRequestAuthorshipSchema
} from './schemas/finishing.ts';
export type {
	ReviewPreviewView,
	FinishReview,
	FinishedReviewView,
	JustFinishedView,
	FinishedReviewsView,
	PullRequestAuthorshipView
} from './schemas/finishing.ts';
export {
	DelveHistorySchema,
	PastReviewSchema,
	HandoverNotedSchema
} from './schemas/delve-history.ts';
export type { DelveHistoryView, PastReviewView, HandoverNoted } from './schemas/delve-history.ts';
export { AgentSortingSchema } from './schemas/agent-sorting.ts';
export type { AgentSorting } from './schemas/agent-sorting.ts';
export {
	SinceQuerySchema,
	SinceFileQuerySchema,
	ChangesSinceSchema,
	SinceFileLinesSchema,
	SincePartQuerySchema,
	SincePartLinesSchema
} from './schemas/since.ts';
export type {
	SinceFileView,
	ChangesSinceView,
	SinceLineView,
	SinceFileLines,
	SincePartLines
} from './schemas/since.ts';
export {
	DeclarationsQuerySchema,
	DeclarationRowSchema,
	PartDeclarationsSchema,
	DeclarationsSchema,
	DeclarationColoursQuerySchema,
	DeclarationColoursSchema,
	DeclarationsReadRequestSchema,
	DeclarationsReadSchema,
	MOST_ROWS_READ
} from './schemas/declarations.ts';
export type {
	DeclarationsQuery,
	DeclarationStateView,
	DeclarationRowView,
	PartDeclarationsView,
	DeclarationsView,
	DeclarationColoursQuery,
	DeclarationColoursView,
	RowColoursView,
	DeclarationsReadRequest,
	DeclarationsRead
} from './schemas/declarations.ts';
export {
	MOST_NAMED_LINES,
	NamesQuerySchema,
	NamesSchema,
	DefinitionQuerySchema,
	DefinitionSchema,
	ReferencesQuerySchema,
	ReferencesSchema
} from './schemas/code.ts';
export type {
	NamesQuery,
	NameOnLine,
	NamesView,
	DefinitionQuery,
	FoundDefinitionView,
	IndexStateView,
	DefinitionView,
	ReferencesQuery,
	ReferenceFileView,
	ReferencesView
} from './schemas/code.ts';
export { DiscussionSchema, type DiscussionView } from './schemas/discussion.ts';
