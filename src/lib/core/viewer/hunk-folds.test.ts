import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { groupKeyId, type GroupKey } from '../diff/slices.ts';
import { hunkIdAt } from '../hunk-id.tiny.ts';
import { lineNumberOf } from '../line-number.tiny.ts';
import { parseLineText, type LineText } from '../line-text.tiny.ts';
import { orderStepOf } from '../order-step.tiny.ts';
import { parseSectionId } from '../section-id.tiny.ts';
import { foldHunk, foldHunks } from './hunk-folds.ts';
import type { LineHome, PartBlock, ShownLine } from './part-lines.ts';
import { sideBySide } from './side-by-side.ts';
import { quietWhiteSpace } from './white-space.ts';

function section(name: string): GroupKey {
	const id = parseSectionId(name);
	if (!id.ok) throw new Error(name);
	return { kind: 'section', section: id.value };
}

function text(value: string): LineText {
	const parsed = parseLineText(value);
	if (!parsed.ok) throw new Error(value);
	return parsed.value;
}

const ALPHA = section('alpha');
const BETA = section('beta');

/**
 * A hunk from its lines in brief: `c` unchanged, `+` and `-` the part's own
 * changes, and `+a`, `-b`, the changes of section alpha or beta, `+a2` of
 * step 2 of alpha. Its first line is line 10 on both sides; `texts` gives
 * the text of lines by their place in it.
 */
function hunk(
	brief: readonly string[],
	texts: ReadonlyMap<number, string> = new Map()
): Extract<PartBlock, { kind: 'hunk' }> {
	let old = 10;
	let now = 10;
	const lines = brief.map((token, i): ShownLine => {
		const line = { text: text(texts.get(i) ?? `line ${String(i)}`), noNewlineAtEnd: false };
		if (token === 'c') {
			const context: ShownLine = {
				kind: 'context',
				line: { ...line, kind: 'context', old: lineNumberOf(old), new: lineNumberOf(now) }
			};
			old += 1;
			now += 1;
			return context;
		}
		const [sign, place, step] = token;
		const home: LineHome =
			place === undefined
				? { kind: 'here', fresh: false }
				: {
						kind: 'elsewhere',
						group: place === 'a' ? ALPHA : BETA,
						step: step === undefined ? undefined : orderStepOf(Number(step))
					};
		if (sign === '+') {
			now += 1;
			return { kind: 'added', line: { ...line, kind: 'added', new: lineNumberOf(now - 1) }, home };
		}
		old += 1;
		return {
			kind: 'deleted',
			line: { ...line, kind: 'deleted', old: lineNumberOf(old - 1) },
			home
		};
	});
	return { kind: 'hunk', id: hunkIdAt(0), heading: text('function f()'), lines };
}

function token(line: ShownLine): string {
	if (line.kind === 'context') return 'c';
	const sign = line.kind === 'added' ? '+' : '-';
	if (line.home.kind === 'here') return sign;
	const place = line.home.group === ALPHA ? 'a' : 'b';
	return `${sign}${place}${line.home.step === undefined ? '' : String(line.home.step)}`;
}

/** Each block in brief: a hunk's or a fold's lines, or the hidden lines' spans. */
function brief(blocks: readonly PartBlock[]): readonly string[] {
	return blocks.map((b) => {
		switch (b.kind) {
			case 'hidden':
				return `hidden -${String(b.old.first)}..${String(b.old.last)} +${String(b.new.first)}..${String(b.new.last)}`;
			case 'hunk':
				return `hunk ${b.lines.map(token).join(' ')}`;
			case 'elsewhere':
				return `fold ${b.lines.map(token).join(' ')} in ${b.places
					.map((p) => `${groupKeyId(p.group)}${p.step === undefined ? '' : `#${String(p.step)}`}`)
					.join(', ')}${b.within ? '' : ' (whole hunk)'}`;
		}
	});
}

const fold = (tokens: string): readonly string[] => brief(foldHunk(hunk(tokens.split(' '))));

describe('folding a hunk that holds a part’s own changes', () => {
	it('keeps its own changes with three unchanged lines around each, and folds another place’s', () => {
		expect(fold('c c c + c c c c c +a c c c')).toEqual([
			'hunk c c c + c c c',
			'fold c c +a c c c in section:alpha'
		]);
	});

	it('draws in place a run of at most two of another place’s changes beside its own', () => {
		expect(fold('c + +a -b c c c c +a +a +a c')).toEqual([
			'hunk c + +a -b c c c',
			'fold c +a +a +a c in section:alpha'
		]);
		// Three are folded, though they touch the part's own.
		expect(fold('c + -a -a -a c')).toEqual(['hunk c +', 'fold -a -a -a c in section:alpha']);
		// Two with an unchanged line between them and the part's own are folded too.
		expect(fold('+ c -a -a c')).toEqual(['hunk + c', 'fold -a -a c in section:alpha']);
		// Before the part's own, as after.
		expect(fold('c -a +a + c')).toEqual(['hunk c -a +a + c']);
	});

	it('folds what lies between its own changes at both ends, naming each place once', () => {
		expect(fold('+ c c c c +a c -b c +a c c c c -')).toEqual([
			'hunk + c c c',
			'fold c +a c -b c +a c in section:alpha, section:beta',
			'hunk c c c -'
		]);
	});

	it('folds the other steps of a reading order, naming each step', () => {
		expect(fold('+ c c c c +a2 +a2 +a2 c')).toEqual([
			'hunk + c c c',
			'fold c +a2 +a2 +a2 c in section:alpha#2'
		]);
	});

	it('hides unchanged lines alone beyond those kept, numbered on both sides', () => {
		// The removed line puts the old side one ahead of the new.
		expect(fold('- c c c c c c c c +')).toEqual([
			'hunk - c c c',
			'hidden -14..15 +13..14',
			'hunk c c c +'
		]);
	});

	it('says the enclosing function with the first block drawn only', () => {
		const headings = (tokens: string) =>
			foldHunk(hunk(tokens.split(' '))).map((b) => (b.kind === 'hidden' ? '-' : b.heading));
		expect(headings('+ c c c c +a +a +a c c c c -')).toEqual(['function f()', '', '']);
		// A hunk that starts with a fold says it on the fold.
		expect(headings('c -a -a -a c c c c + c')).toEqual(['function f()', '']);
		// Unchanged lines hidden at its start pass it on to the first block drawn.
		expect(headings('c c c c c c c c +')).toEqual(['-', 'function f()']);
	});

	it('keeps a part’s own removed and added lines in one block only when another place’s run between them is short', () => {
		/** What is drawn beside the part's own removed lines, side by side. */
		const ownPairs = (brief: string): readonly (string | undefined)[] =>
			foldHunk(hunk(brief.split(' '))).flatMap((block) =>
				block.kind !== 'hunk'
					? []
					: sideBySide(block.lines, (l) =>
							l.kind === 'context' ? 'both' : l.kind === 'deleted' ? 'old' : 'new'
						)
							.filter((r) => r.old?.kind === 'deleted' && token(r.old) === '-')
							.map((r) => (r.new === undefined ? undefined : token(r.new)))
			);
		// Two of another place's lines between them: drawn in place, the part's lines in one
		// block.
		expect(fold('c -a -a - +a +a + c')).toEqual(['hunk c -a -a - +a +a + c']);
		// Three: folded, as the design says, though it parts them, and they are unpaired.
		expect(fold('- -a -a -a + c')).toEqual([
			'hunk -',
			'fold -a -a -a in section:alpha',
			'hunk + c'
		]);
		expect(ownPairs('c -a -a -a - +a +a +a + c')).toEqual([undefined]);
	});

	it('folds a hunk with none of the part’s own changes whole, as another place’s', () => {
		expect(fold('c c +a -b c')).toEqual([
			'fold c c +a -b c in section:alpha, section:beta (whole hunk)'
		]);
		// Unchanged lines alone are hidden.
		expect(fold('c c')).toEqual(['hidden -10..11 +10..11']);
	});

	it('makes unchanged lines hidden side by side one', () => {
		const before: PartBlock = {
			kind: 'hidden',
			old: { first: lineNumberOf(1), last: lineNumberOf(9) },
			new: { first: lineNumberOf(1), last: lineNumberOf(9) }
		};
		expect(brief(foldHunks([before, hunk('c c c c c +'.split(' '))]))).toEqual([
			'hidden -1..11 +1..11',
			'hunk c c c +'
		]);
	});

	it('keeps a change of white space alone in one block, unless the part’s own lies between', () => {
		const lines = '- + c c c c c -a +a c'.split(' ');
		const texts = new Map([
			[0, 'x'],
			[1, '  x'],
			[7, 'y'],
			[8, '\ty']
		]);
		const blocks = foldHunk(hunk(lines, texts));
		expect(brief(blocks)).toEqual(['hunk - + c c c', 'fold c c -a +a c in section:alpha']);
		const quieted = blocks.map((b) =>
			b.kind === 'hidden'
				? []
				: quietWhiteSpace(b.lines, (l) => ({
						kind: l.kind,
						text: l.line.text,
						group: l.kind === 'context' || l.home.kind === 'here' ? '' : 'other'
					})).map((q) => q.kind)
		);
		expect(quieted).toEqual([
			['quiet', 'line', 'line', 'line'],
			['line', 'line', 'quiet', 'line']
		]);
		// Git's order puts the part's own removed line between another place's pair.
		expect(fold('c -a -a -a - +a +a +a + c')).toEqual([
			'fold c -a -a -a in section:alpha',
			'hunk -',
			'fold +a +a +a in section:alpha',
			'hunk + c'
		]);
	});

	it('keeps every line once, in order, with no change of its own folded', () => {
		const tokens = fc.constantFrom('c', 'c', 'c', '+', '-', '+a', '-a', '+b', '+a2');
		fc.assert(
			fc.property(fc.array(tokens, { minLength: 1, maxLength: 30 }), (brief) => {
				const original = hunk(brief);
				const blocks = foldHunk(original);
				const lines: string[] = [];
				for (const block of blocks) {
					if (block.kind === 'hidden') {
						for (let n: number = block.new.first; n <= block.new.last; n += 1) lines.push(`c${n}`);
						expect(block.new.last - block.new.first).toBe(block.old.last - block.old.first);
						continue;
					}
					for (const line of block.lines) {
						lines.push(line.kind === 'context' ? `c${line.line.new}` : token(line));
						if (block.kind === 'elsewhere') expect(token(line)).not.toMatch(/^[+-]$/);
					}
					if (block.kind === 'elsewhere') {
						expect(block.within).toBe(brief.some((t) => t === '+' || t === '-'));
						expect(block.lines.some((l) => l.kind !== 'context')).toBe(true);
					}
				}
				expect(lines).toEqual(
					original.lines.map((l) => (l.kind === 'context' ? `c${l.line.new}` : token(l)))
				);
			}),
			{ numRuns: 300 }
		);
	});
});
