/**
 * What every MCP tool shares: what a call runs with, the tool and its answer,
 * how a tool is made from its Zod schema, the fields many tools take, how to
 * write for the person (`WRITING_EXPLAINED`), and reading the report a call
 * names.
 */
import type { ReportService, LoadedReport } from '../../reports/index.ts';
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import type { BrowserAsk } from '#lib/core/cli/browser-offer.ts';
import { z } from 'zod';
import type { TextForAgent } from '#lib/core/text-for-agent.tiny.ts';
import { type Result, err, ok } from '#lib/core/result.ts';
import {
	boundedAnswer,
	type ReportHeading,
	namesListed,
	quotedAgentText
} from '#lib/core/agent/answer.ts';
import { describeInputProblems } from '../input-problems.ts';
import type { ManifestPullRequest } from '#lib/core/agent/manifest.ts';
import { parseReportId, type ReportId } from '#lib/core/report-id.tiny.ts';
import type { RevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { describeForAgent } from '../agent-errors.ts';
import { type CursorPosition, parsePageCursor } from '#lib/core/agent/page-cursor.tiny.ts';

/** What a tool call runs with: the daemon's service, and what the agent's side said about itself. */
export interface ToolContext {
	readonly service: ReportService;
	/** The folder the agent works in, as the stdio shim says; undefined when nothing said. */
	readonly directory: AbsolutePath | undefined;
	/** Whether a report `create_report` makes may open in the person's browser, or why not. */
	readonly browser: BrowserAsk;
	/**
	 * An address of a page of the daemon that lets a browser in once, within two
	 * minutes, to read and tick: what an answer may hold. It never lets its
	 * browser write the person's own drafts (DESIGN 9).
	 */
	readonly entryAddress: (page: string) => string;
	/**
	 * Opens a page of the daemon in the person's browser; whether the browser
	 * could be asked to. A tool names only the page: the address the daemon
	 * opens, which lets that window write the person's drafts, is made by the
	 * daemon and never comes back here, so no answer can hold it.
	 */
	readonly open: (page: string) => Promise<boolean>;
	/**
	 * Aborts once the call's HTTP request is gone, or the client cancelled it:
	 * a long wait then stops, and hands nothing over that nobody would read.
	 */
	readonly signal?: AbortSignal;
}

/** A tool as the server lists and calls it. */
export interface Tool {
	readonly name: string;
	readonly title: string;
	readonly description: string;
	readonly schema: z.ZodObject;
	/** Whether it only reads. Every tool is idempotent: calling it twice is calling it once. */
	readonly readOnly: boolean;
	/** The answer, or the refusal, in text for the agent. */
	readonly call: (args: unknown, context: ToolContext) => Promise<ToolAnswer>;
}

export interface ToolAnswer {
	readonly text: TextForAgent;
	/** Whether the call was refused or failed, so nothing it asked for was done. */
	readonly refused: boolean;
}

interface ToolDefinition<S extends z.ZodObject> {
	readonly name: string;
	readonly title: string;
	readonly description: string;
	readonly schema: S;
	readonly readOnly: boolean;
	/** One short example call, shown with a refusal of the arguments. */
	readonly example: string;
	/** Fields the tool does not take that an agent may still send, each with why, said when one is sent. */
	readonly notTaken?: Readonly<Record<string, string>>;
	readonly run: (input: z.output<S>, context: ToolContext) => Promise<Result<string, string>>;
}

export function tool<S extends z.ZodObject>(definition: ToolDefinition<S>): Tool {
	return {
		name: definition.name,
		title: definition.title,
		description: definition.description,
		schema: definition.schema,
		readOnly: definition.readOnly,
		call: async (args, context) => {
			const parsed = definition.schema.safeParse(args ?? {}, { reportInput: true });
			if (!parsed.success) {
				return {
					text: boundedAnswer(
						describeInputProblems(
							definition.name,
							definition.schema,
							parsed.error,
							definition.example,
							definition.notTaken
						)
					),
					refused: true
				};
			}
			const result = await definition.run(parsed.data, context);
			return result.ok
				? { text: boundedAnswer(result.value), refused: false }
				: { text: boundedAnswer(result.error), refused: true };
		}
	};
}

// --- Shared fields -------------------------------------------------------------

export const reportField = z
	.string()
	.max(64)
	.describe('The report id, such as "r_7f3a9c01", from create_report or list_reports.');

export const versionField = z
	.number()
	.int()
	.min(1)
	.describe(
		'The version of the report you read, from the first line of get_manifest, get_diff or get_coverage ("..., version 2."). A change is refused if the diff has been updated since, so you never sort lines you have not seen.'
	);

export const cursorField = z
	.string()
	.max(80)
	.describe(
		'Leave it out for the first page. For the next page, the cursor the previous answer gave, as it is.'
	);

export const PATHS_EXPLAINED =
	'Paths are as get_manifest writes them, relative to the repository root, such as "src/auth/session.ts". A path written there as a JSON string (because it holds odd characters, shown as \\xHH) is sent as written there, quotes included. What that string holds is taken too, unless it could also name another file; never the text between its quotes without them.';

export const LINES_EXPLAINED =
	'"lines" names change lines by the labels get_diff gives them: "+40..+62" is added lines 40 to 62 of the new file, "-38..-45" deleted lines 38 to 45 of the old file, "+40" one line; join ranges with commas: "+40..+62,-38..-45". A range takes only the changed lines inside it, so it may span unchanged ones. "file" names the change to the file itself (a rename, a mode change, or a change with no lines, such as a binary file): "lines": "file" or "file,+3..+9".';

/** How an agent writes for the person (DESIGN 7.4), for each tool that takes prose. */
export const WRITING_EXPLAINED =
	"Write as a technical writer would for a colleague: present tense, active voice, short sentences in plain words, the code's own names, only what you read. No praise, filler, first person or account of your own work.";

// --- Reading a report ----------------------------------------------------------

export function headingOf(page: LoadedReport): ReportHeading {
	return {
		id: page.report.id,
		title: page.summary.title,
		repository: page.summary.repository,
		version: page.revision.number
	};
}

/** The pull request a report follows, for the manifest; nothing for a git source. */
export function pullRequestOf(page: LoadedReport): { pullRequest?: ManifestPullRequest } {
	const { source } = page.report;
	if (source.kind !== 'github') return {};
	return {
		pullRequest: {
			ref: source.pullRequest,
			title: source.title,
			description: source.description
		}
	};
}

/** The reports an agent can be pointed at when it named one that is not there. */
export function knownReports(service: ReportService): string {
	const listed = service.list();
	if (!listed.ok) return '';
	const open = listed.value.flatMap((r) =>
		r.kind === 'report' && r.state.kind === 'open'
			? [`${r.id} (${r.title} in ${r.repository})`]
			: []
	);
	return open.length === 0
		? ' There are no open reports: call create_report to make one.'
		: ` Open reports: ${namesListed(open, 10)}.`;
}

export async function reportFor(
	context: ToolContext,
	text: string
): Promise<Result<LoadedReport, string>> {
	const id = parseReportId(text);
	if (!id.ok) {
		return err(
			`${quotedAgentText(text, 64)} is not a report id. Ids look like "r_7f3a9c01": use the one create_report or list_reports gave.${knownReports(context.service)}`
		);
	}
	return loadReport(context, id.value);
}

export async function loadReport(
	context: ToolContext,
	id: ReportId,
	version?: RevisionNumber
): Promise<Result<LoadedReport, string>> {
	const page = await context.service.load(id, version);
	if (page.ok) return page;
	if (page.error.kind === 'ReportNotFound') {
		return err(`There is no report ${id}.${knownReports(context.service)}`);
	}
	return err(describeForAgent(page.error));
}

export function cursorFor(
	text: string | undefined,
	fits: (position: CursorPosition) => boolean,
	page: LoadedReport,
	tool: string
): Result<CursorPosition | undefined, string> {
	if (text === undefined) return ok(undefined);
	const position = parsePageCursor(text);
	if (!position.ok) {
		return err(
			`${quotedAgentText(text, 80)} is not a cursor ${tool} gave. Leave "cursor" out to start from the first page, or copy the one the last answer gave, as it is.`
		);
	}
	if (position.value.version !== page.revision.number) {
		return err(
			`That cursor is for version ${String(position.value.version)}, and the report is at version ${String(page.revision.number)} now: the diff changed since your first page. Call ${tool} again without "cursor" to read the new version from the start.`
		);
	}
	if (!fits(position.value)) {
		return err(
			`That cursor does not fit this call: it was given for other arguments. Call ${tool} with the same arguments as the page that gave it, or leave "cursor" out to start again.`
		);
	}
	return ok(position.value);
}
