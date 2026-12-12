/**
 * The words of Declarations changed (DESIGN 8.5, 8.7), the same on the page
 * and for the agent: each row's state, always a word ("Added", "Removed",
 * "Changed", "Signature changed", "Renamed from x", "Moved from x"), and its
 * header shortened in the language's own syntax: on one line, and, where
 * room is short, with its parameters shortened to `(…)`.
 */
import type { CodeHeader } from './code-header.tiny.ts';
import type { CodeName } from './code-name.tiny.ts';
import type { DeclarationRow, DeclarationState } from './declarations.ts';
import type { RangeSet } from '../range-set.ts';
import type { RepoPath } from '../repo-path.tiny.ts';

/** What the block's heading says: what it lists, never that it is complete. */
export const DECLARATIONS_HEADING = 'Declarations changed';

/** A row's state in words; `writePath` writes a file's path as the reader sees it. */
export function stateWords<P = RepoPath>(
	state: DeclarationState<P>,
	writePath: (path: P) => string
): string {
	switch (state.kind) {
		case 'added':
			return 'Added';
		case 'removed':
			return 'Removed';
		case 'changed':
			return 'Changed';
		case 'signature changed':
			return 'Signature changed';
		case 'renamed':
			return `Renamed from ${state.from}`;
		case 'moved': {
			const { from } = state;
			switch (from.kind) {
				case 'file':
					return `Moved from ${writePath(from.path)}`;
				case 'container':
					return `Moved from ${from.name}`;
				case 'top':
					return 'Moved from the top level';
			}
		}
	}
}

/** A header on one line, its white space each one space. */
export function oneLine(header: CodeHeader | string): string {
	return header.replace(/\s+/gu, ' ').trim();
}

/**
 * A header on one line with its parameters, the first brackets after its
 * name, shortened to `(…)`; one with no parameters is left as it is.
 */
export function shortParameters(header: CodeHeader | string, name: CodeName | string): string {
	const line = oneLine(header);
	const at = line.indexOf(name);
	const open = line.indexOf('(', at < 0 ? 0 : at + name.length);
	if (open < 0) return line;
	let depth = 0;
	for (let i = open; i < line.length; i += 1) {
		const c = line.charAt(i);
		if (c === '(') depth += 1;
		else if (c === ')') {
			depth -= 1;
			if (depth === 0) {
				return i === open + 1 ? line : `${line.slice(0, open)}(…)${line.slice(i + 1)}`;
			}
		}
	}
	return line;
}

/** The longest header the agent is given, past which it is cut short with "…". */
const LONGEST_AGENT_HEADER = 240;

/** Change lines as assign takes them: "+40..+62,-38". */
function labels(lines: DeclarationRow['touched']): readonly string[] {
	const side = (set: RangeSet, sign: string): string[] =>
		set.intervals.map(({ first, last }) =>
			first === last ? `${sign}${String(first)}` : `${sign}${String(first)}..${sign}${String(last)}`
		);
	return [...side(lines.new, '+'), ...side(lines.old, '-')];
}

/** The longest the change lines of a row are, past which they end at a comma with "and more". */
const LONGEST_AGENT_LABELS = 200;

/** Change lines joined with commas, whole, ending with "and more" past `most` characters. */
function labelWords(all: readonly string[], most: number): string {
	let out = '';
	for (const [i, label] of all.entries()) {
		const next = out === '' ? label : `${out},${label}`;
		if (next.length > most && i > 0) return `${out}, and more`;
		out = next;
	}
	return out;
}

/** Text cut short with "…" to at most `most` characters. */
function within(text: string, most: number): string {
	if (text.length <= most) return text;
	return most < 1 ? '' : `${text.slice(0, Math.floor(most) - 1)}…`;
}

/**
 * The line a file starts with, for an agent, when its declarations changed
 * are not given: not read yet, or its code could not be read.
 */
export function agentDeclarationsMissing(why: 'not read yet' | 'unreadable'): readonly string[] {
	switch (why) {
		case 'not read yet':
			return [
				`${DECLARATIONS_HEADING}: not read yet; call get_diff again in a moment to have them.`
			];
		case 'unreadable':
			return [
				`${DECLARATIONS_HEADING}: none listed, since diff delver could not read this file's code.`
			];
		default: {
			const never: never = why;
			return never;
		}
	}
}

/** The most rows of a file `get_diff` lists; the rest are counted. */
export const MOST_AGENT_ROWS = 40;
/** The longest a row's line is for the agent, past which it is cut short with "…". */
const LONGEST_AGENT_ROW = 500;

/**
 * The lines `get_diff` starts a file with (DESIGN 7.1, 8.7): its declarations
 * changed, one line each, with its state, its header on one line, what holds
 * it, and its change lines as assign takes them; none for a file with no rows.
 * At most `MOST_AGENT_ROWS`, each at most `LONGEST_AGENT_ROW` characters, so
 * they always fit on a page with room to spare; the rest are counted.
 */
export function agentDeclarationLines(
	rows: readonly DeclarationRow[],
	writePath: (path: RepoPath) => string
): readonly string[] {
	if (rows.length === 0) return [];
	const listed = rows.slice(0, MOST_AGENT_ROWS).map((row) => {
		// The change lines, which the agent passes to assign, are never cut inside a label.
		const lines = ` (${labelWords(labels(row.touched), LONGEST_AGENT_LABELS)})`;
		const state = within(stateWords(row.state, writePath), LONGEST_AGENT_HEADER);
		const start = `- ${state}: `;
		// What is left is shared out: the header first, then the old header, then what holds it.
		let room = LONGEST_AGENT_ROW - start.length - lines.length;
		const header = within(
			oneLine(row.header),
			Math.min(LONGEST_AGENT_HEADER, Math.floor(Math.max(room / 2, room - 40)))
		);
		room -= header.length;
		const old = row.state.kind === 'signature changed' ? oneLine(row.state.old) : undefined;
		const was =
			old === undefined
				? ''
				: `; was: ${within(old, Math.min(LONGEST_AGENT_HEADER, Math.floor((room - 7) * 0.6)))}`;
		room -= was.length;
		const holder =
			row.containers.length === 0
				? ''
				: within(`, in ${row.containers.map((c) => `${c.kind} ${c.name}`).join(' > ')}`, room);
		return `${start}${header}${holder}${was}${lines}`;
	});
	const more = rows.length - listed.length;
	return [
		`${DECLARATIONS_HEADING} (found by diff delver from the code; not every change is a declaration):`,
		...listed,
		...(more > 0
			? [`- and ${String(more)} more, not listed here: the diff below shows their lines.`]
			: [])
	];
}
