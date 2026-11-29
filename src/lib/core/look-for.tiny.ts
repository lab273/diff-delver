import {
	parseAgentMarkdown,
	type AgentMarkdown,
	type InvalidAgentMarkdown
} from './agent-markdown.tiny.ts';
import { err, ok, type Result } from './result.ts';

declare const lookFor: unique symbol;

/**
 * What to look for in a section (DESIGN 7.4), written by the agent where the
 * code is hard to judge by reading it in order: Markdown like its other text,
 * unsanitised, and short.
 */
export type LookFor = AgentMarkdown & { readonly [lookFor]: true };

export interface InvalidLookFor {
	readonly kind: 'InvalidLookFor';
	readonly value: string;
	readonly reason: InvalidAgentMarkdown['reason'];
}

/** The most characters (code points) it may have: one to four sentences, never an essay. */
export const MAX_LOOK_FOR_LENGTH = 1_000;

/** Accepts what `parseAgentMarkdown` does, up to the limit. */
export function parseLookFor(value: string): Result<LookFor, InvalidLookFor> {
	const text = parseAgentMarkdown(value);
	if (!text.ok) return err({ kind: 'InvalidLookFor', value, reason: text.error.reason });
	if (Array.from(value).length > MAX_LOOK_FOR_LENGTH) {
		return err({ kind: 'InvalidLookFor', value, reason: 'too-long' });
	}
	return ok(text.value as LookFor);
}
