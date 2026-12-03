import { RepositorySearchQuerySchema, type RepositorySearchView } from '#lib/api/schemas.ts';
import { escapedRepoPath } from '#lib/core/path-bytes.ts';
import { serviceFailure } from '#lib/server/api/present.ts';
import { diffId, readQuery } from '#lib/server/api/request.ts';
import type { RequestHandler } from './$types';

/**
 * Searches the whole repository as the version the page shows has it, from
 * diff delver's copy of it with `git grep`: the files of its head tree and
 * those its diff deletes. The repository itself is not read. git is stopped
 * when the page that asked has gone.
 */
export const GET: RequestHandler = async ({ locals, params, url, request }) => {
	const id = diffId(params.id);
	if (!id.ok) return id.error;
	const query = readQuery(url, RepositorySearchQuerySchema);
	if (!query.ok) return query.error;
	const { version, text, matchCase } = query.value;
	const found = await locals.daemon.service.searchRepository(id.value, version, text, matchCase, {
		stopWhen: request.signal
	});
	if (!found.ok) return serviceFailure(found.error);
	const body: RepositorySearchView = {
		files: found.value.files.map((file) => ({
			path: escapedRepoPath(file.path),
			side: file.side,
			lines: file.lines.map((line) => ({
				number: line.number,
				text: line.text,
				cutBefore: line.cutBefore,
				cutAfter: line.cutAfter,
				marks: line.marks.map((m) => ({ start: m.start, length: m.length }))
			}))
		})),
		lines: found.value.lines,
		stopped: found.value.stopped ?? null
	};
	return Response.json(body);
};
