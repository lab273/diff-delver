/**
 * The HTML a rendered Markdown file is drawn with (DESIGN 8.4), in a document
 * of jsdom's: the file's own HTML cannot run script, load anything from
 * outside diff delver or style the page, and its addresses go where the
 * design says.
 */
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { markdownBlocks } from '#lib/core/markdown/blocks.ts';
import { HeadingSlugs } from '#lib/core/markdown/markdown-url.ts';
import { parseRepoPath } from '#lib/core/repo-path.tiny.ts';
import { colourFences, markdownRenderer, type RenderContext } from './markdown-render.ts';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
const { render, compareChanged } = markdownRenderer(window);

function context(headings = true): RenderContext {
	const filePath = parseRepoPath('docs/README.md');
	if (!filePath.ok) throw new Error('a path');
	return {
		filePath: filePath.value,
		pictureAddress: (path) => `/api/diffs/r1/image?version=1&side=new&tree=1&path=${path}`,
		fileAddress: (path, line) =>
			`/diffs/r1?file=${path}&side=new&version=1${line === undefined ? '' : `&line=${String(line)}`}`,
		headingId: headings ? (slug) => `markdown-3:${slug}` : undefined,
		slugs: new HeadingSlugs(),
		footnoteId: headings ? (name) => `markdown-3:${name}` : undefined
	};
}

/** The whole text drawn, block by block, into one fragment to look at. */
function drawn(markdown: string, rendered = context()): DocumentFragment {
	const html = markdownBlocks(markdown.split('\n'))
		.map((block) => render(block.tokens, rendered))
		.join('');
	return window.document.createRange().createContextualFragment(html);
}

function attributesOf(fragment: DocumentFragment): string[] {
	return [...fragment.querySelectorAll('*')].flatMap((element) =>
		[...element.attributes].map((a) => `${element.tagName.toLowerCase()} ${a.name}=${a.value}`)
	);
}

describe('the file’s own HTML', () => {
	it('cannot run script', () => {
		const html = drawn(
			[
				'<script>alert(1)</script>',
				'',
				'<img src="x.png" onerror="alert(2)">',
				'',
				'<a href="javascript:alert(3)">link</a> <a href="JaVaScRiPt:alert(4)">two</a>',
				'',
				'<iframe src="https://example.com"></iframe><object data="x"></object><embed src="y">',
				'',
				'<svg><script>alert(5)</script></svg><math><mi>x</mi></math>',
				'',
				'<form action="https://example.com"><button formaction="x">go</button></form>',
				'',
				'[click](javascript:alert(6)) <details ontoggle="alert(7)" open>x</details>'
			].join('\n')
		);
		const markup = [...html.children].map((e) => e.outerHTML).join('');
		expect(html.querySelector('script, iframe, object, embed, svg, math, form, button')).toBeNull();
		expect(markup.toLowerCase()).not.toContain('javascript:');
		expect(
			attributesOf(html).filter((a) => / on[a-z]+=/.test(` ${a.split(' ')[1] ?? ''}`))
		).toEqual([]);
	});

	it('cannot load anything from outside diff delver', () => {
		const html = drawn(
			[
				'![badge](https://img.shields.io/badge/a-b-green)',
				'',
				'<img src="//cdn.example.com/a.png" alt="cdn"> <img src="data:image/png;base64,AAAA" alt="held">',
				'',
				'<picture><source srcset="https://example.com/a.webp"><img src="https://example.com/a.png" alt="pic"></picture>',
				'',
				'<input type="image" src="https://example.com/b.png"> <video src="https://example.com/v.mp4"></video>',
				'',
				'<link rel="stylesheet" href="https://example.com/s.css"><audio src="https://example.com/a.mp3"></audio>',
				'',
				'<table background="https://example.com/t.png"><tr><td>x</td></tr></table>'
			].join('\n')
		);
		for (const attribute of attributesOf(html)) {
			const [, name] = /^\S+ ([^=]+)=/.exec(attribute) ?? [];
			if (name === 'href') continue;
			expect(attribute).not.toMatch(/example\.com|shields|data:/);
		}
		expect(html.querySelector('img, source, video, audio, link, input')).toBeNull();
		// Each picture from elsewhere is a box with its words and its host, as a link that opens it.
		const boxes = [...html.querySelectorAll('.picture-box')].map((b) => [
			b.tagName,
			b.textContent,
			b.getAttribute('href'),
			b.getAttribute('rel')
		]);
		expect(boxes).toEqual([
			[
				'A',
				'badge picture on img.shields.io, not loaded',
				'https://img.shields.io/badge/a-b-green',
				'noopener noreferrer external'
			],
			[
				'A',
				'cdn picture on cdn.example.com, not loaded',
				'https://cdn.example.com/a.png',
				'noopener noreferrer external'
			],
			['SPAN', 'held picture held in the file', null, null],
			[
				'A',
				'pic picture on example.com, not loaded',
				'https://example.com/a.png',
				'noopener noreferrer external'
			]
		]);
	});

	it('cannot style the page or name its elements', () => {
		const html = drawn(
			[
				'<div style="position:fixed;inset:0" class="card" id="part-1-toggle" data-x="1" aria-hidden="true">over</div>',
				'',
				'<style>body { display: none }</style>',
				'',
				'<h2 id="mine" class="big">Title</h2>'
			].join('\n')
		);
		expect(html.querySelector('style, [style], [class], [data-x], [aria-hidden]')).toBeNull();
		// The only id is the one diff delver gives a heading, in a space of its own.
		expect([...html.querySelectorAll('[id]')].map((e) => e.id)).toEqual(['markdown-3:title']);
	});

	it('keeps what GitHub draws', () => {
		const html = drawn(
			[
				'<details open><summary>More</summary>',
				'',
				'Hidden *words* and <kbd>Ctrl</kbd>, H<sub>2</sub>O, x<sup>2</sup>.',
				'</details>',
				'',
				'- [x] done',
				'- [ ] to do',
				'',
				'| a | b |',
				'|:--|--:|',
				'| 1 | 2 |'
			].join('\n')
		);
		expect(html.querySelector('details[open] > summary')?.textContent).toBe('More');
		expect(html.querySelector('details em')?.textContent).toBe('words');
		expect(html.querySelectorAll('kbd, sub, sup')).toHaveLength(3);
		expect([...html.querySelectorAll('input')].map((i) => [i.type, i.checked, i.disabled])).toEqual(
			[
				['checkbox', true, true],
				['checkbox', false, true]
			]
		);
		expect(html.querySelector('td[align="right"]')?.textContent).toBe('2');
	});

	it('keeps a tick box only with its type, its tick and nothing to change it', () => {
		const html = drawn(
			'<input type="checkbox" checked src="https://example.com/x.png" title="t" width="9" name="n">'
		);
		expect(attributesOf(html).filter((a) => a.startsWith('input '))).toEqual([
			'input type=checkbox',
			'input checked=',
			'input disabled='
		]);
	});
});

describe('addresses', () => {
	it('read pictures of the repository through diff delver, by their path from the file', () => {
		const html = drawn('![The logo](../images/logo.png) ![out](../../x.png)');
		expect(html.querySelector('img')?.getAttribute('src')).toBe(
			'/api/diffs/r1/image?version=1&side=new&tree=1&path=images/logo.png'
		);
		expect(html.querySelector('img')?.getAttribute('data-picture')).toBe('The logo');
		expect(html.querySelector('.missing')?.textContent).toBe(
			'out not shown: its path leads out of the repository'
		);
	});

	it('open files in the reader, go to headings, and open the rest in a new tab', () => {
		const html = drawn(
			[
				'# Getting started',
				'',
				'[guide](guide.md#L4) [top](#getting-started) [site](https://example.com) [mail](mailto:a@example.com) [bad](file:///etc/passwd)'
			].join('\n')
		);
		const links = [...html.querySelectorAll('a')].map((a) => [
			a.textContent,
			a.getAttribute('href'),
			a.getAttribute('target'),
			a.getAttribute('data-file') ?? a.getAttribute('data-heading')
		]);
		expect(links).toEqual([
			['guide', '/diffs/r1?file=docs/guide.md&side=new&version=1&line=4', null, 'docs/guide.md'],
			['top', '#markdown-3:getting-started', null, 'markdown-3:getting-started'],
			['site', 'https://example.com', '_blank', null],
			['mail', 'mailto:a@example.com', '_blank', null],
			['bad', null, null, null]
		]);
	});

	it('give headings of a block removed no id, so nothing leads to them', () => {
		const html = drawn('## Gone', context(false));
		expect(html.querySelector('h2')?.hasAttribute('id')).toBe(false);
	});
});

describe('the words a block changed', () => {
	/** A block's HTML from one block of Markdown before and one after. */
	function changed(before: string, after: string): string | undefined {
		const [old] = markdownBlocks([before]);
		const [now] = markdownBlocks([after]);
		if (old === undefined || now === undefined) throw new Error('a block');
		return compareChanged(
			{ tokens: old.tokens, context: context(false) },
			{ tokens: now.tokens, context: context() }
		)?.html;
	}

	/** What is drawn, with each mark written [-removed-] and {+added+}, and what is read out apart. */
	function seen(html: string | undefined): string {
		if (html === undefined) return 'not marked';
		const fragment = window.document.createRange().createContextualFragment(html);
		for (const hidden of fragment.querySelectorAll('.visually-hidden')) hidden.remove();
		for (const mark of fragment.querySelectorAll('ins.word-added'))
			mark.replaceWith(`{+${mark.textContent}+}`);
		for (const mark of fragment.querySelectorAll('del.word-removed'))
			mark.replaceWith(`[-${mark.textContent}-]`);
		return fragment.textContent.trim();
	}

	it('marks the words added and shows the words removed where they were', () => {
		expect(seen(changed('Pay at the till.', 'Pay at the till or online.'))).toBe(
			'Pay at the till{+ or online+}.'
		);
		expect(seen(changed('# Shop', '# Tea shop'))).toBe('[-Shop-]{+Tea shop+}');
		expect(seen(changed('- Ask for a receipt', '- Ask for no receipt'))).toBe(
			'Ask for [-a-]{+no+} receipt'
		);
	});

	it('keeps the words removed after a link or code out of it', () => {
		expect(seen(changed('Read [guide](docs/guide.md) now.', 'Read [guide](docs/guide.md).'))).toBe(
			'Read guide[- now-].'
		);
		const html = changed('Run `make` now.', 'Run `make`.');
		const fragment = window.document.createRange().createContextualFragment(html ?? '');
		expect(fragment.querySelector('code del')).toBeNull();
		expect(fragment.querySelector('code + del.word-removed')?.textContent).toContain(' now');
		const atEnd = changed('See [the guide](docs/guide.md) today', 'See [the guide](docs/guide.md)');
		expect(seen(atEnd)).toBe('See the guide[- today-]');
		expect(
			window.document
				.createRange()
				.createContextualFragment(atEnd ?? '')
				.querySelector('a del')
		).toBeNull();
	});

	it('keeps links and code whole, marking the words within them', () => {
		const html = changed(
			'Read [the guide](docs/guide.md) and run `make`.',
			'Read [the new guide](docs/guide.md) and run `make all`.'
		);
		const fragment = window.document.createRange().createContextualFragment(html ?? '');
		expect(fragment.querySelector('a ins.word-added')?.textContent).toContain('new');
		expect(fragment.querySelector('a')?.getAttribute('href')).toContain('docs/guide.md');
		expect(fragment.querySelector('code ins.word-added')?.textContent).toContain('all');
		expect(seen(html)).toBe('Read the {+new +}guide and run make{+ all+}.');
	});

	it('says the marks in words for a screen reader', () => {
		const fragment = window.document
			.createRange()
			.createContextualFragment(changed('Tea.', 'Tea and cake.') ?? '');
		expect(fragment.textContent.trim()).toBe('Tea (added:  and cake) .');
	});

	it('puts the words removed in as text, never as HTML', () => {
		expect(seen(changed('A &lt;b&gt;bold&lt;/b&gt; word here', 'A word here'))).toBe(
			'A [-<b>bold</b> -]word here'
		);
		const html = changed('A &lt;b&gt;bold&lt;/b&gt; word here', 'A word here') ?? '';
		expect(html).not.toContain('<b>');
	});

	it('gives up on a block rewritten', () => {
		expect(
			changed(
				'The quick brown fox jumps over the lazy dog today.',
				'A slow red cat sleeps under a busy bench tonight.'
			)
		).toBeUndefined();
	});
});

describe('footnotes', () => {
	const text = [
		'Tea[^tea] and cake[^Cake], and tea again[^tea], and [^none].',
		'',
		'[^tea]: Green or black.',
		'[^cake]: Baked',
		'    daily.'
	].join('\n');

	it('draws a reference as its number, a link to the footnote, whose ids are in the part’s own space', () => {
		const html = drawn(text);
		const links = [...html.querySelectorAll('sup.footnote-ref a')].map((a) => [
			a.textContent,
			a.getAttribute('id'),
			a.getAttribute('href'),
			a.getAttribute('aria-label')
		]);
		expect(links).toEqual([
			['1', 'markdown-3:fnref:tea', '#markdown-3:fn:tea', 'Footnote 1'],
			['2', 'markdown-3:fnref:cake', '#markdown-3:fn:cake', 'Footnote 2'],
			['1', 'markdown-3:fnref:tea:2', '#markdown-3:fn:tea', 'Footnote 1']
		]);
		// A reference to a label with no footnote is its own text.
		expect(html.querySelector('p')?.textContent).toContain('and [^none].');
	});

	it('draws a footnote with its number and a way back to each reference to it', () => {
		const html = drawn(text);
		const footnotes = [...html.querySelectorAll('div.footnote')];
		expect(footnotes.map((f) => f.getAttribute('id'))).toEqual([
			'markdown-3:fn:tea',
			'markdown-3:fn:cake'
		]);
		expect(footnotes.map((f) => [f.getAttribute('role'), f.getAttribute('aria-label')])).toEqual([
			['group', 'Footnote 1'],
			['group', 'Footnote 2']
		]);
		expect(footnotes.map((f) => f.querySelector('.footnote-number')?.textContent)).toEqual([
			'1.',
			'2.'
		]);
		expect(footnotes[1]?.querySelector('.footnote-body')?.textContent).toContain('Baked\ndaily.');
		const back = [...(footnotes[0]?.querySelectorAll('a.footnote-back') ?? [])].map((a) => [
			a.getAttribute('href'),
			a.getAttribute('aria-label')
		]);
		expect(back).toEqual([
			['#markdown-3:fnref:tea', 'Back to reference 1'],
			['#markdown-3:fnref:tea:2', 'Back to reference 1-2']
		]);
	});

	it('gives a removed footnote, and references in removed blocks, no ids or links', () => {
		const html = drawn(text, context(false));
		expect(html.querySelectorAll('[id]')).toHaveLength(0);
		expect(html.querySelectorAll('a')).toHaveLength(0);
		expect([...html.querySelectorAll('sup.footnote-ref')].map((s) => s.textContent)).toEqual([
			'1',
			'2',
			'1'
		]);
	});

	it('draws a reference inside a link as its number, never a link within a link', () => {
		const html = drawn('[see [^1]](https://example.com)\n\n[^1]: A note.');
		const reference = html.querySelector('sup.footnote-ref');
		expect(reference?.textContent).toBe('1');
		expect(reference?.querySelector('a')).toBeNull();
		expect(html.querySelectorAll('a a')).toHaveLength(0);
		// The footnote's way back still leads to it, and the keyboard can be put on it.
		const back = html.querySelector('a.footnote-back')?.getAttribute('href');
		expect(back).toBeDefined();
		expect(reference?.getAttribute('id')).toBe(back?.slice(1));
		expect(reference?.getAttribute('tabindex')).toBe('-1');
	});

	it('keeps the file’s own HTML from passing for a footnote', () => {
		const html = drawn(
			'<sup lang="marked-0 0">1</sup> <div lang="x" id="fn:tea" class="footnote">x</div>'
		);
		expect(attributesOf(html)).toEqual(['sup lang=marked-0 0', 'div lang=x']);
	});
});

describe('fenced code', () => {
	const code = ['```ts', 'const a = "<b>";', 'go();', '```'].join('\n');

	it('is drawn plain until its colours come', () => {
		const html = drawn(code);
		const element = html.querySelector('pre > code');
		expect(element?.getAttribute('class')).toBe('fenced-code');
		expect(element?.children).toHaveLength(0);
		expect(element?.textContent).toBe('const a = "<b>";\ngo();\n');
	});

	it('is drawn with its colours, each run as text in an element of its kind', () => {
		const colours = new Map([
			[
				0,
				new Map([
					[
						0,
						[
							{ start: 0, length: 5, kind: 'keyword' as const },
							{ start: 10, length: 5, kind: 'string' as const }
						]
					],
					[1, [{ start: 0, length: 2, kind: 'function' as const }]]
				])
			]
		]);
		const html = drawn(code);
		colourFences(html, (fence) => colours.get(fence));
		const element = html.querySelector('pre > code');
		expect(element?.textContent).toBe('const a = "<b>";\ngo();\n');
		expect(
			[...(element?.querySelectorAll('span') ?? [])].map((s) => [s.className, s.textContent])
		).toEqual([
			['code-keyword', 'const'],
			['code-string', '"<b>"'],
			['code-function', 'go']
		]);
		// Its text is text: the string's angle brackets made no element.
		expect(element?.querySelector('b')).toBeNull();
		expect(attributesOf(html).filter((a) => !a.startsWith('span class=code-'))).toEqual([
			'code class=fenced-code',
			'code data-fence=0',
			'code data-coloured='
		]);
		// Colouring again changes nothing; with no colours, it is plain again.
		colourFences(html, (fence) => colours.get(fence));
		expect(element?.querySelectorAll('span')).toHaveLength(3);
		colourFences(html, () => undefined);
		expect(element?.children).toHaveLength(0);
		expect(element?.textContent).toBe('const a = "<b>";\ngo();\n');
		expect(element?.hasAttribute('data-coloured')).toBe(false);
	});

	it('colours code in place, leaving what else is drawn as it is', () => {
		const html = drawn(['<details>', '', '```ts', 'go();', '```', '', '</details>'].join('\n'));
		const details = html.querySelector('details');
		details?.setAttribute('open', '');
		colourFences(html, () => new Map([[0, [{ start: 0, length: 2, kind: 'function' as const }]]]));
		expect(html.querySelector('details')).toBe(details);
		expect(details?.hasAttribute('open')).toBe(true);
		expect(details?.querySelector('code span')?.textContent).toBe('go');
	});

	it('leaves code the file wrote in its own HTML alone', () => {
		const html = drawn('<pre lang="marked-0 0"><code data-fence="0">x</code></pre>');
		colourFences(html, () => new Map([[0, [{ start: 0, length: 1, kind: 'keyword' as const }]]]));
		expect(html.querySelector('code')?.getAttribute('class')).toBeNull();
		expect(html.querySelector('code span')).toBeNull();
	});
});
