/**
 * The documents point at things that exist (docs/DEVELOPING.md, at its top): every
 * link from a document to a file or a heading of the repository finds one, the
 * README's pictures are journey screenshots in both themes, so they change with the
 * interface, and CLAUDE.md and AGENTS.md are links to the developer guidance. The
 * website, site/index.html, is held to the same rules: its pictures are journey
 * screenshots in both themes, which the Pages workflow copies in beside it as
 * `screenshots/<file>`, and its links to this repository on GitHub find a file.
 */
import { existsSync } from 'node:fs';
import { readFile, readlink } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hasPack } from '../src/lib/core/code/packs.ts';
import { LANGUAGES } from '../src/lib/core/highlight/language.ts';
import { imageDimensionsOf } from '../src/lib/core/image/image-dimensions.ts';
import { THEMES } from './journey-screenshots.ts';
import { SITE_SCREENSHOTS } from './site-screenshots.ts';

const ROOT = join(import.meta.dirname, '..');
const DOCUMENTS = [
	'README.md',
	'docs/DESIGN.md',
	'docs/DEVELOPING.md',
	'tests/agent-trials/README.md'
];
const SCREENSHOTS = 'tests/journeys/screenshots/';
const SITE = 'site/index.html';
/** Where the website's pictures are: the Pages workflow copies them in beside the page. */
const SITE_IMAGE_PATH = 'screenshots/';
/** How the website links to a file of this repository. */
const REPOSITORY_FILE = /^https:\/\/github\.com\/lab273\/diff-delver\/blob\/main\/([^#?]+)/;
/** The documents that show pictures, and where each finds them. */
const SHOWING = [
	{ document: 'README.md', screenshots: SCREENSHOTS, extension: 'png' },
	{ document: SITE, screenshots: SITE_IMAGE_PATH, extension: 'jpg' }
];

/** A document without its fenced code: a fence closes with at least as many backticks as opened it. */
function withoutFences(markdown: string): string {
	return markdown.replace(/^(`{3,})[^\n]*\n[\s\S]*?^\1`*[ \t]*$/gm, '');
}

/** A document without its code, where a bracket or a `#` is not a link or a heading. */
function prose(markdown: string): string {
	return withoutFences(markdown).replace(/`[^`\n]*`/g, '');
}

/** Everything a document links to or shows: Markdown links and images, and HTML `src`, `srcset` and `href`. */
function allTargets(markdown: string): string[] {
	const text = prose(markdown);
	return [
		...[...text.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1] ?? ''),
		...[...text.matchAll(/\s(?:src|srcset|href)="([^"]+)"/g)].map((m) => (m[1] ?? '').trim())
	];
}

/** What a document links to or shows within the repository: no address of another site. */
function targets(markdown: string): string[] {
	return allTargets(markdown).filter((target) => !/^[a-z][a-z0-9+.-]*:/i.test(target));
}

/** HTML with each run of white space one space, and none just inside an attribute's quotes. */
function compact(html: string): string {
	return html.replace(/\s+/g, ' ').replace(/="\s+/g, '="').replace(/\s+"/g, '"');
}

/** The address GitHub gives each heading of a document. */
function headingAnchors(markdown: string): Set<string> {
	const anchors = new Set<string>();
	// A heading keeps the words of its inline code, so only fenced code is taken out.
	for (const match of withoutFences(markdown).matchAll(/^#{1,6} +(.+?) *$/gm)) {
		const words = (match[1] ?? '')
			.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
			.toLowerCase()
			.replace(/[^\p{L}\p{N} _-]/gu, '')
			.replaceAll(' ', '-');
		let anchor = words;
		for (let n = 1; anchors.has(anchor); n += 1) anchor = `${words}-${String(n)}`;
		anchors.add(anchor);
	}
	return anchors;
}

async function read(path: string): Promise<string> {
	return readFile(join(ROOT, path), 'utf8');
}

describe('the documents', () => {
	it.each(DOCUMENTS)('%s links only to files and headings that exist', async (document) => {
		const broken: string[] = [];
		for (const target of targets(await read(document))) {
			const [file = '', anchor] = target.split('#');
			const path = file === '' ? document : relative(ROOT, resolve(ROOT, dirname(document), file));
			if (path.startsWith('..') || !existsSync(join(ROOT, path))) {
				broken.push(`${target}: no such file`);
			} else if (anchor !== undefined && path.endsWith('.md')) {
				if (!headingAnchors(await read(path)).has(anchor)) {
					broken.push(`${target}: no such heading in ${path}`);
				}
			}
		}
		expect(broken).toEqual([]);
	});

	it(`${SITE} links only to its own files, its own headings, journey screenshots and files of this repository`, async () => {
		const page = await read(SITE);
		const ids = new Set([...page.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1] ?? ''));
		const broken: string[] = [];
		for (const target of allTargets(page)) {
			const onGitHub = REPOSITORY_FILE.exec(target)?.[1];
			if (onGitHub !== undefined) {
				if (!existsSync(join(ROOT, onGitHub))) broken.push(`${target}: no such file`);
			} else if (target.startsWith('#')) {
				if (!ids.has(target.slice(1))) broken.push(`${target}: no such id`);
			} else if (target.startsWith(SITE_IMAGE_PATH)) {
				const name = target.slice(SITE_IMAGE_PATH.length);
				if (!existsSync(join(ROOT, SCREENSHOTS, name)))
					broken.push(`${target}: no such screenshot`);
			} else if (!/^[a-z][a-z0-9+.-]*:/i.test(target)) {
				if (!existsSync(join(ROOT, dirname(SITE), target))) broken.push(`${target}: no such file`);
			}
		}
		expect(broken).toEqual([]);
	});

	it('lists the languages supported for highlighting and declarations on the website', async () => {
		const page = await read(SITE);
		const highlighting = [...page.matchAll(/data-highlight-language="([^"]+)"/g)].map((m) => m[1]);
		const declarations = [...page.matchAll(/data-declaration-language="([^"]+)"/g)].map(
			(m) => m[1]
		);
		expect(highlighting.sort()).toEqual([...LANGUAGES].sort());
		expect(declarations.sort()).toEqual(LANGUAGES.filter(hasPack).sort());
	});

	it('shows exactly the generated JPEGs at their captured aspect ratios', async () => {
		const page = compact(await read(SITE));
		const names = targets(page).filter((target) => target.startsWith(SITE_IMAGE_PATH));
		const expected = [...SITE_SCREENSHOTS.keys()].flatMap((step) =>
			THEMES.map((theme) => `${SITE_IMAGE_PATH}${step}.${theme}.jpg`)
		);
		expect(names.sort()).toEqual(expected.sort());
		const images = [
			...page.matchAll(
				/<img src="screenshots\/([^"]+)\.light\.jpg"[^>]* width="(\d+)" height="(\d+)"/g
			)
		];
		expect(images).toHaveLength(SITE_SCREENSHOTS.size);
		for (const [, step, width, height] of images) {
			for (const theme of THEMES) {
				const name = `${step ?? ''}.${theme}.jpg`;
				const bytes = await readFile(join(ROOT, SCREENSHOTS, name));
				expect(imageDimensionsOf('jpeg', bytes), name).toEqual({
					width: Number(width),
					height: Number(height)
				});
			}
		}
	});

	it.each(SHOWING)(
		'shows only journey screenshots in $document, each in both themes',
		async ({ document, screenshots, extension }) => {
			const pictures = targets(await read(document)).filter((target) =>
				target.endsWith(`.${extension}`)
			);
			expect(pictures.length).toBeGreaterThan(0);
			expect(pictures.filter((picture) => !picture.startsWith(screenshots))).toEqual([]);
			const steps = (theme: string): string[] =>
				pictures
					.filter((picture) => picture.endsWith(`.${theme}.${extension}`))
					.map((picture) => picture.slice(0, -`.${theme}.${extension}`.length))
					.sort();
			expect(steps('light').length + steps('dark').length).toBe(pictures.length);
			expect(steps('dark')).toEqual(steps('light'));
		}
	);

	it.each(SHOWING)(
		'shows each picture of $document light by default and dark to a reader whose theme is dark',
		async ({ document, extension }) => {
			const text = compact(await read(document));
			const darkSource =
				/<source media="\(prefers-color-scheme: dark\)" srcset="([^"]+)\.dark\.(png|jpg)" ?\/?>/;
			const lightImage = /<img src="([^"]+)\.light\.(png|jpg)" alt="[^"]+"/;
			const shown = [...text.matchAll(/<picture>[\s\S]*?<\/picture>/g)].map(([picture]) => ({
				dark: darkSource.exec(picture)?.slice(1),
				light: lightImage.exec(picture)?.slice(1)
			}));
			expect(shown.length).toBeGreaterThan(0);
			// Every picture of the document is in a <picture>, and none outside one.
			expect(shown.length * 2).toBe(
				targets(text).filter((target) => target.endsWith(`.${extension}`)).length
			);
			for (const { dark, light } of shown) {
				expect(light).toBeDefined();
				expect(light?.[1]).toBe(extension);
				expect(dark).toEqual(light);
			}
		}
	);

	it('keeps the headings that code sends people to', async () => {
		const anchors = headingAnchors(await read('README.md'));
		// src/lib/core/cli/replaced-daemon.ts prints the address of "Upgrading".
		expect(anchors.has('upgrading')).toBe(true);
		// src/lib/ui/run-command.ts names "Use it".
		expect(anchors.has('use-it')).toBe(true);
	});

	it.each(['CLAUDE.md', 'AGENTS.md'])('%s is a link to the developer guidance', async (name) => {
		expect(await readlink(join(ROOT, name))).toBe('docs/DEVELOPING.md');
	});
});
