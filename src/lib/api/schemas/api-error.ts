/** What every refused request answers with. */
import { z } from 'zod';
import { message } from './fields.ts';

/** What every refused request answers with: what happened and what to do next. */
export const ApiErrorBodySchema = z.object({
	error: z.object({
		/** The kind of error, such as `ReportNotFound`. */
		kind: z.string(),
		message
	})
});
export type ApiErrorBody = z.output<typeof ApiErrorBodySchema>;
