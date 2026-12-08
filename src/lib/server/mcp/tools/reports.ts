/** The tools that open a report and list them: `create_report` and `list_reports`. */
import { z } from 'zod';
import { err, type Result, ok } from '#lib/core/result.ts';
import { describeForAgent } from '../agent-errors.ts';
import { visibleText } from '#lib/core/hidden-characters.ts';
import { parseSourceSpec, describeInvalidSource } from '#lib/core/sources/source-spec.ts';
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import type { OpenOutcome, LoadedReport } from '../../reports/index.ts';
import {
	sentencesListed,
	headingLine,
	changes,
	grouped,
	namesListed,
	listedPath,
	PAGE_LENGTH,
	counted
} from '#lib/core/agent/answer.ts';
import { formatGitSourceSpec } from '#lib/core/sources/git-source-spec.ts';
import { describeUpdate } from '#lib/core/update/update-summary.ts';
import { coverage } from '#lib/core/diff/coverage.ts';
import { describeDiffSize } from '#lib/core/reports/diff-size.ts';
import { jsonQuoted } from '#lib/core/json-quoted.ts';
import { fileAssignment } from '#lib/core/diff/state.ts';
import { ignoreRuleName } from '#lib/core/diff/path-rules.ts';
import { tool, type ToolContext, loadReport, headingOf } from './tool.ts';

// --- create_report -------------------------------------------------------------

export const createReport = tool({
	name: 'create_report',
	title: 'Open a diff for review',
	description: [
		'Start here. Opens a diff of the git repository you were started in as a report that a person reviews in their browser, and that you sort into sections for them: diff delver reads the diff itself, and you only label it. It opens no other repository: for another, the person starts you there, or runs diff-delver there themselves.',
		'"source" says which diff: "working-tree" (every uncommitted change, untracked files included), "staged", a commit such as "HEAD" or "abc1234", or a range such as "main...feature-x" (the branch compared with where it left main). Leave it out to get what the person would most likely review: the uncommitted changes if there are any, otherwise the branch compared with the main branch; when several are likely, the answer lists them and you call again with one.',
		'Calling it again for the same source returns the same report, brought up to date with the files as they are now, so it is safe to repeat; a source whose last report was closed gets a new one.',
		"The answer gives the report id, an address to give the person, the diff's size and what was ignored automatically (lockfiles, generated and vendored files). Next, call get_manifest with the report id."
	].join('\n\n'),
	readOnly: false,
	example: '{ "source": "working-tree" }',
	notTaken: {
		directory:
			'create_report opens only the repository you were started in, and takes no folder. For another repository, tell the person: they can start you in that repository, or run diff-delver there themselves.'
	},
	schema: z.strictObject({
		source: z
			.string()
			.max(500)
			.optional()
			.describe(
				'Which diff: "working-tree", "staged", a commit ("HEAD", "abc1234"), a range ("main...feature-x") or a GitHub pull request by its address ("https://github.com/owner/repo/pull/123"), which must be of the repository you were started in. Leave it out for the most likely one.'
			)
	}),
	run: async (input, context) => {
		const directory = directoryFor(context);
		if (!directory.ok) return directory;
		if (input.source === undefined) {
			const started = await context.service.start(directory.value);
			if (!started.ok) return err(describeForAgent(started.error));
			const outcome = started.value;
			switch (outcome.kind) {
				case 'opened':
					return opened(outcome.opened, context);
				case 'choose':
					return err(
						[
							`Several diffs could be reviewed in ${visibleText(outcome.repository)}, so none was opened. Call create_report again with one of these as "source":`,
							...outcome.candidates.map(
								(c) => `- ${sourceText(c.spec)}: ${visibleText(c.description)}`
							),
							'Ask the person which they mean if their request does not say.'
						].join('\n')
					);
				case 'nothing':
					return err(
						[
							`Nothing to review: ${visibleText(outcome.reason)}`,
							...(outcome.candidates.length > 0
								? [
										'These could be opened instead, as "source":',
										...outcome.candidates.map(
											(c) => `- ${sourceText(c.spec)}: ${visibleText(c.description)}`
										)
									]
								: [])
						].join('\n')
					);
				case 'failed':
					return err(
						[
							`${sourceText(outcome.tried.spec)} (${visibleText(outcome.tried.description)}) could not be opened: ${describeForAgent(outcome.problem)}`,
							...outcome.others.map((c) => `- ${sourceText(c.spec)}: ${visibleText(c.description)}`)
						].join('\n')
					);
			}
		}
		const spec = parseSourceSpec(input.source);
		if (!spec.ok) {
			return err(`${describeInvalidSource(spec.error)} Or leave "source" out.`);
		}
		const result = await context.service.open(directory.value, spec.value);
		if (!result.ok) return err(describeForAgent(result.error));
		return opened(result.value, context);
	}
});

/**
 * The folder `create_report` opens: the one the agent was started in, which
 * the shim names in its header and the agent cannot set. No argument names a
 * folder, because opening one runs git there with that repository's own
 * config, which can name commands git runs (a clean filter, run by `git add`).
 */
function directoryFor(context: ToolContext): Result<AbsolutePath, string> {
	return context.directory === undefined
		? err(
				'diff delver was not told which folder you were started in, so it cannot open a repository. Start diff-delver mcp from a folder in the repository to review.'
			)
		: ok(context.directory);
}

async function opened(outcome: OpenOutcome, context: ToolContext): Promise<Result<string, string>> {
	switch (outcome.kind) {
		case 'nothing-to-review':
			return err(
				[
					`Nothing to review in ${visibleText(outcome.source)}: ${visibleText(outcome.reason)}`,
					...sentencesListed('Left out: ', outcome.leftOut),
					...(outcome.next === undefined
						? []
						: [
								`Its changes most likely went into ${visibleText(formatGitSourceSpec(outcome.next.spec))}: call create_report with "source": ${sourceText(outcome.next.spec)} to review them there.`
							])
				].join('\n')
			);
		case 'created':
		case 'resumed':
			break;
	}
	const report = outcome.report;
	const page = await loadReport(context, report.id);
	if (!page.ok) return page;
	const heading = headingOf(page.value);
	const address = context.entryAddress(`/diffs/${report.id}`);
	const out: string[] = [headingLine(heading)];
	switch (outcome.kind) {
		case 'created':
			out.push(
				`This is a new report.${outcome.closed === undefined ? '' : ` It replaces ${outcome.closed}, whose saved copy was gone.`}`
			);
			break;
		case 'resumed':
			out.push(
				outcome.update === undefined
					? 'This source already had this report open, and nothing has changed since its last version; nothing you sorted was lost.'
					: `This source already had this report open. Its files had changed, so it was brought up to date as version ${String(heading.version)}: ${describeUpdate(outcome.update)} What you sorted on unchanged lines is kept; new lines are not sorted yet.`
			);
			break;
	}
	const { diff, state } = page.value;
	const cover = coverage(diff, state);
	out.push(
		`${describeDiffSize(report.size)}: ${changes(diff.unitCount)}, ${grouped(cover.uncategorised.units)} not sorted yet.`
	);
	const autoIgnored = autoIgnoredFiles(page.value);
	if (autoIgnored.length > 0) {
		out.push(
			`Ignored automatically, so the person need not review them: ${namesListed(autoIgnored, 15)}. Leave them, or move them into a section with assign and "lines" if they need a look.`
		);
	}
	out.push(...sentencesListed('Left out of the diff: ', page.value.leftOut));
	const browser =
		outcome.kind === 'created' && context.browser === 'may-open'
			? await context.open(`/diffs/${report.id}`)
			: false;
	const giveIt = `Give the person this address to open it in their browser: ${address} (it opens the report once; call create_report again for a new one). It shows your sorting as you go.`;
	out.push(
		browser
			? `It is opening in the person's browser now. If they need it again, give them this address: ${address} (it opens the report once; call create_report again for a new one).`
			: outcome.kind === 'created' && context.browser === 'already-opened'
				? `It was not opened in the person's browser: diff delver opens one window for each session of an agent, and opened one for an earlier report. ${giveIt}`
				: giveIt
	);
	out.push(`Next: call get_manifest with "report": "${report.id}".`);
	return ok(out.join('\n'));
}

/** A source as the agent gives it back in "source": a JSON string. */
function sourceText(spec: Parameters<typeof formatGitSourceSpec>[0]): string {
	return jsonQuoted(formatGitSourceSpec(spec));
}

/** The files a rule or a pattern ignored, with why: "package-lock.json (Lockfile)". */
function autoIgnoredFiles(page: LoadedReport): readonly string[] {
	const out: string[] = [];
	for (const file of page.diff.files) {
		const a = fileAssignment(page.state, file);
		const runs = [
			...(a.file === undefined ? [] : [a.file]),
			...a.old.segments.map((s) => s.value),
			...a.new.segments.map((s) => s.value)
		];
		const by = runs.map((r) => r.bucket).find((b) => b.kind === 'ignored' && b.by.kind !== 'agent');
		if (by?.kind !== 'ignored') continue;
		switch (by.by.kind) {
			case 'rule':
				out.push(`${listedPath(file.file.path)} (${ignoreRuleName(by.by.rule)})`);
				break;
			case 'pattern':
				out.push(`${listedPath(file.file.path)} (project pattern ${by.by.pattern})`);
				break;
			case 'agent':
				break;
		}
	}
	return out;
}

// --- list_reports --------------------------------------------------------------

/** The most reports one answer lists. */
const MAX_REPORTS_LISTED = 50;

export const listReports = tool({
	name: 'list_reports',
	title: 'List reports',
	description:
		'Lists the reports diff delver has, most recently active first: their ids, sources, versions and how much is sorted. Use it to find a report to carry on with, for example after a restart. To open or resume the report for a source, call create_report instead: it returns the same report for the same source.',
	readOnly: true,
	example: '{}',
	schema: z.strictObject({
		include_closed: z
			.boolean()
			.optional()
			.describe('Also list closed reports, which can be read but not changed. Off by default.')
	}),
	run: (input, context) => Promise.resolve(listed(input.include_closed === true, context))
});

/** The reports, as list_reports answers. */
function listed(includeClosed: boolean, context: ToolContext): Result<string, string> {
	const reports = context.service.list();
	if (!reports.ok) return err(describeForAgent(reports.error));
	const wanted = reports.value.filter(
		(r) => r.kind === 'damaged' || r.state.kind === 'open' || includeClosed
	);
	if (wanted.length === 0) {
		return ok(
			includeClosed
				? 'There are no reports. Call create_report to make one.'
				: 'There are no open reports. Call create_report to make one, or list_reports with "include_closed": true for closed ones.'
		);
	}
	const all = wanted.slice(0, MAX_REPORTS_LISTED).map((r) => {
		if (r.kind === 'damaged') {
			return `- ${r.id ?? 'a report'} is damaged and cannot be read: ${r.problem}`;
		}
		const sorted = `${grouped(r.progress.uncategorised)} of ${changes(r.progress.counted + r.progress.ignored)} not sorted yet`;
		return `- ${r.id}: ${r.title} in ${r.repository}, ${r.state.kind}, version ${String(r.revision)}, ${describeDiffSize(r.size).toLowerCase()}; ${sorted}.`;
	});
	// As many as fit in a page, so the count of the rest and the next step are never cut.
	const lines: string[] = [];
	let length = 0;
	for (const line of all) {
		if (lines.length > 0 && length + line.length + 1 > PAGE_LENGTH) break;
		lines.push(line);
		length += line.length + 1;
	}
	const more = wanted.length - lines.length;
	return ok(
		[
			`${counted(wanted.length, 'report', 'reports')}, most recently active first:`,
			...lines,
			...(more > 0 ? [`… and ${grouped(more)} more, older.`] : []),
			'Read one with get_manifest and its id.'
		].join('\n')
	);
}
