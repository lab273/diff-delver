/**
 * Something on a rendered Markdown block's lines (DESIGN 8.4), which the
 * block's marker goes to in the file's source.
 */
import type {
	AgentNoteView,
	AgentRequestView,
	DraftCommentView,
	EarlierThreadView
} from '#lib/api/schemas.ts';

export type BlockThing =
	| { readonly kind: 'comment' | 'flag'; readonly comment: DraftCommentView }
	| { readonly kind: 'note'; readonly note: AgentNoteView }
	| { readonly kind: 'question'; readonly request: AgentRequestView }
	| { readonly kind: 'thread'; readonly thread: EarlierThreadView };
