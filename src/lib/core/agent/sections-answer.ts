/**
 * A section as `upsert_sections` and the manifest describe it beside its lines,
 * and the one thing an answer says when many sections say what to look for
 * (DESIGN 7.4): it is for code a reviewer could not judge by reading it in
 * order, so it is asked about, never refused.
 */
import { MAX_LOOK_FOR_LENGTH } from '../look-for.tiny.ts';
import type { Section } from '../reports/report.ts';
import { textForAgent, type TextForAgent } from '../text-for-agent.tiny.ts';
import { grouped, quotedAgentText } from './answer.ts';

/** What the agent has written of a section, as the end of its line: what is missing, and what it seldom has. */
export function writtenOf(section: Section): readonly string[] {
	return [
		...(section.summary === undefined ? ['no summary yet'] : []),
		...(section.lookFor === undefined ? [] : ['with what to look for'])
	];
}

/** The summaries and what to look for of every section take at most about this much of the manifest. */
export const WRITING_LISTED_LENGTH = 8_000;

/** At most this many characters of a summary are given; what to look for is given whole. */
const MAX_SUMMARY_LISTED = 600;

/** A section's summary and what to look for, quoted, each a line under its own in the manifest. */
export function writingLines(section: Section): readonly string[] {
	return [
		...(section.summary === undefined
			? []
			: [`    summary: ${quotedAgentText(section.summary, MAX_SUMMARY_LISTED)}`]),
		...(section.lookFor === undefined
			? []
			: [`    what to look for: ${quotedAgentText(section.lookFor, MAX_LOOK_FOR_LENGTH)}`])
	];
}

/** What to say when more than two sections, and more than a third of them, say what to look for. */
export function lookForOftenSaid(sections: readonly Section[]): TextForAgent | undefined {
	const having = sections.filter((s) => s.lookFor !== undefined).length;
	if (having <= 2 || having * 3 <= sections.length) return undefined;
	return textForAgent(
		`${grouped(having)} of ${grouped(sections.length)} sections say what to look for. It is for complex or tricky code only: remove it ("look_for": "") wherever the summary is enough.`
	);
}
