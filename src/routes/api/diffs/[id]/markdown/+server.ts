import { MarkdownQuerySchema, type MarkdownSideView } from '#lib/api/schemas.ts';
import { lineNumberOf } from '#lib/core/line-number.tiny.ts';
import { escapedRepoPath, resolveEscapedPath } from '#lib/core/path-bytes.ts';
import { serviceFailure } from '#lib/server/api/present.ts';
import { diffId, readQuery, unknownPath } from '#lib/server/api/request.ts';
import type { MarkdownSideText } from '#lib/server/reports/index.ts';
import type { RequestHandler } from './$types';

function sideView(side: MarkdownSideText | undefined): MarkdownSideView | null {
	if (side === undefined) return null;
	const path = escapedRepoPath(side.path);
	switch (side.kind) {
		case 'text':
			return {
				kind: 'text',
				path,
				lines: [...side.lines],
				changed: side.changed.intervals.map(({ first, last }) => ({
					first: lineNumberOf(first),
					last: lineNumberOf(last)
				}))
			};
		case 'large':
			return { kind: 'large', path, size: side.size, limit: side.limit };
		case 'binary':
			return { kind: 'binary', path };
	}
}

/**
 * Both sides of a changed file of the version the page shows, whole, as text,
 * with the lines the diff changes on each, for drawing a Markdown file
 * rendered (DESIGN 8.4), from diff delver's copy of the diff, never the
 * repository.
 */
export const GET: RequestHandler = async ({ locals, params, url }) => {
	const id = diffId(params.id);
	if (!id.ok) return id.error;
	const query = readQuery(url, MarkdownQuerySchema);
	if (!query.ok) return query.error;
	const repoPath = resolveEscapedPath(query.value.path);
	if (repoPath === undefined) return unknownPath();
	const read = await locals.daemon.service.readMarkdown(id.value, query.value.version, repoPath);
	if (!read.ok) return serviceFailure(read.error);
	return Response.json({ old: sideView(read.value.old), new: sideView(read.value.new) });
};
