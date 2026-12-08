/**
 * A repository whose README changed (DESIGN 8.4), built by real git, for the
 * Markdown route's tests and journey J32: a heading, a paragraph and a list
 * item changed, a section removed, a row added to a table, a fenced code
 * block, a `<details>`, pictures from the repository and from the web, a link
 * to another file, and footnotes, one of two lines, uncommitted on top of a
 * commit with the earlier one.
 */
import { drawn, encodePng, type Colour } from './png.ts';
import type { GitRepo } from './git-repo.ts';

const LEAF: Colour = [60, 150, 90, 255];
const CREAM: Colour = [250, 240, 215, 255];
const BROWN: Colour = [120, 80, 40, 255];

/** The shop's logo, a cup on a green ground: 64 × 40 pixels. */
export const LOGO = encodePng(
	drawn(64, 40, LEAF, [
		{ x: 20, y: 8, width: 24, height: 24, colour: CREAM },
		{ x: 24, y: 14, width: 16, height: 12, colour: BROWN },
		{ x: 44, y: 16, width: 6, height: 8, colour: CREAM }
	])
);

/** The README before the change. */
export const README_BEFORE = [
	'# Shop',
	'',
	'A small shop that sells tea.',
	'',
	'![The logo](images/logo.png)',
	'',
	'## Install',
	'',
	'Run the installer.',
	'',
	'## Usage',
	'',
	'- Add an item to the basket',
	'- Pay at the counter',
	'- Ask for a receipt',
	'',
	'## Old notes',
	'',
	'These notes are out of date and will go.',
	'',
	'| Size | Price |',
	'| ---- | ----: |',
	'| Small | 2 |',
	'| Large | 3 |',
	''
].join('\n');

/** The README after the change. */
export const README_AFTER = [
	'# Tea shop',
	'',
	'[![Build status](https://img.shields.io/badge/build-passing-green)](https://ci.example.com/shop)',
	'',
	'A small shop that sells tea and cake, open every day.',
	'',
	"![The shop's logo](images/logo.png)",
	'',
	'## Install',
	'',
	'Run the installer. The [guide](docs/guide.md) says more, as does [Usage](#usage).',
	'',
	'## Usage',
	'',
	'- Add an item to the basket',
	'- Pay at the till or online',
	'- Ask for a receipt',
	'',
	'| Size | Price |',
	'| ---- | ----: |',
	'| Small | 2 |',
	'| Large | 3 |',
	'| Huge | 5 |',
	'',
	'```js',
	'const price = basket.total();',
	'```',
	'',
	'<details>',
	'<summary>Opening hours</summary>',
	'',
	'Every day but **Sunday**, <kbd>9</kbd> to <kbd>5</kbd>.',
	'</details>',
	'',
	'![The old map](images/map.png)',
	'',
	'Prices include tax.[^tax] Cake is baked daily.[^cake]',
	'',
	'[^tax]: At the rate of the day.',
	'[^cake]: But not on Sunday,',
	'    when the shop is shut.',
	''
].join('\n');

export async function buildReadme(repo: GitRepo): Promise<void> {
	await repo.write('images/logo.png', LOGO);
	await repo.write('docs/guide.md', '# Guide\n\nHow to run the shop.\n');
	await repo.write('README.md', README_BEFORE);
	await repo.commit('Add the README');
	await repo.write('README.md', README_AFTER);
}
