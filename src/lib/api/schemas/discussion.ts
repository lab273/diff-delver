/** The public discussion of a pull request, separate from all local review state. */
import { z } from 'zod';
import { escapedPath, lineNumber, message, timestamp, version } from './fields.ts';

export const DiscussionSchema = z.strictObject({
	version,
	now: timestamp,
	more: z.boolean(),
	comments: z.array(
		z.strictObject({
			author: message,
			agent: z.enum(['Codex', 'Claude']).nullable(),
			body: message,
			at: timestamp,
			kind: z.enum(['Conversation', 'Review', 'Inline']),
			fragment: z.string().regex(/^#(?:issuecomment-|pullrequestreview-|discussion_r)[1-9]\d*$/),
			location: z
				.strictObject({
					path: escapedPath,
					side: z.enum(['old', 'new']).nullable(),
					first: lineNumber.nullable(),
					last: lineNumber.nullable(),
					current: z.boolean()
				})
				.nullable()
		})
	)
});
export type DiscussionView = z.output<typeof DiscussionSchema>;
