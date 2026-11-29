/**
 * The interface keeps to one design scale (DESIGN 1.3, point 6): the sizes, weights,
 * corners, spaces and colours in `src/app.css`. Outside its tokens nothing sets a
 * literal one of its own, and the colours text is drawn in can be read in both themes.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..');
const APP_CSS = 'src/app.css';

const SCALED =
	/^(?:font-size|font-weight|border(?:-[a-z]+)*-radius|font|(?:scroll-)?(?:padding|margin)(?:-[a-z]+)*|(?:row-|column-)?gap)$/;
const SPACE = /^(?:(?:scroll-)?(?:padding|margin)|(?:row-|column-)?gap)/;
/** Also what a custom property of a component holds: a colour there is a colour all the same. */
const COLOUR =
	/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color|color-mix)\(|(?<![\w-])(?:white|black|red|green|blue|yellow|orange|purple|violet|gr[ae]y|silver|gold|pink|brown)(?![\w-])/i;

/** The same text with its comments blanked, so every line keeps its number. */
function withoutComments(css: string): string {
	return css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
}

/** The literals that may stay, where they may, and why. Anything else uses a token. */
const ALLOWED: readonly { in: RegExp; literal: RegExp; why: string }[] = [
	{ in: /./, literal: /(?<![\w.])(?:0|auto|inherit|none)(?![\w.])/g, why: 'no step of a scale' },
	{ in: SPACE, literal: /(?<![\w.])[123]px\b/g, why: 'a hairline, as thick as an edge' },
	{ in: SPACE, literal: /(?<![\w.])\d*\.?\d+em\b/g, why: 'a nudge that follows the text' },
	{ in: SPACE, literal: /env\(safe-area-inset-[a-z]+\)/g, why: 'the device says' },
	{ in: /radius$/, literal: /(?<![\w.])2px\b/g, why: 'a mark on a word, too small for a corner' }
];

/** Whether a value keeps to the scale: tokens, sums of them, and what is allowed. */
function onScale(property: string, value: string): boolean {
	const tokensOut = value.replace(/var\([^()]*\)/g, ' ').replace(/-1 \*/g, ' ');
	const rest = ALLOWED.filter((allowed) => allowed.in.test(property)).reduce(
		(left, allowed) => left.replace(allowed.literal, ' '),
		tokensOut
	);
	return rest.replace(/\b(?:calc|max|min)\b|[-+(),/]/g, ' ').trim() === '';
}

/** What is off the scale in some CSS, as `file:line: declaration`. */
function offScale(file: string, css: string, firstLine: number): string[] {
	const text = withoutComments(css);
	const found: string[] = [];
	for (const match of text.matchAll(/(?<=[{;]\s*)([a-z-]+)\s*:\s*([^;{}]+)(?=[;}])/g)) {
		const [declaration, property = '', value = ''] = match;
		const wrong =
			(SCALED.test(property) && !onScale(property, value)) ||
			COLOUR.test(value.replace(/'[^']*'/g, ''));
		const tidy = declaration.replace(/\s+/g, ' ');
		if (!wrong) continue;
		const line = firstLine + text.slice(0, match.index).split('\n').length - 1;
		found.push(
			`${file}:${String(line)}: "${tidy}" is off the design scale; use a token of ${APP_CSS}`
		);
	}
	return found;
}

/** The style of a Svelte file, with the line it starts on, and the styles written on its elements. */
function offScaleInSvelte(file: string, text: string): string[] {
	const found: string[] = [];
	for (const match of text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)) {
		const before = text.slice(0, match.index + match[0].indexOf('>') + 1);
		found.push(...offScale(file, `{${match[1] ?? ''}}`, before.split('\n').length));
	}
	text.split('\n').forEach((line, i) => {
		const property = /\sstyle:([a-z-]+)=/.exec(line)?.[1];
		if (/\sstyle=/.test(line) || (property !== undefined && SCALED.test(property)))
			found.push(
				`${file}:${String(i + 1)}: style its element in the <style>, with tokens of ${APP_CSS}`
			);
	});
	return found;
}

function read(file: string): string {
	return readFileSync(join(ROOT, file), 'utf8');
}

/** `app.css` after the tokens, which are all in its first rule and the dark theme's. */
function afterTokens(css: string): { text: string; firstLine: number } {
	const start = css.indexOf('\nhtml {');
	return { text: css.slice(start), firstLine: css.slice(0, start).split('\n').length };
}

describe('the design scale', () => {
	const css = read(APP_CSS);

	it('is all that the styles use', () => {
		const files = execFileSync(
			'git',
			['ls-files', '-co', '--exclude-standard', 'src/*.svelte', 'src/*.css'],
			{
				cwd: ROOT,
				encoding: 'utf8'
			}
		)
			.split('\n')
			.filter((file) => file !== '');
		expect(files.length).toBeGreaterThan(40);
		const found = files.flatMap((file) => {
			if (file === APP_CSS) {
				const rest = afterTokens(css);
				return offScale(file, rest.text, rest.firstLine);
			}
			return file.endsWith('.css')
				? offScale(file, read(file), 1)
				: offScaleInSvelte(file, read(file));
		});
		expect(found.join('\n')).toBe('');
	});

	it.each([
		'font-size: 0.9rem',
		'font-weight: 700',
		'border-radius: 5px',
		'margin: 0 0.5rem',
		'padding: calc(var(--space-8) + 5px)',
		'gap: 8px',
		'color: #fff',
		'background: rgb(0 0 0 / 40%)',
		'border: 1px solid red',
		'font: 14px/1.5 serif'
	])('finds %s', (declaration) => {
		expect(offScale('a.css', `p {\n\t${declaration};\n}`, 1)).toEqual([
			`a.css:2: "${declaration}" is off the design scale; use a token of src/app.css`
		]);
	});

	it.each([
		'margin: 0 auto var(--space-8)',
		'margin-left: calc(-1 * var(--space-8))',
		'padding: 1px 0.2em',
		'border: solid currentColor',
		'font: inherit',
		'max-width: 34rem'
	])('allows %s', (declaration) => {
		expect(offScale('a.css', `p { ${declaration}; }`, 1)).toEqual([]);
	});

	it('finds a style on an element', () => {
		expect(offScaleInSvelte('A.svelte', '<p\n style="color: red">')).toHaveLength(1);
	});
});

type Rgba = readonly [number, number, number, number];

function parse(hex: string): Rgba {
	const part = (at: number): number => Number.parseInt(hex.slice(at, at + 2), 16);
	return [part(1), part(3), part(5), hex.length === 9 ? part(7) / 255 : 1];
}

function over(top: Rgba, under: Rgba): Rgba {
	const mix = (i: 0 | 1 | 2): number => top[i] * top[3] + under[i] * (1 - top[3]);
	return [mix(0), mix(1), mix(2), 1];
}

function luminance(colour: Rgba): number {
	const [r, g, b] = [colour[0], colour[1], colour[2]].map((value) => {
		const c = value / 255;
		return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

function contrast(text: Rgba, ground: Rgba): number {
	const [a, b] = [luminance(over(text, ground)), luminance(ground)];
	return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** The tokens of one theme, a dark one in place of the light where it has its own. */
function tokens(theme: 'light' | 'dark'): (name: string) => Rgba {
	const [light = '', dark = ''] = read(APP_CSS).split('@media (prefers-color-scheme: dark)');
	const values = new Map<string, string>();
	const end = dark.indexOf('\nhtml {');
	for (const css of theme === 'light' ? [light] : [light, dark.slice(0, end)])
		for (const [, name = '', value = ''] of css.matchAll(/--color-([a-z-]+): (#[0-9a-f]+);/g))
			values.set(name, value);
	return (name) => {
		const value = values.get(name);
		if (value === undefined) throw new Error(`${APP_CSS} has no --color-${name}`);
		return parse(value);
	};
}

/** The grounds each colour of text is drawn on. */
const PLAIN = ['background', 'subtle', 'hover'];
const READ_ON: Readonly<Record<string, readonly string[]>> = {
	text: [...PLAIN, 'chosen', 'agent-background', 'attention-background', 'danger-background'],
	muted: [...PLAIN, 'chosen', 'attention-background'],
	accent: ['background', 'subtle', 'attention-background'],
	agent: ['background', 'subtle', 'agent-background'],
	attention: ['background', 'subtle', 'attention-background'],
	added: ['background', 'subtle'],
	removed: ['background', 'subtle', 'attention-background', 'danger-background'],
	'on-primary': ['primary', 'primary-hover'],
	'on-danger': ['danger', 'danger-hover']
};

describe.each(['light', 'dark'] as const)('the %s theme', (theme) => {
	it('has text that can be read on what it is drawn on, 4.5 to 1', () => {
		const token = tokens(theme);
		const low = Object.entries(READ_ON).flatMap(([text, grounds]) =>
			grounds.flatMap((name) => {
				const ratio = contrast(token(text), over(token(name), token('background')));
				return ratio < 4.5 ? [`--color-${text} on --color-${name}: ${ratio.toFixed(2)} to 1`] : [];
			})
		);
		expect(low.join('\n')).toBe('');
	});
});
