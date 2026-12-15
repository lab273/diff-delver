/**
 * The tools that sort a report: `set_overview`, `upsert_sections`, `assign`,
 * `get_coverage`, `set_reading_order` and `add_notes`.
 */
import { z } from 'zod';
import { parseAgentMarkdown } from '#lib/core/agent-markdown.tiny.ts';
import { err, ok } from '#lib/core/result.ts';
import { parseRevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { describeForAgent } from '../agent-errors.ts';
import { coverage } from '#lib/core/diff/coverage.ts';
import { headingLine, counted, changes, quotedAgentText } from '#lib/core/agent/answer.ts';
import { MAX_SECTIONS, MAX_REFERENCES } from '#lib/core/reports/section-requests.ts';
import { MAX_LOOK_FOR_LENGTH } from '#lib/core/look-for.tiny.ts';
import { unitSetSize, fileUnitSetSize } from '#lib/core/diff/unit-set.ts';
import { writtenOf, lookForOftenSaid } from '#lib/core/agent/sections-answer.ts';
import { MAX_ASSIGN_ITEMS, renderAssign } from '#lib/core/agent/assign-answer.ts';
import { renderCoverage } from '#lib/core/agent/coverage-answer.ts';
import { MAX_STEPS, MAX_STEP_NOTE_LENGTH } from '#lib/core/reports/reading-order.ts';
import { renderReadingOrderSet } from '#lib/core/agent/reading-order-answer.ts';
import {
	MAX_NOTES_PER_CALL,
	MAX_NOTES_PER_VERSION,
	MAX_NOTE_LENGTH,
	NOTE_LABELS
} from '#lib/core/review/agent-note.ts';
import { renderNotesAdded } from '#lib/core/agent/notes-answer.ts';
import {
	tool,
	WRITING_EXPLAINED,
	reportField,
	versionField,
	reportFor,
	headingOf,
	LINES_EXPLAINED,
	PATHS_EXPLAINED,
	loadReport
} from './tool.ts';
import { filesBesideDiff } from './reading.ts';

// --- set_overview --------------------------------------------------------------

export const setOverview = tool({
	name: 'set_overview',
	title: 'Write the overview',
	description: [
		'Writes the overview the person reads above the sections. Lead with what changed and why. Use a short paragraph for one focused change. For several distinct changes, follow the opening sentence with a blank line and Markdown bullets (- ), one change per bullet in reading order. Be concise and technical. Name relevant APIs, behaviours or constraints. Omit file paths and line numbers unless essential. Never paste code.',
		'Write it once the sections are clear. Calling it again replaces it. Stick to facts. Put tricky review details in look_for and suspected defects in add_notes. The overview is labelled as written by an agent.',
		WRITING_EXPLAINED
	].join('\n\n'),
	readOnly: false,
	example:
		'{ "report": "r_7f3a9c01", "version": 1, "markdown": "Sessions expire after 30 minutes without a request..." }',
	schema: z.strictObject({
		report: reportField,
		version: versionField,
		markdown: z.string().max(100_000).describe('The overview, in Markdown. Raw HTML is not shown.')
	}),
	run: async (input, context) => {
		const page = await reportFor(context, input.report);
		if (!page.ok) return page;
		const markdown = parseAgentMarkdown(input.markdown);
		if (!markdown.ok) {
			return err(
				markdown.error.reason === 'blank'
					? 'The overview is blank. Write what the change does and why, in a short paragraph or Markdown bullets.'
					: markdown.error.reason === 'too-long'
						? 'The overview is too long: keep it to what a reviewer reads before the sections, a short paragraph or a few bullets.'
						: 'The overview holds a lone UTF-16 surrogate, which cannot be stored or shown. Write it again as plain text.'
			);
		}
		const version = parseRevisionNumber(input.version);
		if (!version.ok) return err('"version" must be a whole number, 1 or more.');
		const saved = context.service.setOverview(page.value.report.id, version.value, markdown.value);
		if (!saved.ok) return err(describeForAgent(saved.error));
		const left = coverage(page.value.diff, page.value.state).uncategorised.units;
		return ok(
			[
				headingLine(headingOf(page.value)),
				`The overview is saved (${counted(Array.from(markdown.value).length, 'character', 'characters')}); the person sees it above the sections. Calling set_overview again replaces it.`,
				left === 0
					? 'Every change line is sorted. get_coverage says whether anything else is left to write.'
					: `${changes(left)} ${left === 1 ? 'is' : 'are'} not sorted yet: get_coverage lists them.`
			].join('\n')
		);
	}
});

// --- upsert_sections -----------------------------------------------------------

const sectionId = z
	.string()
	.max(64)
	.describe(
		'A short slug of lowercase letters and digits joined by "-", "_" or ".", such as "session-expiry". You choose it, and use it in assign.'
	);

export const upsertSections = tool({
	name: 'upsert_sections',
	title: 'Make, change, order and remove sections',
	description: [
		'Sections are the reading order you give the diff: each is one thing a reviewer can hold in their head, with a title and a Markdown summary of what its code does. Make them here before assigning lines to them with assign; plan them as the order a reviewer should read in, what to understand first.',
		`Each entry of "sections" names a section by "id": a new one needs a "title", and goes at the end of the reading order; an existing one keeps whatever the entry leaves out. "order", when given, is the whole new reading order. "remove" removes sections that hold no lines. A report has at most ${String(MAX_SECTIONS)} sections.`,
		`"references" are a section's cross-references: lines that live in another section and matter to this one, as a list of { "file", "lines" }. A changed line has one home; a cross-reference shows it from another section without moving it, and counts towards neither coverage nor ticks. Given, it replaces the section's list; left out, the list is kept. ${LINES_EXPLAINED}`,
		'All or nothing: if anything is wrong, nothing changes and the answer says what. Sending the same call again changes nothing more.',
		WRITING_EXPLAINED
	].join('\n\n'),
	readOnly: false,
	example:
		'{ "report": "r_7f3a9c01", "version": 1, "sections": [{ "id": "session-expiry", "title": "Sessions expire when idle", "summary": "..." }] }',
	schema: z.strictObject({
		report: reportField,
		version: versionField,
		sections: z
			.array(
				z.strictObject({
					id: sectionId,
					title: z
						.string()
						.max(200)
						.optional()
						.describe(
							'One line that states the change, with no full stop. Needed for a new section.'
						),
					summary: z
						.string()
						.max(100_000)
						.optional()
						.describe(
							`What the section's code does now and what changed, in one to three concise technical sentences of Markdown. No file or line citations needed. Omit advice, warnings and opinion. Raw HTML is not shown.`
						),
					look_for: z
						.string()
						.max(MAX_LOOK_FOR_LENGTH * 2)
						.optional()
						.describe(
							`Seldom needed. Only when this section is complex or tricky enough that reading it in order is not enough: why it is hard, and what the reviewer must know or check to judge it, in one to four sentences of Markdown with paths and lines, at most ${String(MAX_LOOK_FOR_LENGTH)} characters. Not a retelling, general advice or a suspected defect (use add_notes). Raw HTML is not shown. Left out, it is kept; "" removes it. Carried to the next version: check that it still holds.`
						),
					references: z
						.array(
							z.strictObject({
								file: z.string().max(4096).describe(`The file. ${PATHS_EXPLAINED}`),
								lines: z
									.string()
									.max(20_000)
									.describe('Change lines, such as "+40..+62,-38..-45", or "file".')
							})
						)
						.max(MAX_REFERENCES)
						.optional()
						.describe('The whole list of cross-references; [] clears it.')
				})
			)
			.max(MAX_SECTIONS)
			.describe('The sections to make or change; [] when only reordering or removing.'),
		order: z
			.array(z.string().max(64))
			.max(200)
			.optional()
			.describe('Every section id, in the new reading order.'),
		remove: z
			.array(z.string().max(64))
			.max(MAX_SECTIONS)
			.optional()
			.describe(
				'Ids of sections to remove. Only a section that holds no lines can be removed; move its lines first. One that is already gone is passed over.'
			)
	}),
	run: async (input, context) => {
		const page = await reportFor(context, input.report);
		if (!page.ok) return page;
		const version = parseRevisionNumber(input.version);
		if (!version.ok) return err('"version" must be a whole number, 1 or more.');
		const beside = await filesBesideDiff(
			context.service,
			page.value,
			input.sections.flatMap((s) => (s.references ?? []).map((r) => r.file))
		);
		if (!beside.ok) return beside;
		const saved = await context.service.upsertSections(
			page.value.report.id,
			version.value,
			input.sections.map((s) => ({
				id: s.id,
				...(s.title === undefined ? {} : { title: s.title }),
				...(s.summary === undefined ? {} : { summary: s.summary }),
				...(s.look_for === undefined ? {} : { lookFor: s.look_for }),
				...(s.references === undefined ? {} : { references: s.references })
			})),
			input.order,
			input.remove,
			beside.value
		);
		if (!saved.ok) return err(describeForAgent(saved.error));
		const after = await loadReport(context, page.value.report.id);
		if (!after.ok) return after;
		const cover = coverage(after.value.diff, after.value.state, {
			sections: after.value.sections.map((s) => s.id)
		});
		// A removal of a section that was already gone is a success, as when the call was sent twice.
		const before = new Set<string>(page.value.sections.map((s) => s.id));
		const removed = (input.remove ?? []).filter((id) => before.has(id));
		const gone = (input.remove ?? []).filter((id) => !before.has(id));
		const out = [
			headingLine(headingOf(after.value)),
			...(removed.length === 0 ? [] : [`Removed: ${removed.join(', ')}.`]),
			...(gone.length === 0
				? []
				: [
						`Already gone, so there was nothing to remove: ${gone.join(', ')}. That is what a call sent again finds.`
					]),
			`${counted(after.value.sections.length, 'section', 'sections')}, in reading order:`
		];
		for (const section of after.value.sections) {
			const refs = after.value.references.get(section.id);
			out.push(
				`- ${section.id}: ${quotedAgentText(section.title, 120)}, ${changes(cover.sections.get(section.id)?.units ?? 0)}${refs === undefined ? '' : `, ${changes(unitSetSize(refs))} cross-referenced`}${writtenOf(
					section
				)
					.map((w) => `, ${w}`)
					.join('')}`
			);
		}
		// Said to a call that gives one, not to every later one, such as one that only reorders.
		const gives = input.sections.some((s) => (s.look_for ?? '').trim() !== '');
		const often = gives ? lookForOftenSaid(after.value.sections) : undefined;
		if (often !== undefined) out.push(often);
		out.push(
			cover.uncategorised.units === 0
				? 'Every change line is sorted.'
				: `Next: put change lines into the sections with assign (${changes(cover.uncategorised.units)} not sorted yet).`
		);
		return ok(out.join('\n'));
	}
});

// --- assign --------------------------------------------------------------------

export const assignTool = tool({
	name: 'assign',
	title: 'Sort change lines into sections',
	description: [
		'Puts change lines into a section, or into "ignored" with a "reason" when they need no review (generated code, re-recorded fixtures), and can set their role: "code", "test" or "snapshot". Every change line is in exactly one place: a section, ignored, or not sorted yet; diff delver counts what is left, so nothing can be skipped unseen.',
		`Each item names what to sort: { "file" } for a whole file, { "glob" } for many files ("src/auth/**"), { "file", "hunks": ["h1", "h3"] }, or { "file", "lines" }. A whole file or a glob takes only what is not sorted yet, so it never undoes finer work: sort whole files first, then use "lines" for files split across sections. "lines" and "hunks" move exactly what they name, wherever it was. ${LINES_EXPLAINED} ${PATHS_EXPLAINED}`,
		'Put a test with the section it tests, with "role": "test". An item with a "role" and no "section" only sets the role.',
		'Items apply in order, each on its own: a refused item changes nothing and the others still apply. The answer says what each item took, why any took nothing or was refused, and how many change lines are not sorted yet. Sending the same items again is harmless. Next: get_coverage.'
	].join('\n\n'),
	readOnly: false,
	example:
		'{ "report": "r_7f3a9c01", "version": 1, "items": [{ "file": "src/auth/session.ts", "lines": "+40..+62,-38..-45", "section": "session-expiry" }, { "file": "src/auth/session.test.ts", "section": "session-expiry", "role": "test" }, { "glob": "fixtures/recorded/**", "section": "ignored", "reason": "Re-recorded HTTP fixtures" }] }',
	schema: z.strictObject({
		report: reportField,
		version: versionField,
		items: z
			.array(
				z.strictObject({
					file: z.string().max(4096).optional().describe('A changed file.'),
					glob: z
						.string()
						.max(1000)
						.optional()
						.describe('Changed files by pattern, instead of "file".'),
					hunks: z
						.array(z.string().max(16))
						.max(1000)
						.optional()
						.describe('Hunk ids of the file, as get_diff heads them: "h1".'),
					lines: z
						.string()
						.max(20_000)
						.optional()
						.describe('Change lines of the file: "+40..+62,-38..-45", or "file".'),
					section: z
						.string()
						.max(64)
						.optional()
						.describe('A section id made with upsert_sections, or "ignored".'),
					reason: z
						.string()
						.max(2_000)
						.optional()
						.describe('Why the lines need no review; needed with "section": "ignored".'),
					role: z.enum(['code', 'test', 'snapshot']).optional().describe('What the lines are.')
				})
			)
			.min(1)
			.max(MAX_ASSIGN_ITEMS)
			.describe('What to sort, in order.')
	}),
	run: async (input, context) => {
		const page = await reportFor(context, input.report);
		if (!page.ok) return page;
		const version = parseRevisionNumber(input.version);
		if (!version.ok) return err('"version" must be a whole number, 1 or more.');
		const requests = input.items.map((item) => ({
			...(item.file === undefined ? {} : { file: item.file }),
			...(item.glob === undefined ? {} : { glob: item.glob }),
			...(item.hunks === undefined ? {} : { hunks: item.hunks }),
			...(item.lines === undefined ? {} : { lines: item.lines }),
			...(item.section === undefined ? {} : { section: item.section }),
			...(item.reason === undefined ? {} : { reason: item.reason }),
			...(item.role === undefined ? {} : { role: item.role })
		}));
		const beside = await filesBesideDiff(
			context.service,
			page.value,
			input.items.map((item) => item.file)
		);
		if (!beside.ok) return beside;
		const outcome = await context.service.assign(
			page.value.report.id,
			version.value,
			requests,
			beside.value
		);
		if (!outcome.ok) return err(describeForAgent(outcome.error));
		const text = renderAssign({
			heading: headingOf(page.value),
			diff: page.value.diff,
			requests,
			outcome: outcome.value
		});
		return outcome.value.accepted.length === 0 ? err(text) : ok(text);
	}
});

// --- get_coverage --------------------------------------------------------------

export const getCoverage = tool({
	name: 'get_coverage',
	title: 'What is left to sort',
	description:
		'Says how much of the diff is sorted, and lists exactly what is not sorted yet, file by file with the "lines" value that names it, so you can assign it. Also warnings worth acting on: empty sections, sections too large to review in one sitting, a run of adjacent deleted and added lines split between sections, and test lines in no section. Call it after assign, and repeat until nothing is left; then it says what else to write (the overview, section summaries).',
	readOnly: true,
	example: '{ "report": "r_7f3a9c01" }',
	schema: z.strictObject({ report: reportField }),
	run: async (input, context) => {
		const page = await reportFor(context, input.report);
		if (!page.ok) return page;
		return ok(
			renderCoverage({
				heading: headingOf(page.value),
				diff: page.value.diff,
				state: page.value.state,
				sections: page.value.sections,
				overview: page.value.overview
			})
		);
	}
});

// --- set_reading_order ---------------------------------------------------------

export const setReadingOrder = tool({
	name: 'set_reading_order',
	title: 'Order the lines within a section',
	description: [
		'Gives one section a reading order, so the person reads its code in the order the code makes sense rather than by path: a definition before its first use, a type before the function that takes it, a change before its test. Without one, a section is read file by file in path order, which is often fine; order only the sections where it would read badly.',
		`"steps" lists the steps in reading order. Each step is { "file" } for the file's lines in the section, or { "file", "lines" } for some of them; each step is shown to the person as a part of its own, which they tick on its own, so a file may be split over several steps (its definition first, the code that uses it later). A step takes only the section's change lines that no earlier step took: { "file" } after a step with some of its lines takes the rest. Lines must already be in the section (assign them first); a step that would take none is refused. Lines no step names follow the steps, in path order, so nothing is left out. ${LINES_EXPLAINED} ${PATHS_EXPLAINED}`,
		`A step may have a "note": a sentence on what it holds and why it comes here, shown as written by an agent. Most steps need none; never describe the code line by line or judge it. At most ${String(MAX_STEPS)} steps, each note at most ${String(MAX_STEP_NOTE_LENGTH)} characters.`,
		'It replaces the section\'s whole order; "steps": [] goes back to path order. All or nothing: if any step is wrong, nothing changes and the answer says which and why. Sending the same call again changes nothing more. The order is carried to the next version with the lines it names. get_manifest lists each section\'s order.'
	].join('\n\n'),
	readOnly: false,
	example:
		'{ "report": "r_7f3a9c01", "version": 1, "section": "session-expiry", "steps": [{ "file": "src/auth/session.ts", "lines": "+10..+24", "note": "The new Expiry type, used by everything below." }, { "file": "src/auth/middleware.ts" }, { "file": "src/auth/session.ts" }, { "file": "src/auth/session.test.ts" }] }',
	schema: z.strictObject({
		report: reportField,
		version: versionField,
		section: z
			.string()
			.max(64)
			.describe('The id of the section to order, as upsert_sections made it.'),
		steps: z
			.array(
				z.strictObject({
					file: z.string().max(4096).describe('A changed file with lines in the section.'),
					lines: z
						.string()
						.max(20_000)
						.optional()
						.describe(
							'Change lines of the file, such as "+40..+62,-38..-45"; left out, its lines in the section that no earlier step took.'
						),
					note: z
						.string()
						.max(MAX_STEP_NOTE_LENGTH * 2)
						.optional()
						.describe(
							'What this step holds and why it comes here, in a sentence of Markdown. Raw HTML is not shown.'
						)
				})
			)
			.max(MAX_STEPS * 2)
			.describe('The steps in reading order; [] goes back to path order.')
	}),
	run: async (input, context) => {
		const page = await reportFor(context, input.report);
		if (!page.ok) return page;
		const version = parseRevisionNumber(input.version);
		if (!version.ok) return err('"version" must be a whole number, 1 or more.');
		const beside = await filesBesideDiff(
			context.service,
			page.value,
			input.steps.map((s) => s.file)
		);
		if (!beside.ok) return beside;
		const set = await context.service.setReadingOrder(
			page.value.report.id,
			version.value,
			input.section,
			input.steps.map((s) => ({
				file: s.file,
				...(s.lines === undefined ? {} : { lines: s.lines }),
				...(s.note === undefined ? {} : { note: s.note })
			})),
			beside.value
		);
		if (!set.ok) return err(describeForAgent(set.error));
		const after = await loadReport(context, page.value.report.id);
		if (!after.ok) return after;
		const section = after.value.sections.find((s) => s.id === input.section);
		if (section === undefined)
			return err(`There is no section ${quotedAgentText(input.section, 64)} any more.`);
		const steps = after.value.readingOrders.get(section.id) ?? [];
		const inSection =
			coverage(after.value.diff, after.value.state).sections.get(section.id)?.units ?? 0;
		const ordered = steps.reduce((n, step) => n + fileUnitSetSize(step.units), 0);
		return ok(
			renderReadingOrderSet(headingOf(after.value), section.id, steps, inSection - ordered)
		);
	}
});

// --- add_notes -----------------------------------------------------------------

export const addNotes = tool({
	name: 'add_notes',
	title: 'Point the reviewer at something specific',
	description: [
		'Adds notes for the person on lines of the diff: each points at something specific you noticed while sorting, with a label, "possible bug", "risk", "question" or "info", and a sentence or two of Markdown. The person reads the code and reviews it themselves; a note is a pointer, shown after their own reading, marked as written by an agent. They may dismiss it, or promote it into their review as a comment of their own; it never reaches the review otherwise.',
		'Add a note only where there is something specific to say about particular lines: a likely bug, a risk, a question the code leaves open. Do not summarise code (that is what section summaries are for), do not praise it, and do not add a note for every file. Say what is wrong or open and what in the code shows it; say plainly when you are not sure.',
		`Each note names a changed file and one range of lines on one side, as get_diff labels them: "+40..+46" or "-12". The range is narrowed to the change lines inside it, and must hold at least one. ${PATHS_EXPLAINED} At most ${String(MAX_NOTES_PER_CALL)} notes in a call and ${String(MAX_NOTES_PER_VERSION)} waiting on a version (those the person dismissed or promoted do not count); each note's text at most ${String(MAX_NOTE_LENGTH)} characters.`,
		'All or nothing: if any note is wrong, none is added and the answer says which and why. A note the version holds already is passed over, so sending the same call again is harmless. A note belongs to the version it was written on; when the diff is updated, it is carried to the new version, as the person left it, only while its lines and those beside them are unchanged. Write notes after sorting, beside the overview and the section summaries.',
		WRITING_EXPLAINED
	].join('\n\n'),
	readOnly: false,
	example:
		'{ "report": "r_7f3a9c01", "version": 1, "notes": [{ "label": "possible bug", "file": "src/auth/session.ts", "lines": "+52..+54", "text": "The expiry is compared in seconds here but set in milliseconds above (+41)." }] }',
	schema: z.strictObject({
		report: reportField,
		version: versionField,
		notes: z
			.array(
				z.strictObject({
					label: z.enum(NOTE_LABELS).describe('What the note is about.'),
					file: z.string().max(4096).describe('A changed file.'),
					lines: z
						.string()
						.max(100)
						.describe('One range of change lines on one side: "+40..+46", or "-12".'),
					text: z
						.string()
						.max(MAX_NOTE_LENGTH * 2)
						.describe(
							'What you noticed, in a sentence or two of Markdown. Refer to other code by path and line, never by pasting it. Raw HTML is not shown.'
						)
				})
			)
			.max(MAX_NOTES_PER_CALL)
			.describe('The notes to add; [] with "replace": true removes your earlier ones.'),
		replace: z
			.boolean()
			.optional()
			.describe(
				'true to remove your earlier notes on this version that the person has not dismissed or promoted, before adding these: for when you sort the diff again.'
			)
	}),
	run: async (input, context) => {
		const page = await reportFor(context, input.report);
		if (!page.ok) return page;
		const version = parseRevisionNumber(input.version);
		if (!version.ok) return err('"version" must be a whole number, 1 or more.');
		const replace = input.replace ?? false;
		if (input.notes.length === 0 && !replace) {
			return err(
				'"notes" is empty, so there is nothing to add. Send at least one note, or "replace": true with no notes to remove your earlier ones.'
			);
		}
		const beside = await filesBesideDiff(
			context.service,
			page.value,
			input.notes.map((n) => n.file)
		);
		if (!beside.ok) return beside;
		const added = await context.service.addNotes(
			page.value.report.id,
			version.value,
			input.notes,
			replace,
			beside.value
		);
		if (!added.ok) return err(describeForAgent(added.error));
		return ok(renderNotesAdded(headingOf(page.value), added.value));
	}
});
