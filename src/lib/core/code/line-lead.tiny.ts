import { err, ok, type Result } from '../result.ts';
import type { Tiny } from '../tiny.ts';

/**
 * What a line of a file has before something written on it, as white space:
 * its own tabs and spaces, so a header drawn on its own is indented as in its
 * file, a tab where the file has one.
 */
export type LineLead = Tiny<string, 'LineLead'>;

export interface InvalidLineLead {
	readonly kind: 'InvalidLineLead';
	readonly value: string;
}

/** Accepts tabs and spaces only, none at all among them. */
export function parseLineLead(value: string): Result<LineLead, InvalidLineLead> {
	if (!/^[ \t]*$/u.test(value)) return err({ kind: 'InvalidLineLead', value });
	return ok(value as LineLead);
}

/** The text before something on its line, as a lead: its tabs kept, any other character a space. */
export function lineLeadOf(text: string): LineLead {
	return text.replace(/[^\t]/gu, ' ') as LineLead;
}

/** No lead: something written at the start of its line. */
export const NO_LEAD = '' as LineLead;
