/**
 * Which keys each kind of element keeps for itself (`keyHolderOf` and
 * `keyMayScroll` in src/lib/ui/viewer/reader-input.ts), which the reading
 * line and the bar's fold use to tell the reader's scrolling from the page's.
 * Each case is one element on a planted page, scrolled to its middle with the
 * keyboard in the element; for each key the table says whether the element
 * keeps it, and both the browser, by scrolling or not, and `keyMayScroll`
 * must agree.
 */
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';

const READER_INPUT = join(import.meta.dirname, '../../src/lib/ui/viewer/reader-input.ts');

// Space can open a native picker that would take the remaining keys. Press it last.
const KEYS = ['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End', ' '] as const;
type Key = (typeof KEYS)[number];

const ALL: readonly Key[] = KEYS;
const LINE: readonly Key[] = [' ', 'ArrowDown', 'ArrowUp', 'Home', 'End'];
const CHOICE: readonly Key[] = [' ', 'ArrowDown', 'ArrowUp'];
const MAC = process.platform === 'darwin';
const PRESSED: readonly Key[] = [' '];
const SLIDER: readonly Key[] = ['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Home', 'End'];
const NONE: readonly Key[] = [];

interface Case {
	readonly name: string;
	/** The element, with `data-key` on the one the keyboard is put in. */
	readonly html: string;
	/** The keys it keeps, which scroll nothing. */
	readonly kept: readonly Key[];
}

/**
 * A text area's or an editable element's caret is put on a middle line
 * (`data-caret`), since at its very top or foot an arrow or Page Up goes on to
 * the page, which `keyHolderOf` does not tell apart; a list keeps every key
 * wherever its choice is.
 */
const CASES: readonly Case[] = [
	...['text', 'search', 'email', 'url', 'tel', 'password', 'number', 'no-such-type'].map(
		(type) => ({
			name: `an input of type ${type}`,
			html: `<input data-key type="${type}" value="12">`,
			kept: MAC ? CHOICE : LINE
		})
	),
	...['date', 'time', 'datetime-local', 'month', 'week'].map((type) => ({
		name: `an input of type ${type}`,
		html: `<input data-key type="${type}">`,
		kept: CHOICE
	})),
	{
		name: 'a radio button',
		html: '<input data-key type="radio" name="r" checked><input type="radio" name="r">',
		kept: CHOICE
	},
	{ name: 'a range', html: '<input data-key type="range">', kept: SLIDER },
	...['checkbox', 'button', 'submit', 'reset', 'file', 'color'].map((type) => ({
		name: `an input of type ${type}`,
		html: `<input data-key type="${type}" value="b">`,
		kept: PRESSED
	})),
	{ name: 'a button', html: '<button data-key>b</button>', kept: PRESSED },
	{
		name: 'something in a button',
		html: '<button><span data-key tabindex="-1">b</span></button>',
		kept: NONE
	},
	{
		name: 'a text area',
		html: '<textarea data-key data-caret>a\nb\nc\nd\ne</textarea>',
		kept: ALL
	},
	{
		name: 'a list to choose one from',
		html: '<select data-key><option>a</option><option selected>b</option><option>c</option></select>',
		kept: MAC ? CHOICE : ALL
	},
	{
		name: 'a list to choose several from',
		html: '<select data-key multiple><option>a</option><option selected>b</option><option>c</option></select>',
		kept: ALL
	},
	{
		name: 'something editable',
		html: '<div data-key data-caret contenteditable>a<br>b<br>c<br>d<br>e</div>',
		kept: MAC ? CHOICE : ALL
	},
	{
		name: 'something not editable',
		html: '<div data-key tabindex="0" contenteditable="false">a</div>',
		kept: NONE
	},
	{ name: 'a link', html: '<a data-key href="#x">x</a>', kept: NONE },
	{ name: 'a summary', html: '<details><summary data-key>s</summary>d</details>', kept: PRESSED },
	{ name: 'anything else', html: '<div data-key tabindex="0">a</div>', kept: NONE }
];

/**
 * The page for `html`: tall, scrolled to its middle, the element fixed where it
 * is on the screen, the keyboard in it, and what `keyMayScroll` and
 * `keyHolderOf`, from the module itself with its types taken out, say of each
 * key pressed, in `data-may-scroll`; once it is ready, a scroll sets
 * `data-scrolled`.
 */
function pageWith(html: string, module: string): string {
	return `<!doctype html>
<html lang="en"><body style="height: 10000px; margin: 0">
<div style="position: fixed; top: 100px; left: 100px">${html}</div>
<script type="module">
${module}
const root = document.documentElement;
const target = document.querySelector('[data-key]');
target.addEventListener('focus', () => {
	if (!target.hasAttribute('data-caret')) return;
	if (target instanceof HTMLTextAreaElement) {
		target.setSelectionRange(4, 4);
		target.scrollTop = (target.scrollHeight - target.clientHeight) / 2;
	} else getSelection().collapse(target, 4);
});
// As the reading line and the bar's fold read a key.
addEventListener('keydown', (event) => {
	root.dataset.pressed = event.key;
	root.dataset.mayScroll = String(keyMayScroll(event.key, keyHolderOf(event.target)));
	let frames = 0;
	const look = () => {
		if (++frames > 10 || root.dataset.scrolled) root.dataset.done = '';
		else requestAnimationFrame(look);
	};
	requestAnimationFrame(look);
}, { capture: true });
addEventListener('scroll', () => {
	addEventListener('scroll', () => { root.dataset.scrolled = 'yes'; }, { once: true });
	root.dataset.ready = '';
}, { once: true });
window.scrollTo(0, 5000);
</script>
</body></html>`;
}

test.describe('which keys an element keeps for itself', () => {
	for (const { name, html, kept } of CASES) {
		test(name, async ({ page }) => {
			const module = stripTypeScriptTypes(await readFile(READER_INPUT, 'utf8'));
			// A file input's Space opens a chooser, which is let go.
			page.on('filechooser', () => undefined);
			// Each key gets its own document so the browser can finish scrolling it
			// while we press the next key. Plant them together, without a server or
			// a separate request for each frame and its copy of reader-input.
			await page.evaluate(
				({ source, count }) => {
					for (let i = 0; i < count; i++) {
						const frame = document.createElement('iframe');
						frame.srcdoc = source;
						document.body.append(frame);
					}
				},
				{ source: pageWith(html, module), count: KEYS.length }
			);
			await page.waitForFunction(() =>
				Array.from(document.querySelectorAll('iframe')).every((frame) =>
					frame.contentDocument?.documentElement.hasAttribute('data-ready')
				)
			);
			for (const [index, key] of KEYS.entries()) {
				await page.evaluate((i) => {
					const target = window.frames[i]?.document.querySelector<HTMLElement>('[data-key]');
					if (!target) throw new Error('Missing key target.');
					target.focus();
				}, index);
				await page.keyboard.press(key);
			}
			const results = await page.waitForFunction(() => {
				const frames = Array.from(document.querySelectorAll('iframe'));
				const states = frames.map((frame) => frame.contentDocument?.documentElement.dataset);
				if (states.some((state) => state?.done === undefined)) return false;
				return states.map((state) => ({
					key: state?.pressed,
					scrolled: state?.scrolled === 'yes',
					mayScroll: state?.mayScroll
				}));
			});
			expect(await results.jsonValue()).toEqual(
				KEYS.map((key) => {
					const scrolls = !kept.includes(key);
					return { key, scrolled: scrolls, mayScroll: String(scrolls) };
				})
			);
		});
	}
});
