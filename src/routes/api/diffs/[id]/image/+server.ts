import { ImageQuerySchema } from '#lib/api/schemas.ts';
import { contentTypeOf } from '#lib/core/image/image-format.ts';
import { resolveEscapedPath } from '#lib/core/path-bytes.ts';
import { serviceFailure } from '#lib/server/api/present.ts';
import { diffId, readQuery, unknownPath } from '#lib/server/api/request.ts';
import { reviewsRefused } from '#lib/server/api/reviews.ts';
import type { RequestHandler } from './$types';

/**
 * One side of an image of the version the page shows, as it is, from diff
 * delver's copy of the diff (DESIGN 8.4), for the page's `<img>`. The bytes
 * are served with the content type they have, never sniffed for another,
 * and in a sandbox where nothing runs and nothing loads from elsewhere: an
 * SVG opened by its address runs no script and fetches nothing, as when it is
 * drawn by `<img>`, and draws the images and fonts it holds within itself.
 * The version's files never change, so the browser may keep it a while.
 * With `compare`, in the changes since a review or a version (DESIGN 6.5),
 * the old side is the file's earlier picture; since a finished review, only
 * for a browser that may read reviews, and never kept. With `apart` too, the
 * path is a file's in the changes since, as one they show apart, and both
 * sides are its pictures in them. With `tree`, the path is one of that side's
 * tree, for a picture a Markdown file shows (DESIGN 8.4), changed or not.
 */
export const GET: RequestHandler = async ({ locals, params, request, url }) => {
	const id = diffId(params.id);
	if (!id.ok) return id.error;
	const query = readQuery(url, ImageQuerySchema);
	if (!query.ok) return query.error;
	const { version, side, path, compare, apart, tree } = query.value;
	const reviewed = compare?.kind === 'review';
	if (reviewed) {
		const refused = reviewsRefused(locals.daemon, request);
		if (refused !== undefined) return refused;
	}
	const repoPath = resolveEscapedPath(path);
	if (repoPath === undefined) return unknownPath();
	const image =
		tree === '1'
			? await locals.daemon.service.readTreeImage(id.value, version, side, repoPath)
			: await locals.daemon.service.readImage(
					id.value,
					version,
					side,
					repoPath,
					compare,
					apart === '1'
				);
	if (!image.ok) return serviceFailure(image.error);
	return new Response(Buffer.from(image.value.bytes), {
		headers: {
			'Content-Type': contentTypeOf(image.value.format),
			'Content-Length': String(image.value.bytes.byteLength),
			'Content-Security-Policy':
				"default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; sandbox",
			'X-Content-Type-Options': 'nosniff',
			'Cache-Control': reviewed ? 'no-store' : 'private, max-age=3600'
		}
	});
};
