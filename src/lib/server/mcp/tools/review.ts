/** The tool that gives a review the person finished: `get_review`. */
import { z } from 'zod';
import { type Result, err, ok } from '#lib/core/result.ts';
import { parseReportId } from '#lib/core/report-id.tiny.ts';
import {
	quotedAgentText,
	type ReportHeading,
	headingLine,
	counted
} from '#lib/core/agent/answer.ts';
import { describeForAgent } from '../agent-errors.ts';
import { parseReviewNumber } from '#lib/core/review-number.tiny.ts';
import { renderReviewAnswer } from '#lib/core/agent/review-answer.ts';
import { tool, reportField, type ToolContext, knownReports } from './tool.ts';

// --- get_review ----------------------------------------------------------------

export const getReview = tool({
	name: 'get_review',
	title: 'Read the review the person finished',
	description:
		'Gives a code review the person finished in diff delver, as the Markdown they copied: their overall review of the change, when they wrote one; each of their comments with its file, its lines and side ("new" is the file after the change, "old" before), the code it is on, and their words; and the lines they flagged to look at again, with any words they wrote. Call it when the person asks you to act on, address or read their review or their comments in diff delver. Leave out "review" for their latest; reviews are numbered 1, 2, 3 in the order they were finished. Only finished reviews can be read: comments the person is still writing stay private until they press "Finish and copy" on the report\'s page. If you do not know the report id, call list_reports first.',
	readOnly: true,
	example: '{ "report": "r_7f3a9c01" }',
	schema: z.strictObject({
		report: reportField,
		review: z
			.number()
			.int()
			.min(1)
			.optional()
			.describe(
				'Which review, by number: 1 is the first the person finished. Leave it out for the latest.'
			),
		part: z
			.number()
			.int()
			.min(1)
			.optional()
			.describe(
				'Leave it out for the start of the review. A long review comes in parts; the answer says when there is a next part and its number.'
			)
	}),
	run: (input, context) => Promise.resolve(reviewAnswer(input, context))
});

function reviewAnswer(
	input: { report: string; review?: number | undefined; part?: number | undefined },
	context: ToolContext
): Result<string, string> {
	const id = parseReportId(input.report);
	if (!id.ok) {
		return err(
			`${quotedAgentText(input.report, 64)} is not a report id. Ids look like "r_7f3a9c01": use the one create_report or list_reports gave.${knownReports(context.service)}`
		);
	}
	const summary = context.service.summary(id.value);
	if (!summary.ok) {
		return err(
			summary.error.kind === 'ReportNotFound'
				? `There is no report ${id.value}.${knownReports(context.service)}`
				: describeForAgent(summary.error)
		);
	}
	const heading: ReportHeading = {
		id: id.value,
		title: summary.value.title,
		repository: summary.value.repository,
		version: summary.value.revision
	};
	const number = input.review === undefined ? undefined : parseReviewNumber(input.review);
	if (number !== undefined && !number.ok) return err('"review" is a review\'s number: 1, 2, 3.');
	const latest = context.service.review(id.value);
	if (!latest.ok) return err(describeForAgent(latest.error));
	if (latest.value === undefined) {
		return ok(
			`${headingLine(heading)}\nThe person has not finished a review of this report yet. The comments they are writing stay private until they press "Finish and copy" on the report's page. Ask them to finish their review there, then call get_review again.`
		);
	}
	const review = number === undefined ? latest : context.service.review(id.value, number.value);
	if (!review.ok) {
		return err(
			review.error.kind === 'ReviewNotFound'
				? `${headingLine(heading)}\nThere is no review ${String(review.error.number)}: the person has finished ${counted(latest.value.number, 'review', 'reviews')}, numbered 1 to ${String(latest.value.number)}. Leave "review" out for the latest.`
				: describeForAgent(review.error)
		);
	}
	const read = review.value ?? latest.value;
	const answer = renderReviewAnswer(heading, read, latest.value.number, input.part);
	// Its delivery log counts a read from its start, not each further part of a long one.
	if (answer.ok && (input.part ?? 1) === 1) {
		context.service.noteHandover(id.value, read.number, 'agent');
	}
	return answer;
}
