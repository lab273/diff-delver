import type { EntryCodeResponse } from '#lib/api/schemas.ts';
import { commandOnly } from '#lib/server/api/request.ts';
import { reviewerMessage } from '#lib/core/reviewer-message.tiny.ts';
import type { RequestHandler } from './$types';

/**
 * A new single-use code that lets a browser in, for the address the command
 * opens, so the daemon's token is never on a command line (DESIGN 9).
 */
export const POST: RequestHandler = ({ locals, request }) => {
	const refused = commandOnly(
		locals.daemon,
		request,
		reviewerMessage('Run diff-delver in a terminal to open a new review session.')
	);
	if (refused !== undefined) return refused;
	const body: EntryCodeResponse = { code: locals.daemon.entryCode() };
	return Response.json(body);
};
