/**
 * Markdown files drawn rendered, through the daemon (DESIGN 8.4): the route
 * that gives both sides of a changed file whole, with the lines the diff
 * changed on each, from the snapshot store, and the image route reading a
 * picture of a side's tree by its path, changed or not.
 */
import { describe, expect, it } from 'vitest';
import type { MarkdownSideView } from '#lib/api/schemas.ts';
import { escapedRepoPath } from '#lib/core/path-bytes.ts';
import { parseRepoPath } from '#lib/core/repo-path.tiny.ts';
import { parseRevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { MOST_MARKDOWN_BYTES } from '#lib/core/markdown/markdown-file.ts';
import {
	browserCookie,
	clientOf,
	rawRequest,
	testDaemon
} from '../../../../tests/support/daemons.ts';
import { defineFixture, useFixture } from '../../../../tests/support/fixture-repos.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';
import {
	buildReadme,
	LOGO,
	README_AFTER,
	README_BEFORE
} from '../../../../tests/support/markdown-fixtures.ts';

const RENAMED_BEFORE = '# Notes\n\nKept as they were.\n\nAnd this.\n';
const RENAMED_AFTER = '# Notes\n\nKept as they were.\n\nAnd this, and more.\n';

const CODE_BEFORE = '# Code\n\n```py\nprint("old")\n```\n';
const CODE_AFTER = [
	'# Code',
	'',
	'```ts',
	'const total = 1;',
	'```',
	'',
	'```klingon',
	'Qapla!',
	'```',
	'',
	'```',
	'plain',
	'```',
	'',
	'```json',
	`{"a": "${'x'.repeat(400)}"}`,
	'```',
	''
].join('\n');

const readme = defineFixture('readme-route', async (repo) => {
	await repo.write('CODE.md', CODE_BEFORE);
	// Committed with the README: one to rename, one to delete and one to make binary.
	await repo.write('docs/notes.md', RENAMED_BEFORE);
	await repo.write('GONE.md', '# Gone\n\nNothing of this stays.\n');
	await repo.write('binary.md', '# Text, for now\n');
	await buildReadme(repo);
	// A file added, one past the most drawn rendered, and those three changed.
	await repo.write('NEW.md', '# New\n\nAll of it.\n');
	await repo.write('large.md', `# Large\n\n${'x'.repeat(MOST_MARKDOWN_BYTES)}\n`);
	await repo.move('docs/notes.md', 'docs/kept-notes.md');
	await repo.write('docs/kept-notes.md', RENAMED_AFTER);
	await repo.remove('GONE.md');
	await repo.write('binary.md', new Uint8Array([0, 1, 2, 3, 0, 255]));
	await repo.write('CODE.md', CODE_AFTER);
});

/** The kind of error an answer of the daemon's says. */
async function errorKind(answer: Response): Promise<unknown> {
	const body: unknown = await answer.json();
	if (typeof body !== 'object' || body === null || !('error' in body)) return undefined;
	const error = body.error;
	return typeof error === 'object' && error !== null && 'kind' in error ? error.kind : undefined;
}

const path = (text: string) => escapedRepoPath(value(parseRepoPath(text)));
const version = value(parseRevisionNumber(1));

function changedLines(side: MarkdownSideView | null): number[] {
	if (side?.kind !== 'text') return [];
	return side.changed.flatMap(({ first, last }) =>
		Array.from({ length: last - first + 1 }, (_, i) => first + i)
	);
}

async function opened() {
	const repo = await useFixture(readme);
	const daemon = await testDaemon();
	const client = clientOf(daemon);
	const started = value(await client.start({ directory: repo.dir }));
	if (started.kind !== 'opened') throw new Error(started.kind);
	return { repo, daemon, client, id: started.diff.id };
}

describe('a Markdown file to draw rendered', () => {
	it('is given whole, both sides, with the lines the diff changed on each', async () => {
		const { client, id } = await opened();
		const sides = value(await client.readMarkdown(id, { version, path: path('README.md') }));
		expect(sides.old).toMatchObject({ kind: 'text', path: 'README.md' });
		expect(sides.new).toMatchObject({ kind: 'text', path: 'README.md' });
		expect(sides.old?.kind === 'text' ? sides.old.lines.join('\n') + '\n' : '').toBe(README_BEFORE);
		expect(sides.new?.kind === 'text' ? sides.new.lines.join('\n') + '\n' : '').toBe(README_AFTER);
		// The heading, and the old notes, went; the heading, the badge and what follows the table came.
		expect(changedLines(sides.old)).toEqual(expect.arrayContaining([1, 17, 19]));
		expect(changedLines(sides.old)).not.toContain(11);
		expect(changedLines(sides.new)).toEqual(expect.arrayContaining([1, 3, 5, 16, 23, 25, 35]));
		expect(changedLines(sides.new)).not.toContain(13);

		const added = value(await client.readMarkdown(id, { version, path: path('NEW.md') }));
		expect(added.old).toBeNull();
		expect(added.new).toMatchObject({ kind: 'text', changed: [{ first: 1, last: 3 }] });

		const deleted = value(await client.readMarkdown(id, { version, path: path('GONE.md') }));
		expect(deleted.new).toBeNull();
		expect(deleted.old).toMatchObject({ kind: 'text', changed: [{ first: 1, last: 3 }] });
	});

	it('gives a renamed file’s old side read at its old path', async () => {
		const { client, id } = await opened();
		const sides = value(
			await client.readMarkdown(id, { version, path: path('docs/kept-notes.md') })
		);
		expect(sides.old).toMatchObject({ kind: 'text', path: 'docs/notes.md' });
		expect(sides.new).toMatchObject({ kind: 'text', path: 'docs/kept-notes.md' });
		expect(sides.old?.kind === 'text' ? sides.old.lines.join('\n') + '\n' : '').toBe(
			RENAMED_BEFORE
		);
		expect(sides.new?.kind === 'text' ? sides.new.lines.join('\n') + '\n' : '').toBe(RENAMED_AFTER);
		expect(changedLines(sides.old)).toEqual([5]);
		expect(changedLines(sides.new)).toEqual([5]);
	});

	it('says a file the diff reads as binary is binary on each side, so not drawn rendered', async () => {
		const { client, id } = await opened();
		const sides = value(await client.readMarkdown(id, { version, path: path('binary.md') }));
		expect(sides.old).toEqual({ kind: 'binary', path: 'binary.md' });
		expect(sides.new).toEqual({ kind: 'binary', path: 'binary.md' });
	});

	it('is not given past the most drawn rendered, and is refused for a file not in the diff', async () => {
		const { client, id } = await opened();
		const large = value(await client.readMarkdown(id, { version, path: path('large.md') }));
		expect(large.old).toBeNull();
		expect(large.new).toMatchObject({ kind: 'large', limit: MOST_MARKDOWN_BYTES });
		const notChanged = await client.readMarkdown(id, { version, path: path('docs/guide.md') });
		expect(
			notChanged.ok || notChanged.error.kind !== 'refused' ? 'read' : notChanged.error.reason
		).toBe('FileNotInDiff');
	});

	it('is read only by a browser let in', async () => {
		const { daemon, id } = await opened();
		const stranger = await rawRequest(daemon.port, {
			path: `/api/diffs/${id}/markdown?version=1&path=README.md`
		});
		expect(stranger.status).toBe(403);
	});
});

describe('the colours of a Markdown file’s fenced code', () => {
	it('colours each fenced block by the language its fence names, on both sides, within the limits', async () => {
		const { client, id } = await opened();
		const colours = value(await client.readMarkdownColours(id, { version, path: path('CODE.md') }));
		// The side before: its one block, in Python.
		expect(colours.old?.map((f) => [f.fence, f.colours.kind])).toEqual([[0, 'coloured']]);
		// The side after: TypeScript coloured, the block too long a line on average plain, and the
		// blocks in a language diff delver does not colour, or none, not listed: they are drawn plain.
		expect(colours.new?.map((f) => [f.fence, f.colours])).toEqual([
			[0, expect.objectContaining({ kind: 'coloured' })],
			[3, { kind: 'plain', reason: 'minified' }]
		]);
		const typescript = colours.new?.[0]?.colours;
		const lines = typescript?.kind === 'coloured' ? typescript.lines : [];
		expect(lines.map((l) => l.number)).toEqual([1]);
		expect(lines[0]?.runs).toContainEqual({ start: 0, length: 5, kind: 'keyword' });
	});

	it('gives none for a side not drawn rendered, or a file not in the diff', async () => {
		const { client, id } = await opened();
		const large = value(await client.readMarkdownColours(id, { version, path: path('large.md') }));
		expect(large).toEqual({ old: null, new: null });
		const binary = value(
			await client.readMarkdownColours(id, { version, path: path('binary.md') })
		);
		expect(binary).toEqual({ old: null, new: null });
		const readmeColours = value(
			await client.readMarkdownColours(id, { version, path: path('README.md') })
		);
		expect(readmeColours.old).toEqual([]);
		expect(readmeColours.new?.map((f) => f.fence)).toEqual([0]);
		const notChanged = await client.readMarkdownColours(id, {
			version,
			path: path('docs/guide.md')
		});
		expect(
			notChanged.ok || notChanged.error.kind !== 'refused' ? 'read' : notChanged.error.reason
		).toBe('FileNotInDiff');
	});

	it('is read only by a browser let in', async () => {
		const { daemon, id } = await opened();
		const stranger = await rawRequest(daemon.port, {
			path: `/api/diffs/${id}/markdown/colours?version=1&path=CODE.md`
		});
		expect(stranger.status).toBe(403);
	});
});

describe('a picture of the tree', () => {
	it('is served by its path in a side, changed or not, as the diff’s images are', async () => {
		const { daemon, id } = await opened();
		const cookie = await browserCookie(daemon);
		const read = (query: string) =>
			fetch(`${daemon.origin}/api/diffs/${id}/image?version=1&tree=1&${query}`, {
				headers: { cookie }
			});
		for (const side of ['old', 'new']) {
			const logo = await read(`side=${side}&path=images/logo.png`);
			expect(logo.status).toBe(200);
			expect(logo.headers.get('content-type')).toBe('image/png');
			expect(logo.headers.get('content-security-policy')).toContain('sandbox');
			expect(new Uint8Array(await logo.arrayBuffer())).toEqual(LOGO);
		}

		// One not there, and a file that is no picture, are refused by their kind, which the page says.
		const missing = await read('side=new&path=images/map.png');
		expect(missing.status).toBe(404);
		expect(await errorKind(missing)).toBe('PathNotFound');
		const notPicture = await read('side=new&path=docs/guide.md');
		expect(await errorKind(notPicture)).toBe('NotAnImage');
		const folder = await read('side=new&path=images');
		expect(await errorKind(folder)).toBe('PathNotFound');
		// A path that climbs out of the tree is no path at all.
		const outside = await read('side=new&path=../secret.png');
		expect(outside.status).toBe(400);
		// Never beside the changes since.
		const compared = await read('side=old&path=images/logo.png&compare=version-1');
		expect(compared.status).toBe(400);
	});
});
