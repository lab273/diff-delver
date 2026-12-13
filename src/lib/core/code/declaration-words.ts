/**
 * The words of Declarations changed (DESIGN 8.5, 8.7), the same on the page
 * and for the agent: each row's state, always a word ("Added", "Removed",
 * "Changed", "Signature changed", "Renamed from x", "Moved from x", which
 * the page draws as the word on its chip and "from x" beside it), and its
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

/** The widest of the states' words, whose width the page gives every chip on a wide window. */
export const WIDEST_STATE = 'Signature changed';

/**
 * A row's state as the page draws it (DESIGN 8.7): its word on the chip, and
 * what a rename or a move was from, "from x", written beside it; `writePath`
 * writes a file's path as the reader sees it.
 */
export interface StateParts {
	readonly word: string;
	readonly from: string | undefined;
}

export function stateParts<P = RepoPath>(
	state: DeclarationState<P>,
	writePath: (path: P) => string
): StateParts {
	switch (state.kind) {
		case 'added':
			return { word: 'Added', from: undefined };
		case 'removed':
			return { word: 'Removed', from: undefined };
		case 'changed':
			return { word: 'Changed', from: undefined };
		case 'signature changed':
			return { word: WIDEST_STATE, from: undefined };
		case 'renamed':
			return { word: 'Renamed', from: `from ${state.from}` };
		case 'moved': {
			const { from } = state;
			switch (from.kind) {
				case 'file':
					return { word: 'Moved', from: `from ${writePath(from.path)}` };
				case 'container':
					return { word: 'Moved', from: `from ${from.name}` };
				case 'top':
					return { word: 'Moved', from: 'from the top level' };
			}
		}
	}
}

/** A row's state in words, with what it was from: as the agent reads it, and a screen reader hears it. */
export function stateWords<P = RepoPath>(
	state: DeclarationState<P>,
	writePath: (path: P) => string
): string {
	const { word, from } = stateParts(state, writePath);
	return from === undefined ? word : `${word} ${from}`;
}

/**
 * Text as shown, with where each of its characters came from in the header
 * it was made from: -1 for one put in, as a space joining lines or `…`.
 */
export interface ShownHeader {
	readonly text: string;
	readonly from: readonly number[];
}

/** A header as it is written, each character where it came from. */
export function asWritten(header: CodeHeader | string): ShownHeader {
	return { text: header, from: Array.from({ length: header.length }, (_, at) => at) };
}

/** A header on one line, its white space each one space, with where each character came from. */
export function oneLineFrom(header: CodeHeader | string): ShownHeader {
	let text = '';
	const from: number[] = [];
	let space = false;
	for (let at = 0; at < header.length; at += 1) {
		const c = header.charAt(at);
		if (/\s/u.test(c)) {
			space = true;
			continue;
		}
		if (space && text !== '') {
			text += ' ';
			from.push(-1);
		}
		space = false;
		text += c;
		from.push(at);
	}
	return { text, from };
}

/** A header on one line, its white space each one space. */
export function oneLine(header: CodeHeader | string): string {
	return oneLineFrom(header).text;
}

/**
 * A header on one line with its parameters, the first brackets after its
 * name, shortened to `(…)`, with where each character came from; one with
 * no parameters is left as it is.
 */
export function shortParametersFrom(
	header: CodeHeader | string,
	name: CodeName | string
): ShownHeader {
	const line = oneLineFrom(header);
	const { text } = line;
	const at = text.indexOf(name);
	const open = text.indexOf('(', at < 0 ? 0 : at + name.length);
	if (open < 0) return line;
	let depth = 0;
	for (let i = open; i < text.length; i += 1) {
		const c = text.charAt(i);
		if (c === '(') depth += 1;
		else if (c === ')') {
			depth -= 1;
			if (depth === 0) {
				if (i === open + 1) return line;
				return {
					text: `${text.slice(0, open)}(…)${text.slice(i + 1)}`,
					from: [
						...line.from.slice(0, open),
						line.from[open] ?? -1,
						-1,
						line.from[i] ?? -1,
						...line.from.slice(i + 1)
					]
				};
			}
		}
	}
	return line;
}

/**
 * A header on one line with its parameters, the first brackets after its
 * name, shortened to `(…)`; one with no parameters is left as it is.
 */
export function shortParameters(header: CodeHeader | string, name: CodeName | string): string {
	return shortParametersFrom(header, name).text;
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
