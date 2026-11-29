/**
 * The agent's writing as something to read (DESIGN 8.1): its overview of the
 * change and each section's summary, with what to look for in it, are unread
 * until the reviewer has been to them and moved on. Which ones were read is the reviewer's, kept per Delve by
 * the text read, so a text read stays read in every version that has it and a
 * rewritten one is unread again.
 */
import type { SectionId } from '../section-id.tiny.ts';
import type { WritingToken } from './writing-token.tiny.ts';

/** One piece of the agent's writing: its overview, or a section's summary with what to look for. */
export type SummaryPlace =
	{ readonly kind: 'overview' } | { readonly kind: 'section'; readonly section: SectionId };

/** A piece of a version's writing: what names its words, and whether they were read. */
export interface WritingRead {
	readonly token: WritingToken;
	readonly read: boolean;
}

/** A version's writing: the overview's, undefined when there is none, and each section's that has any. */
export interface SummariesRead {
	readonly overview: WritingRead | undefined;
	readonly sections: ReadonlyMap<SectionId, WritingRead>;
}
