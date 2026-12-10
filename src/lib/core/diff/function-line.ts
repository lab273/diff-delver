/**
 * Whether git would say a line as a hunk's heading, its enclosing function.
 * git's default rule takes the nearest line above a hunk that starts with a
 * letter, `_` or `$`; diff delver reads diffs with no attributes and no diff
 * drivers (`server/git/read-diff.ts`), so that rule is the only one git uses.
 */
import type { LineText } from '../line-text.tiny.ts';

export function isFunctionLine(text: LineText): boolean {
	return /^[A-Za-z_$]/.test(text);
}
