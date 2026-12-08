/**
 * A diff's frame (`api/diffs/[id]`): everything a page shows but the code,
 * with its groups, parts and files, the agent's notes and questions, the
 * threads of earlier reviews, and the query that asks for it.
 */
import { z } from 'zod';
import { parseAgentMarkdown } from '#lib/core/agent-markdown.tiny.ts';
import { parseSliceCount } from '#lib/core/slice-count.tiny.ts';
import { parseFileMode } from '#lib/core/file-mode.tiny.ts';
import { parsePartPosition } from '#lib/core/part-position.tiny.ts';
import { parseAgentNoteId } from '#lib/core/agent-note-id.tiny.ts';
import { NOTE_LABELS } from '#lib/core/review/agent-note.ts';
import { parseAgentRequestId } from '#lib/core/agent-request-id.tiny.ts';
import { parseSectionTitle } from '#lib/core/section-title.tiny.ts';
import { parseLineText } from '#lib/core/line-text.tiny.ts';
import { parseThreadId } from '#lib/core/thread-id.tiny.ts';
import { parseReviewNumber } from '#lib/core/review-number.tiny.ts';
import { parseWritingToken } from '#lib/core/review/writing-token.tiny.ts';
import { parseLookFor } from '#lib/core/look-for.tiny.ts';
import { parseRevisionNumber } from '#lib/core/revision-number.tiny.ts';
import {
	message,
	parsed,
	unitCount,
	escapedPath,
	lineCount,
	lineNumber,
	version,
	toCopy,
	timestamp,
	frameStamp,
	source,
	ViewSchema,
	inQuery,
	sinceStartText
} from './fields.ts';
import { GroupKeySchema, orderStep, PlaceSchema, sectionId } from './places.ts';
import { DiffSummarySchema, UpdateViewSchema } from './delves.ts';
import { MovementSchema, sinceBase, SinceFileSchema } from './since.ts';

const IgnoreReasonSchema = z.discriminatedUnion('kind', [
	z.object({ kind: z.literal('stated'), text: message }),
	/** The agent's own words, shown as the agent's and as text. */
	z.object({ kind: z.literal('agent'), reason: parsed(z.string(), parseAgentMarkdown) })
]);

/**
 * How far a part, a file or a group has got. A change is one added line, one
 * removed line, or one change to a file itself (DESIGN 8.5).
 */
const TallySchema = z.object({
	units: unitCount,
	reviewed: unitCount,
	/** Of them, new since the previous version. */
	fresh: unitCount,
	/** Of them, unmarked by the last update because lines close to them changed. */
	unmarked: unitCount
});
export type TallyView = z.output<typeof TallySchema>;

/** One file's part within one group, as the page lists it before its lines are drawn. */
export const PartSchema = z.object({
	group: GroupKeySchema,
	path: escapedPath,
	/** In a section with a reading order, the step this part is; null after the steps or with none. */
	step: orderStep.nullable(),
	/** How many steps its section's reading order has; 0 with none. */
	steps: parsed(z.number(), parseSliceCount),
	/** The agent's note on its step, to be drawn as agent text. */
	note: parsed(z.string(), parseAgentMarkdown).nullable(),
	/** How the file changed, saying only what is in this part: "changed", "renamed from src/old.ts". */
	change: message,
	added: lineCount,
	removed: lineCount,
	/** What the change to the file itself stands for, when it is in this part: "made executable". */
	fileUnit: message.nullable(),
	/** A change to the file's mode or kind, when it is in this part: 100644 to 100755, "made executable". */
	modeChange: z
		.object({
			from: parsed(z.string(), parseFileMode),
			to: parsed(z.string(), parseFileMode),
			words: message
		})
		.nullable(),
	ignored: z.array(IgnoreReasonSchema),
	tally: TallySchema,
	/** How many rows its lines take when drawn, hidden lines aside. */
	rows: lineCount,
	/** Part 2 of 3. */
	position: parsed(z.number(), parsePartPosition),
	of: parsed(z.number(), parseSliceCount),
	/** The other groups the file's parts are in, each once, in reading order. */
	others: z.array(GroupKeySchema),
	/** Outside Ignored, when all its changes are tests or snapshots: which; null otherwise. */
	tests: z.enum(['test', 'snapshot']).nullable(),
	/** What the file holds: text, or no lines to show. */
	content: z.enum(['text', 'binary', 'submodule'])
});
export type PartView = z.output<typeof PartSchema>;

/** A file of the by-file view: every file once. */
export const FileSchema = z.object({
	path: escapedPath,
	/** How the whole file changed: "changed, renamed from src/old.ts". */
	change: message,
	added: lineCount,
	removed: lineCount,
	/** Its parts outside Ignored. */
	tally: TallySchema,
	/** Its changes in Ignored. */
	ignored: unitCount,
	/** Where its parts are, in reading order. */
	parts: z.array(GroupKeySchema)
});
export type FileView = z.output<typeof FileSchema>;

export const agentNoteId = parsed(z.number(), parseAgentNoteId);

/**
 * One agent note of the version shown (DESIGN 5): its label, its lines, the
 * agent's words, to be drawn as agent text, and whether it was dismissed. A
 * promoted note is not sent: it is a comment of the draft by then.
 */
export const AgentNoteSchema = z.strictObject({
	id: agentNoteId,
	label: z.enum(NOTE_LABELS),
	anchor: z.strictObject({
		path: escapedPath,
		side: z.enum(['old', 'new']),
		first: lineNumber,
		last: lineNumber
	}),
	text: parsed(z.string(), parseAgentMarkdown),
	dismissed: z.boolean()
});
export type AgentNoteView = z.output<typeof AgentNoteSchema>;

export const agentRequestId = parsed(z.number(), parseAgentRequestId);
export const side = z.enum(['old', 'new']);

/**
 * One of the reviewer's questions for the agent (DESIGN 7.2), on any version:
 * what it is about and in words, its status, the prompt to copy while it
 * waits, and the agent's answers, drawn as agent text, with the code each
 * pointed at as the daemon read it from the snapshot.
 */
export const AgentRequestSchema = z.strictObject({
	id: agentRequestId,
	version,
	anchor: z.discriminatedUnion('kind', [
		z.strictObject({
			kind: z.literal('lines'),
			path: escapedPath,
			side,
			first: lineNumber,
			last: lineNumber
		}),
		z.strictObject({ kind: z.literal('file'), path: escapedPath }),
		z.strictObject({
			kind: z.literal('section'),
			section: sectionId,
			title: parsed(z.string(), parseSectionTitle)
		})
	]),
	/** What it is about, in words: "After, lines 3–5", "the whole file". */
	about: message,
	question: z.string(),
	status: z.enum(['waiting', 'delivered', 'answered', 'cancelled']),
	promoted: z.boolean(),
	/** Whether it can be promoted into the draft: answered, and about lines. */
	promotable: z.boolean(),
	/** While no agent has answered it, the prompt "Copy as prompt" gives; null otherwise. */
	prompt: toCopy.nullable(),
	answers: z.array(
		z.strictObject({
			body: parsed(z.string(), parseAgentMarkdown),
			excerpts: z.array(
				z.strictObject({
					path: escapedPath,
					side,
					first: lineNumber,
					last: lineNumber,
					lines: z.array(parsed(z.string(), parseLineText)),
					/** How many lines of the range are not drawn. */
					more: z.number().int().min(0)
				})
			)
		})
	)
});
export type AgentRequestView = z.output<typeof AgentRequestSchema>;

export const threadId = parsed(z.number(), parseThreadId);
export const threadAnchor = z.strictObject({
	path: escapedPath,
	side,
	first: lineNumber,
	last: lineNumber
});

/**
 * A thread of an earlier review (DESIGN 6.3) as the version shown has it: its
 * status there, its lines there (null when they are gone), its messages,
 * each with the review it was finished in, and the code its first message
 * was on.
 */
export const EarlierThreadSchema = z.strictObject({
	id: threadId,
	kind: z.enum(['comment', 'flag']),
	status: z.enum(['open', 'changed', 'resolved']),
	at: threadAnchor.nullable(),
	messages: z.array(
		z.strictObject({
			review: parsed(z.number(), parseReviewNumber),
			kind: z.enum(['comment', 'flag']),
			version,
			anchor: threadAnchor,
			body: z.string(),
			writtenAt: timestamp
		})
	),
	quoted: z.array(parsed(z.string(), parseLineText))
});
export type EarlierThreadView = z.output<typeof EarlierThreadSchema>;

/** Where a cross-reference is read, and whether this page draws that place. */
const referencePlace = {
	path: escapedPath,
	home: PlaceSchema,
	/** False when this page does not draw that place, as the changes since a review may not. */
	shown: z.boolean()
};

/**
 * One of a section's cross-references (DESIGN 4.3), listed under "See also":
 * a file's lines, or the change to the file itself (`lines` null), with what
 * that change is (`itself`: "renamed from src/old.ts"), and the place they
 * are read in.
 */
export const CrossReferenceSchema = z.union([
	z.strictObject({
		...referencePlace,
		lines: z.strictObject({ side, first: lineNumber, last: lineNumber }),
		itself: z.null()
	}),
	z.strictObject({ ...referencePlace, lines: z.null(), itself: message })
]);
export type CrossReferenceView = z.output<typeof CrossReferenceSchema>;

export const writingToken = parsed(z.string(), parseWritingToken);
/** A piece of the agent's writing: what names its words, and whether the reviewer read them. */
const WritingReadSchema = z.object({ token: writingToken, read: z.boolean() });

/** GET /api/diffs/:id: a diff's page, without the code, which comes a part at a time. */
export const DiffPageSchema = z.object({
	now: timestamp,
	/**
	 * The finished review this page shows the Delve as of (DESIGN 6.4),
	 * read-only: its version, with the marks it copied; null for the Delve as it is.
	 */
	asOf: z
		.strictObject({ review: parsed(z.number(), parseReviewNumber), submittedAt: timestamp })
		.nullable(),
	/** The Delve's latest finished review, so the page offers its history; null before the first, and for a browser that may not read reviews. */
	latestReview: parsed(z.number(), parseReviewNumber).nullable(),
	/**
	 * Where the changes since can start (DESIGN 6.5), newest first: the
	 * earlier versions and, for a browser that may read reviews, the reviews
	 * finished on them, each with when. Empty as of a finished review and on a
	 * version older than the current one, which cannot be compared.
	 */
	sinceChoices: z.array(
		z.discriminatedUnion('kind', [
			z.strictObject({ kind: z.literal('version'), version, at: timestamp }),
			z.strictObject({
				kind: z.literal('review'),
				review: parsed(z.number(), parseReviewNumber),
				version,
				at: timestamp
			})
		])
	),
	summary: DiffSummarySchema,
	overview: parsed(z.string(), parseAgentMarkdown).nullable(),
	/** The overview as the reviewer has or has not read it; null when there is none. */
	overviewWriting: WritingReadSchema.nullable(),
	/** The agent's notes on this version, in the order they were added. */
	notes: z.array(AgentNoteSchema),
	/** How many of the agent's notes on this version were promoted into a review: they are not in `notes`. */
	notesPromoted: z.number().int().min(0),
	/** What to say of the notes left waiting on the version before that were not carried to this one; null when there are none. */
	earlierNotes: message.nullable(),
	/** The reviewer's questions for the agent, on every version, cancelled ones left out. */
	requests: z.array(AgentRequestSchema),
	/** Whether an agent is listening for this Delve's questions now (DESIGN 7.2). */
	agentConnected: z.boolean(),
	/**
	 * The threads of earlier reviews this version has, in the order they were
	 * started; null for a browser that may not read the reviews.
	 */
	threads: z.array(EarlierThreadSchema).nullable(),
	/**
	 * In the changes since a review (DESIGN 6.5): the earlier version they
	 * start from, and the finished review when they start from one, how the
	 * source moved, and every file of the comparison, the author's and those the
	 * base alone changed; null for the whole diff. The groups then hold only the
	 * parts with changes since, counted alone.
	 */
	comparison: z
		.object({
			from: version,
			review: parsed(z.number(), parseReviewNumber).nullable(),
			movement: z.lazy(() => MovementSchema),
			/** The base's name where the Delve knows it ("main"); null for "a newer base". */
			base: z.lazy(() => sinceBase),
			movementWords: message,
			files: z.array(z.lazy(() => SinceFileSchema))
		})
		.nullable(),
	/** Identifies the frame of this version and view for a conditional read. */
	frame: frameStamp,
	/** The sorting the reviewer saw when deciding to tick a slice or group. */
	sorting: frameStamp,
	/** The assignment generation used by part reads and search. */
	assignments: frameStamp,
	/** What the diff was opened from, to open it again. Never shown. */
	source,
	/** Files that could not be included, one sentence each. */
	leftOut: z.array(message),
	view: ViewSchema,
	/** The groups in reading order, each with its parts; empty ones left out, except sections. */
	groups: z.array(
		z.object({
			key: GroupKeySchema,
			/** A section's title, as the agent wrote it, for its Tests group too; null for the other groups. */
			title: parsed(z.string(), parseSectionTitle).nullable(),
			/**
			 * A section's summary, on the one group that shows it: its own or, with
			 * tests apart and no code of its own, its Tests group.
			 */
			summary: parsed(z.string(), parseAgentMarkdown).nullable(),
			/** What the agent says to look for in a section, shown with its summary; null where it says nothing. */
			lookFor: parsed(z.string(), parseLookFor).nullable(),
			/** The summary it shows with what to look for; null with neither. */
			writing: WritingReadSchema.nullable(),
			/** A section's cross-references, on the group that shows its summary; empty elsewhere. */
			references: z.array(CrossReferenceSchema),
			parts: z.array(PartSchema)
		})
	),
	/** Every file once, in path order. */
	files: z.array(FileSchema),
	/** Whether any change outside Ignored is a test or a snapshot, so tests can be shown apart. */
	hasTests: z.boolean(),
	/** Whether any section exists, to explain "Not sorted yet". */
	sorted: z.boolean(),
	/** What the update that made this version did, and when; null for a first version. */
	update: UpdateViewSchema.extend({ at: timestamp }).nullable()
});
export type DiffPage = z.output<typeof DiffPageSchema>;
/** A conditional read returns null when the frame is current. */
export const DiffRefreshSchema = DiffPageSchema.nullable();
export type DiffPageGroup = DiffPage['groups'][number];

/**
 * GET /api/diffs/:id?view=V&version=N: which view to give the page in, and of
 * which version: the newest, or the one a page shows, to bring its ticks up to
 * date with what another page marked.
 */
export const PageQuerySchema = z
	.object({
		view: ViewSchema.default('sections'),
		version: inQuery(parseRevisionNumber).optional(),
		/** The finished review to show the Delve as of, read-only; its version is the one shown. */
		review: inQuery(parseReviewNumber).optional(),
		since: frameStamp.optional(),
		/**
		 * The changes since a review or an earlier version (DESIGN 6.5): the frame
		 * of the current version with only what changed since, counted alone.
		 */
		compare: sinceStartText.optional()
	})
	.refine(
		(query) => query.since === undefined || query.version !== undefined,
		'Refreshing requires the version shown'
	)
	.refine(
		(query) => query.compare === undefined || query.review === undefined,
		'The changes since cannot be shown as of a finished review'
	);
export type PageQuery = z.input<typeof PageQuerySchema>;
