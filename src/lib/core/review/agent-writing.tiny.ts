import type { AgentMarkdown } from '../agent-markdown.tiny.ts';
import type { LookFor } from '../look-for.tiny.ts';
import type { Tiny } from '../tiny.ts';

/**
 * All the agent wrote at one place, as one text: what decides whether the
 * reviewer has read it (`summary-read.ts`). Never shown. A label: it is made
 * only from the agent's own texts, below.
 */
export type AgentWriting = Tiny<string, 'AgentWriting'>;

/** The overview, which is all there is at its place. */
export function overviewWriting(overview: AgentMarkdown): AgentWriting {
	return overview as string as AgentWriting;
}

/**
 * A section's summary and what to look for in it; undefined with neither. With
 * no `lookFor` it is the summary alone, as it was before sections had one;
 * adding or changing it makes another text.
 */
export function sectionWriting(
	summary: AgentMarkdown | null | undefined,
	lookFor: LookFor | null | undefined
): AgentWriting | undefined {
	if (lookFor === null || lookFor === undefined) {
		return summary === null || summary === undefined
			? undefined
			: (summary as string as AgentWriting);
	}
	// As JSON, so no two pairs are the same text.
	return JSON.stringify([summary ?? null, lookFor]) as AgentWriting;
}
