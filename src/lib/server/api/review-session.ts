/**
 * Whether a request's browser may write the person's drafts (`canReview`),
 * and what a browser that may not is told. On the tailnet every browser may
 * (`tailnetContextOf` in `#lib/server/daemon/tailnet-listener.ts`).
 */
import { reviewerMessage } from '#lib/core/reviewer-message.tiny.ts';
import type { DaemonContext } from '#lib/server/daemon/context.ts';
import { failure } from './present.ts';

/** The browser's review grant, through the cookie path of the Origin gate. */
export function canReview(daemon: DaemonContext, request: Request): boolean {
	return (
		!request.headers.has('authorization') &&
		daemon.isReviewBrowser(request.headers.get('cookie') ?? undefined)
	);
}

/**
 * The answer to a browser that may read and tick but not do `action`: it was
 * let in by a link, such as an agent's, and not by a window diff delver opened.
 * It names the button on the page that asked: the one for `what`.
 */
export function reviewSessionRequired(action: string, what: 'comments' | 'deleting'): Response {
	return failure(
		403,
		'BrowserSessionRequired',
		reviewerMessage(
			`This browser was let in by a link, which is not enough to ${action}, so nothing was changed. Reload this page and press “Turn on ${what} in this browser”.`
		)
	);
}

/**
 * The answer to a browser that may read and tick but not see what `action`
 * names, the reviewer's own, as their finished reviews are: it says the one
 * button that turns review access on, and what the person can see instead.
 */
export function reviewSessionRequiredToSee(action: string, instead: string): Response {
	return failure(
		403,
		'BrowserSessionRequired',
		reviewerMessage(
			`This browser was let in by a link, which is not enough to ${action}: they are yours, as your reviews are. Press “Turn on comments in this browser” to see them here, or ${instead}.`
		)
	);
}
