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
import { markdownRenderer, type RenderContext } from './markdown-render.ts';

const { window } = new JSDOM('<!doctype html><html><body></body></html>');
const render = markdownRenderer(window);

function context(headings = true): RenderContext {
	const filePath = parseRepoPath('docs/README.md');
	if (!filePath.ok) throw new Error('a path');
	return {
		filePath: filePath.value,
		pictureAddress: (path) => `/api/diffs/r1/image?version=1&side=new&tree=1&path=${path}`,
		fileAddress: (path, line) =>
			`/diffs/r1?file=${path}&side=new&version=1${line === undefined ? '' : `&line=${String(line)}`}`,
		headingId: headings ? (slug) => `markdown-3:${slug}` : undefined,
		slugs: new HeadingSlugs()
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
