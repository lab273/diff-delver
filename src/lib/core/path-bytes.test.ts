import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { agentPath } from './diff/agent-text.ts';
import {
	agentPathReadings,
	choosePathReading,
	decodePathBytes,
	escapedRepoPath,
	hasOddBytes,
	repoPathBytes,
	repoPathFromBytes,
	resolveEscapedPath
} from './path-bytes.ts';
import { parseRepoPath, type RepoPath } from './repo-path.tiny.ts';
import { shownRepoPath } from './shown-path.tiny.ts';

const bytes = (...parts: readonly (string | number)[]): Uint8Array =>
	new Uint8Array(
		parts.flatMap((p) => (typeof p === 'number' ? [p] : [...new TextEncoder().encode(p)]))
	);

function repoPath(text: string): RepoPath {
	const parsed = parseRepoPath(text);
	if (!parsed.ok) throw new Error(`bad test path ${text}`);
	return parsed.value;
}

function pathOf(value: Uint8Array): RepoPath {
	const parsed = repoPathFromBytes(value);
	if (!parsed.ok) throw new Error('not a path');
	return parsed.value;
}

describe('paths from bytes', () => {
	it('keeps a valid UTF-8 path exactly as it is', () => {
		for (const text of [
			'\u{10080}\u{100FF}.txt',
			'\uFEFFbom.txt',
			'a.txt',
			'odd names/ünïcödé "quoted".txt',
			'tab\there',
			'caf\\xE9.txt'
		]) {
			expect(decodePathBytes(new TextEncoder().encode(text))).toBe(text);
		}
	});

	it('keeps paths that differ only in bytes that are not UTF-8 apart', () => {
		const e9 = pathOf(bytes('caf', 0xe9, '.txt'));
		const e8 = pathOf(bytes('caf', 0xe8, '.txt'));
		expect(e9).not.toBe(e8);
		expect(e9).not.toBe(pathOf(bytes('café.txt')));
	});

	it('does not take half of a real surrogate pair for an odd byte', () => {
		const astral = pathOf(bytes('\u{10080}', 0xe9));
		expect(escapedRepoPath(astral)).toBe('\u{10080}\\xE9');
		expect(repoPathBytes(astral)).toEqual(bytes('\u{10080}', 0xe9));
		expect(hasOddBytes(pathOf(bytes('\u{10080}')))).toBe(false);
	});

	it('gives the exact bytes back', () => {
		const odd = bytes('dir', 0xff, '/caf', 0xe9, '.txt');
		expect(repoPathBytes(pathOf(odd))).toEqual(odd);
	});

	it('escapes the odd bytes for display, and reads the escaped form back', () => {
		const odd = pathOf(bytes('a\\b/caf', 0xe9, '.txt'));
		expect(escapedRepoPath(odd)).toBe('a\\\\b/caf\\xE9.txt');
		expect(resolveEscapedPath('a\\\\b/caf\\xE9.txt')).toBe(odd);
		expect(resolveEscapedPath('a\\\\b/caf\\xe9.txt')).toBe(odd);
	});

	it('shows a path without backslashes or odd bytes unchanged', () => {
		for (const text of ['plain.txt', 'odd names/ünïcödé "quoted".txt', 'tab\there', '\u{10080}']) {
			expect(escapedRepoPath(repoPath(text))).toBe(text);
			expect(resolveEscapedPath(text)).toBe(text);
		}
	});

	it('escapes the backslashes of a valid path that has any, so it cannot pass for an odd one', () => {
		const literal = repoPath('caf\\xE9.txt');
		const odd = pathOf(bytes('caf', 0xe9, '.txt'));
		expect(escapedRepoPath(literal)).toBe('caf\\\\xE9.txt');
		expect(escapedRepoPath(odd)).toBe('caf\\xE9.txt');
		expect(resolveEscapedPath('caf\\\\xE9.txt')).toBe(literal);
		expect(resolveEscapedPath('caf\\xE9.txt')).toBe(odd);
	});

	it('takes text whose backslashes start no escape as the literal path', () => {
		// \x41 is ASCII, which is never escaped, and \q is no escape at all.
		expect(resolveEscapedPath('caf\\x41.txt')).toBe('caf\\x41.txt');
		expect(resolveEscapedPath('src\\app.ts')).toBe('src\\app.ts');
		expect(resolveEscapedPath('bad\\q\\xE9')).toBe('bad\\q\\xE9');
		expect(resolveEscapedPath('end\\')).toBe('end\\');
		// An escape a person is shown for a character that cannot be seen is read
		// as that character, as \xE9 is read as an odd byte: a name with such
		// text of its own is sent with its backslash doubled, as it is shown.
		expect(resolveEscapedPath('a\\u200Bb')).toBe('a\u200Bb');
		expect(resolveEscapedPath('a\\\\u200Bb')).toBe('a\\u200Bb');
	});

	it('reads escaped bytes that spell valid UTF-8 as that text, and refuses what is no path', () => {
		expect(resolveEscapedPath('caf\\xC3\\xA9.txt')).toBe('café.txt');
		expect(resolveEscapedPath('a/\\x2E')).toBe('a/\\x2E');
		expect(resolveEscapedPath('a//b')).toBeUndefined();
	});

	it('gives distinct paths distinct escaped forms, each read back to its path', () => {
		const unit = fc.constantFrom(
			'\\',
			'x',
			'X',
			'E',
			'e',
			'9',
			'8',
			'F',
			'a',
			'/',
			'é',
			'\uDC80',
			'\uDCE9',
			'\uDCFF',
			'\uDCC3'
		);
		const text = fc.array(unit, { minLength: 1, maxLength: 8 }).map((u) => u.join(''));
		// Many paths a run, so each run checks every pair of them.
		fc.assert(
			fc.property(fc.array(text, { maxLength: 60 }), (texts) => {
				const byForm = new Map<string, RepoPath>();
				for (const t of texts) {
					const parsed = parseRepoPath(t);
					if (!parsed.ok) continue;
					const path = parsed.value;
					const form = escapedRepoPath(path);
					expect(resolveEscapedPath(form)).toBe(path);
					expect(byForm.get(form) ?? path).toBe(path);
					byForm.set(form, path);
				}
			}),
			{ numRuns: 300 }
		);
	});

	it('treats overlong forms, encoded surrogates and stray bytes as odd bytes', () => {
		for (const odd of [
			bytes(0xc0, 0x80),
			bytes(0xed, 0xb3, 0xa9),
			bytes(0xf4, 0x90, 0x80, 0x80),
			bytes(0x80),
			bytes(0xe2, 0x82)
		]) {
			const decoded = decodePathBytes(odd);
			expect(Array.from(decoded).every((c) => (c.codePointAt(0) ?? 0) >= 0xdc80)).toBe(true);
			expect(repoPathBytes(pathOf(bytes('x', ...odd)))).toEqual(bytes('x', ...odd));
		}
	});

	it('round-trips any bytes, and decodes valid UTF-8 as the platform does', () => {
		const segmentBytes = fc
			.uint8Array({ minLength: 1, maxLength: 12 })
			.filter((b) => !b.includes(0) && !b.includes(0x2f))
			.filter((b) => !(b.length === 1 && b[0] === 0x2e))
			.filter((b) => !(b.length === 2 && b[0] === 0x2e && b[1] === 0x2e));
		fc.assert(
			fc.property(segmentBytes, (raw) => {
				const path = pathOf(raw);
				expect(repoPathBytes(path)).toEqual(raw);
				expect(resolveEscapedPath(escapedRepoPath(path))).toBe(path);
				if (!hasOddBytes(path) && !path.includes('\\')) expect(escapedRepoPath(path)).toBe(path);
				const strict = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
				let valid: string | undefined;
				try {
					valid = strict.decode(raw);
				} catch {
					valid = undefined;
				}
				if (valid !== undefined) expect(path).toBe(valid);
			}),
			{ numRuns: 1000 }
		);
	});
});

describe('the path an agent meant', () => {
	const one = repoPath('a\\b');
	const two = repoPath('a\\\\b');
	const chosen = (text: string, there: readonly RepoPath[]) =>
		choosePathReading(agentPathReadings(text), (p) => there.includes(p));

	it('reads a path with no backslash and no quote one way, as itself', () => {
		expect(agentPathReadings('src/app.ts')).toEqual([repoPath('src/app.ts')]);
		expect(agentPathReadings('a b/ünï.txt')).toEqual([repoPath('a b/ünï.txt')]);
		expect(agentPathReadings('../out')).toEqual([]);
	});

	it("reads the text between a JSON string's quotes both ways, and takes the one that is there", () => {
		// a\b is shown to an agent as "a\\\\b"; between the quotes that is a\\\\b, which
		// as an escaped form is a\\b, another path.
		expect(agentPath(one)).toBe('"a\\\\\\\\b"');
		const inner = 'a\\\\\\\\b';
		expect(agentPathReadings(inner)).toEqual([two, one]);
		expect(chosen(inner, [one])).toEqual({ kind: 'found', path: one });
		expect(chosen(inner, [two])).toEqual({ kind: 'found', path: two });
		expect(chosen(inner, [one, two])).toEqual({ kind: 'several', paths: [two, one] });
		expect(chosen(inner, [])).toEqual({ kind: 'none', readings: [two, one] });
		// Quoted, and as what the string holds, it is one path whichever are there.
		expect(chosen('"a\\\\\\\\b"', [one, two])).toEqual({ kind: 'found', path: one });
		expect(chosen('a\\\\b', [one, two])).toEqual({ kind: 'found', path: one });
		expect(agentPathReadings('a\\\\b')).toEqual([one]);
	});

	it('tells a path in quotes from a path whose name has quotes', () => {
		const plain = repoPath('x');
		const quotes = repoPath('"x"');
		expect(agentPath(quotes)).toBe('"\\"x\\""');
		expect(chosen('"x"', [plain, quotes])).toEqual({ kind: 'several', paths: [quotes, plain] });
		expect(chosen('"x"', [plain])).toEqual({ kind: 'found', path: plain });
		expect(chosen('"\\"x\\""', [plain, quotes])).toEqual({ kind: 'found', path: quotes });
		expect(chosen('\\"x\\"', [plain, quotes])).toEqual({ kind: 'found', path: quotes });
	});

	it('reads an escape both forms share one way, and one they read apart two ways', () => {
		expect(agentPathReadings('a\\u200Bb')).toEqual([repoPath('a\u200Bb')]);
		expect(agentPathReadings('a\\xFFb')).toEqual([pathOf(bytes('a', 0xff, 'b'))]);
		expect(agentPathReadings('"a\\\\xFFb"')).toEqual([
			repoPath('"a\\xFFb"'),
			pathOf(bytes('a', 0xff, 'b'))
		]);
		// \u0041 is a visible A: no escape of the shown form, but one of JSON.
		expect(agentPathReadings('a\\u0041b')).toEqual([repoPath('a\\u0041b'), repoPath('aAb')]);
		expect(chosen('a\\u0041b', [repoPath('aAb')])).toEqual({
			kind: 'found',
			path: repoPath('aAb')
		});
	});

	it('never takes another path than the one whose form an agent sent', () => {
		const piece = fc.constantFrom(
			'a',
			'b',
			'/',
			' ',
			'\\',
			'"',
			'x',
			'F',
			'u',
			'0',
			'\u200B',
			'\uDCFF',
			': '
		);
		const path = fc
			.array(piece, { minLength: 1, maxLength: 8 })
			.filter((pieces) => parseRepoPath(pieces.join('')).ok)
			.map((pieces) => repoPath(pieces.join('')));
		fc.assert(
			fc.property(path, path, (meant, other) => {
				const shown: string = agentPath(meant);
				const value: unknown = shown.startsWith('"') ? JSON.parse(shown) : shown;
				const forms = [
					shown,
					typeof value === 'string' ? value : shown,
					shown.startsWith('"') ? shown.slice(1, -1) : shown,
					escapedRepoPath(meant),
					shownRepoPath(meant)
				];
				for (const form of forms) {
					expect(agentPathReadings(form)).toContain(meant);
					const choice = chosen(form, [meant, other]);
					if (choice.kind === 'found') expect(choice.path).toBe(meant);
					else expect(choice.kind).toBe('several');
				}
				// The quoted form names the path alone unless the other's name is in quotes too.
				if (shown.startsWith('"') && !other.startsWith('"')) {
					expect(chosen(shown, [meant, other])).toEqual({ kind: 'found', path: meant });
				}
			}),
			{ numRuns: 500 }
		);
	});
});
