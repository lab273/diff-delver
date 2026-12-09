/**
 * The words one text added and removed against another: a rewritten block of
 * a Markdown file (DESIGN 8.4), as GitHub's rich diff marks them in a changed
 * paragraph, and a rewritten line of code (DESIGN 8.3), as GitHub marks them
 * in a diff.
 *
 * Text is cut into tokens: runs of letters and digits, runs of white space,
 * and each other character alone, so a comma is never part of a word. Two
 * lists of tokens are compared with Myers' algorithm, and what it finds is
 * tidied so it reads as words, not confetti: white space alone between two
 * changes is taken into them, and within each change what was removed comes
 * before what was added.
 *
 * It gives up, and the block or line is drawn marked as a whole instead, when
 * either list is longer than `MOST_TOKENS`, or more than `MOST_STEPS` of
 * them changed, or when too little was kept, by one of two rules:
 *
 * - `prose`, for a block of Markdown: a block of more than a handful of words
 *   that kept less than half the words of its shorter side, as a paragraph
 *   rewritten, or kept none of them, as a paragraph that became a picture. A
 *   block that kept some words and only gained, or only lost, words is always
 *   marked.
 * - `code`, for a line: a line that kept less than half the words of its
 *   shorter side, or kept nothing but white space. A short line is not spared,
 *   as a short paragraph is: most lines of code are short, and two that share
 *   nothing, as in a block rewritten, would otherwise be marked word for word.
 */

/** The most tokens of a side compared. */
export const MOST_TOKENS = 3000;

/** The most tokens added and removed that are looked for, past which it gives up. */
const MOST_STEPS = 1000;

/** A block of prose of at most this many words, both sides together, is always compared. */
const FEW_WORDS = 8;

/** One step from the tokens before to the tokens after, by their indexes. */
export type WordStep =
	| { readonly kind: 'same'; readonly old: number; readonly new: number }
	| { readonly kind: 'removed'; readonly old: number }
	| { readonly kind: 'added'; readonly new: number };

const TOKEN = /[\p{L}\p{N}\p{M}_]+|\s+|[^\p{L}\p{N}\p{M}_\s]/gu;

/** A text cut into tokens, which put end to end are the text. */
export function wordTokens(text: string): string[] {
	return text.match(TOKEN) ?? [];
}

function isWord(token: string): boolean {
	return /[\p{L}\p{N}]/u.test(token);
}

function isSpace(token: string): boolean {
	return token.trim() === '';
}

/**
 * The shortest edit from one list to the other, by Myers' algorithm, with
 * at most `most` steps that are not the same; undefined past that.
 */
function myers(
	before: readonly string[],
	after: readonly string[],
	most: number
): WordStep[] | undefined {
	const n = before.length;
	const m = after.length;
	const offset = most + 1;
	const reach = new Array<number>(2 * offset + 1).fill(0);
	/** At each step d, how far each diagonal from -d to d had reached before it, by k + d. */
	const trace: number[][] = [];
	for (let d = 0; d <= most; d += 1) {
		trace.push(reach.slice(offset - d, offset + d + 1));
		for (let k = -d; k <= d; k += 2) {
			const down =
				k === -d || (k !== d && (reach[offset + k - 1] ?? 0) < (reach[offset + k + 1] ?? 0));
			let x = down ? (reach[offset + k + 1] ?? 0) : (reach[offset + k - 1] ?? 0) + 1;
			let y = x - k;
			while (x < n && y < m && before[x] === after[y]) {
				x += 1;
				y += 1;
			}
			reach[offset + k] = x;
			if (x >= n && y >= m) return backtrack(trace, d, n, m);
		}
	}
	return undefined;
}

function backtrack(
	trace: readonly (readonly number[])[],
	last: number,
	n: number,
	m: number
): WordStep[] {
	const steps: WordStep[] = [];
	let x = n;
	let y = m;
	for (let d = last; d > 0; d -= 1) {
		const row = trace[d] ?? [];
		const reached = (k: number): number => row[k + d] ?? 0;
		const k = x - y;
		const down = k === -d || (k !== d && reached(k - 1) < reached(k + 1));
		const previousK = down ? k + 1 : k - 1;
		const previousX = reached(previousK);
		const previousY = previousX - previousK;
		while (x > previousX && y > previousY) {
			x -= 1;
			y -= 1;
			steps.push({ kind: 'same', old: x, new: y });
		}
		if (down) {
			y -= 1;
			steps.push({ kind: 'added', new: y });
		} else {
			x -= 1;
			steps.push({ kind: 'removed', old: x });
		}
	}
	while (x > 0 && y > 0) {
		x -= 1;
		y -= 1;
		steps.push({ kind: 'same', old: x, new: y });
	}
	return steps.reverse();
}

/**
 * Takes white space alone between two changes into them, and puts what was
 * removed before what was added within each change.
 */
function tidied(steps: readonly WordStep[], before: readonly string[]): WordStep[] {
	const out: WordStep[] = [];
	let at = 0;
	while (at < steps.length) {
		const step = steps[at];
		if (step === undefined) break;
		if (step.kind === 'same') {
			out.push(step);
			at += 1;
			continue;
		}
		// A change: its steps, and white space between it and the next change.
		const removed: WordStep[] = [];
		const added: WordStep[] = [];
		while (at < steps.length) {
			const next = steps[at];
			if (next === undefined) break;
			if (next.kind === 'removed') removed.push(next);
			else if (next.kind === 'added') added.push(next);
			else {
				let end = at;
				while (end < steps.length) {
					const same = steps[end];
					if (same?.kind !== 'same' || !isSpace(before[same.old] ?? '')) break;
					end += 1;
				}
				const after = steps[end];
				if (end === at || after === undefined || after.kind === 'same') break;
				for (const same of steps.slice(at, end)) {
					if (same.kind !== 'same') continue;
					removed.push({ kind: 'removed', old: same.old });
					added.push({ kind: 'added', new: same.new });
				}
				at = end;
				continue;
			}
			at += 1;
		}
		out.push(...removed, ...added);
	}
	return out;
}

/**
 * The steps from the tokens before to the tokens after, or undefined when
 * they are too many to compare or too little of the words is kept.
 */
export function wordDiff(
	before: readonly string[],
	after: readonly string[],
	rule: 'prose' | 'code'
): readonly WordStep[] | undefined {
	if (before.length > MOST_TOKENS || after.length > MOST_TOKENS) return undefined;
	const wordsBefore = before.filter(isWord).length;
	const wordsAfter = after.filter(isWord).length;
	// A line of code that keeps half the words of its shorter side keeps at
	// least that many tokens, so an edit longer than what is left is given up
	// anyway: looking no further spares the work on a long line rewritten.
	const mostForCode =
		before.length + after.length - 2 * Math.ceil(Math.min(wordsBefore, wordsAfter) / 2);
	const most = Math.min(
		before.length + after.length,
		MOST_STEPS,
		rule === 'code' ? mostForCode : MOST_STEPS
	);
	const steps = myers(before, after, most);
	if (steps === undefined) return undefined;
	const kept = steps.filter((s) => s.kind === 'same' && isWord(before[s.old] ?? '')).length;
	const fewer = Math.min(wordsBefore, wordsAfter);
	switch (rule) {
		case 'prose':
			if (wordsBefore + wordsAfter > FEW_WORDS && (kept === 0 || 2 * kept < fewer))
				return undefined;
			break;
		case 'code': {
			const keptAny = steps.some((s) => s.kind === 'same' && !isSpace(before[s.old] ?? ''));
			if (!keptAny || 2 * kept < fewer) return undefined;
			break;
		}
	}
	return tidied(steps, before);
}
