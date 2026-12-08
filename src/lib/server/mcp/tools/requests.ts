/**
 * The tools for the person's requests (DESIGN 7.2): `wait_for_requests`, and
 * `answer_request` with the excerpts its references name.
 */
import { z } from 'zod';
import { err, ok, type Result } from '#lib/core/result.ts';
import { describeForAgent } from '../agent-errors.ts';
import { renderWaited, renderAnswered } from '#lib/core/agent/requests-answer.ts';
import {
	MAX_REPLY_LENGTH,
	MAX_EXCERPTS,
	MAX_EXCERPT_LINES,
	type RequestExcerpt
} from '#lib/core/review/agent-request.ts';
import { parseAgentRequestId } from '#lib/core/agent-request-id.tiny.ts';
import { parseRevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { parseAgentMarkdown } from '#lib/core/agent-markdown.tiny.ts';
import { headingLine, quotedAgentText, counted } from '#lib/core/agent/answer.ts';
import type { LoadedReport, ReportService } from '../../reports/index.ts';
import { agentPathReadings, mayReadManyWays } from '#lib/core/path-bytes.ts';
import { parseLineNumber } from '#lib/core/line-number.tiny.ts';
import { sendAsWritten } from '#lib/core/diff/assign.ts';
import { sideInWords, bytesInWords } from '#lib/core/agent/file-answer.ts';
import { agentPath } from '#lib/core/diff/agent-text.ts';
import {
	tool,
	reportField,
	reportFor,
	headingOf,
	WRITING_EXPLAINED,
	PATHS_EXPLAINED,
	loadReport
} from './tool.ts';
import { linesWanted, meantPath, MAX_FILE_BYTES, unreadable } from './reading.ts';

// --- wait_for_requests ---------------------------------------------------------

/** The longest a wait lasts, in seconds: below the tool time limits of the usual clients. */
const MAX_WAIT_SECONDS = 45;

export const waitForRequests = tool({
	name: 'wait_for_requests',
	title: "Listen for the person's questions",
	description: [
		`Waits for the person reviewing in diff delver to ask you something: about lines, a file or a section, such as "Explain this" or "Show me related code". Returns at once with any requests waiting, now delivered to you, each with what it is about as get_file and get_diff label it; otherwise it waits up to "timeout" seconds (${String(MAX_WAIT_SECONDS)} at most, the default) and says nothing came. It also says when the diff was updated, when the person finished a review, and when they closed the Delve.`,
		"Call it only when the person asks you to listen for their questions, never on your own after sorting. Then call it again after each answer, until the person tells you to stop, it says they finished a review, or it says the Delve is closed: while a call is open, and for a short while after, the person's page says an agent is connected, and their questions come to you instead of having to be pasted. Answer each request with answer_request. When the person finishes a review, read it with get_review and act on it as they ask."
	].join('\n\n'),
	readOnly: false,
	example: '{ "report": "r_7f3a9c01" }',
	schema: z.strictObject({
		report: reportField,
		timeout: z
			.number()
			.int()
			.min(1)
			.max(MAX_WAIT_SECONDS)
			.optional()
			.describe(
				`How many seconds to wait for a request when none is waiting: 1 to ${String(MAX_WAIT_SECONDS)}, ${String(MAX_WAIT_SECONDS)} when left out.`
			)
	}),
	run: async (input, context) => {
		const page = await reportFor(context, input.report);
		if (!page.ok) return page;
		const seconds = input.timeout ?? MAX_WAIT_SECONDS;
		const waited = await context.service.waitForRequests(
			page.value.report.id,
			seconds * 1000,
			context.signal
		);
		if (!waited.ok) return err(describeForAgent(waited.error));
		return ok(
			renderWaited(
				{ ...headingOf(page.value), version: waited.value.updated ?? page.value.revision.number },
				{ ...waited.value, waited: seconds }
			)
		);
	}
});

// --- answer_request ------------------------------------------------------------

export const answerRequest = tool({
	name: 'answer_request',
	title: "Answer the person's question",
	description: [
		`Answers a request wait_for_requests gave you. "body" is your answer in Markdown, ${String(MAX_REPLY_LENGTH)} characters at most. Answer what was asked, directly, first. Point at code with "references", each a file and lines on one side, at most ${String(MAX_EXCERPTS)}: diff delver reads those lines from the report's snapshot and shows them under your answer as excerpts of up to ${String(MAX_EXCERPT_LINES)} lines, so never paste code into "body". Any file of either side can be named, not only changed ones.`,
		"Your answer is shown beside what the person asked about, marked as written by an agent. It is never part of their review unless they add it. Do not review the code for them, and do not describe code you have not read: read it first with get_file or get_diff. Sending the same answer again is harmless. A request can also reach you in a prompt the person pasted, which names it; answer it the same way. If you are listening for the person's questions, call wait_for_requests again.",
		WRITING_EXPLAINED
	].join('\n\n'),
	readOnly: false,
	example:
		'{ "request": 3, "body": "The expiry is checked in `isExpired`, which the session refresh calls.", "references": [{ "file": "src/auth/session.ts", "lines": "+40..+52" }] }',
	schema: z.strictObject({
		request: z
			.number()
			.int()
			.min(1)
			.describe('The request\'s number, from wait_for_requests ("Request 3, ...").'),
		version: z
			.number()
			.int()
			.min(1)
			.optional()
			.describe(
				'The version of the report you read the code at, from the first line of get_file or get_diff. Refused if the diff has been updated since, so your references point at the code you read. Left out, it is taken to be the version the person asked on, and refused in the same way once the diff has moved on from it.'
			),
		body: z
			.string()
			.max(MAX_REPLY_LENGTH * 2)
			.describe('Your answer, in Markdown. Refer to code by path and line; raw HTML is not shown.'),
		references: z
			.array(
				z.strictObject({
					file: z.string().max(4096).describe(`A file of the repository. ${PATHS_EXPLAINED}`),
					side: z
						.enum(['new', 'old'])
						.optional()
						.describe('"new" for the file after the change (the default), "old" for before it.'),
					lines: z
						.string()
						.max(40)
						.describe(
							'Which lines: "40..62", or as get_diff labels them, "+40..+62" or "-38..-45".'
						)
				})
			)
			.max(MAX_EXCERPTS)
			.optional()
			.describe('Code to show under your answer, by path and lines.')
	}),
	run: async (input, context) => {
		const id = parseAgentRequestId(input.request);
		if (!id.ok) return err('"request" is a request\'s number, 1 or more.');
		const owner = context.service.requestOwner(id.value);
		if (!owner.ok) return err(describeForAgent(owner.error));
		// References are read from the current version, which get_file and get_diff read: the
		// one the agent says it read, or, left out, the one the person asked on, while it is current.
		const now = context.service.summary(owner.value.report);
		if (!now.ok) return err(describeForAgent(now.error));
		const current = now.value.revision;
		const sent = input.version === undefined ? undefined : parseRevisionNumber(input.version);
		if (sent !== undefined && !sent.ok) return err('"version" must be a whole number, 1 or more.');
		const read = sent === undefined ? owner.value.version : sent.value;
		if (read !== current) {
			return err(
				`${sent === undefined ? `Request ${String(id.value)} was asked on version ${String(read)}` : `You sent "version": ${String(read)}`}, and report ${owner.value.report} is at version ${String(current)} now${read > current ? '' : ': the diff changed since'}. Nothing was saved. Read the code you point at again with get_file or get_diff, which read version ${String(current)}, then send answer_request again with "version": ${String(current)}.`
			);
		}
		const page = await loadReport(context, owner.value.report, current);
		if (!page.ok) return page;
		const body = parseAgentMarkdown(input.body);
		if (!body.ok || input.body.trim() === '') {
			return err('"body" must be your answer, a few sentences of Markdown.');
		}
		const excerpts: RequestExcerpt[] = [];
		const problems: string[] = [];
		for (const [at, reference] of (input.references ?? []).entries()) {
			const read = await excerptOf(context.service, page.value, reference);
			if (read.ok) excerpts.push(read.value);
			else problems.push(`Reference ${String(at)}: ${read.error}`);
		}
		if (problems.length > 0) {
			return err(
				`${headingLine(headingOf(page.value))}\nThe answer was not saved; nothing in this call was applied:\n${problems.map((p) => `- ${p}`).join('\n')}`
			);
		}
		const answered = context.service.answerRequest(
			id.value,
			page.value.revision.id,
			body.value,
			excerpts
		);
		if (!answered.ok) return err(describeForAgent(answered.error));
		return ok(
			renderAnswered(headingOf(page.value), {
				request: id.value,
				stored: answered.value.stored,
				excerpts: excerpts.length,
				answers: answered.value.answers
			})
		);
	}
});

/** The lines a reference names, read from the report's snapshot, or what is wrong with it. */
async function excerptOf(
	service: ReportService,
	page: LoadedReport,
	reference: { file: string; side?: 'new' | 'old' | undefined; lines: string }
): Promise<Result<RequestExcerpt, string>> {
	const range = linesWanted(reference.lines, reference.side);
	if (!range.ok) return range;
	const { side, first, last } = range.value;
	const readings = agentPathReadings(reference.file);
	if (readings.length === 0) {
		return err(`${quotedAgentText(reference.file, 120)} is not a path inside the repository.`);
	}
	const shownLast = parseLineNumber(Math.min(last, first + MAX_EXCERPT_LINES - 1));
	if (!shownLast.ok) return err('"lines" must run from a line to a later one.');
	const meant = await meantPath(service, page, side, reference.file, readings);
	switch (meant.kind) {
		case 'refused':
			return err(meant.text);
		case 'none': {
			const exactly = mayReadManyWays(reference.file) ? ` ${sendAsWritten(false)}` : '';
			return err(
				`${quotedAgentText(reference.file, 120)} is not in the repository on ${sideInWords(side)}. Check the path, or the side.${exactly}`
			);
		}
		case 'found':
			break;
	}
	const { path } = meant;
	const read = await service.snapshotLines(
		page.snapshot,
		side,
		path,
		first,
		shownLast.value,
		MAX_FILE_BYTES
	);
	if (!read.ok) {
		if (read.error.kind === 'FileTooLarge') {
			return err(
				`${agentPath(path)} is larger than the ${bytesInWords(read.error.limit)} diff delver reads.`
			);
		}
		return err(unreadable(path, read.error));
	}
	if (read.value.lines.length === 0) {
		return err(
			`${agentPath(path)} has ${counted(read.value.lineCount, 'line', 'lines')} on ${sideInWords(side)}, so line ${String(first)} is not there.`
		);
	}
	const end = parseLineNumber(Math.min(last, read.value.lineCount));
	return ok({
		path,
		side,
		first,
		last: end.ok ? end.value : first,
		lines: read.value.lines.map((l) => l.text)
	});
}
