import { MarkdownQuerySchema, type MarkdownColoursView } from '#lib/api/schemas.ts';
import { resolveEscapedPath } from '#lib/core/path-bytes.ts';
import { sideColoursView, serviceFailure } from '#lib/server/api/present.ts';
import { diffId, readQuery, unknownPath } from '#lib/server/api/request.ts';
import type { FenceColours } from '#lib/server/reports/index.ts';
import type { RequestHandler } from './$types';

function fencesView(fences: readonly FenceColours[] | undefined): MarkdownColoursView['old'] {
	if (fences === undefined) return null;
	return fences.flatMap(({ fence, colours }) => {
		const view = sideColoursView(colours);
		return view === null ? [] : [{ fence, colours: view }];
	});
}

/**
 * The colours of the fenced code blocks of each side of a changed Markdown
 * file of the version the page shows, by the language each fence names, for
 * drawing it rendered (DESIGN 8.4), read from diff delver's copy of the diff
 * and coloured as its code is. The page draws the blocks plain until they come.
 */
export const GET: RequestHandler = async ({ locals, params, url }) => {
	const id = diffId(params.id);
	if (!id.ok) return id.error;
	const query = readQuery(url, MarkdownQuerySchema);
	if (!query.ok) return query.error;
	const repoPath = resolveEscapedPath(query.value.path);
	if (repoPath === undefined) return unknownPath();
	const read = await locals.daemon.service.readMarkdownColours(
		id.value,
		query.value.version,
		repoPath
	);
	if (!read.ok) return serviceFailure(read.error);
	const body: MarkdownColoursView = {
		old: fencesView(read.value.old),
		new: fencesView(read.value.new)
	};
	return Response.json(body);
};
