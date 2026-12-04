/**
 * Why something the reviewer tried on a Delve's page was not done, said where
 * it was tried: a comment's box, a reply, the Ask box, an agent's note or
 * question, deleting a comment, or finishing. One refused because the Delve
 * was closed is said only until the page reads the Delve as open by a
 * request sent after the refusal arrived, its frame, a refresh or a tick,
 * since it is then no longer true; the reviewer tries again when they choose
 * (`Comments.refused`, `Comments.readOpen`). A read sent before it says
 * nothing of it: the Delve may have been closed after that read was answered.
 */
import { describeApiError, type ApiError } from '#lib/api/client.ts';
import { millisecondsOf, type Milliseconds } from '#lib/core/milliseconds.tiny.ts';
import type { ReviewerMessage } from '#lib/core/reviewer-message.tiny.ts';

/** Why something was refused, in words: because the Delve was closed, or for another reason. */
export type ChangeRefused =
	| { readonly kind: 'closed'; readonly words: ReviewerMessage }
	| { readonly kind: 'other'; readonly words: ReviewerMessage };

/** The daemon's refusal of a change, in words. */
export function refusalOf(error: ApiError): ChangeRefused {
	const words = describeApiError(error);
	return error.kind === 'refused' && error.reason === 'ReportClosed'
		? { kind: 'closed', words }
		: { kind: 'other', words };
}

/**
 * Now, by the page's own clock, which only goes forward within one document:
 * when a request was sent, or a refusal arrived, so the two can be compared.
 */
export function pageNow(): Milliseconds {
	return millisecondsOf(performance.now());
}

/** What is said of a refusal, while it is still true. */
export class Said {
	readonly #words: ReviewerMessage;
	readonly #stillTrue: () => boolean;

	/** `stillTrue` is read each time, so what is drawn of it changes as it does. */
	constructor(words: ReviewerMessage, stillTrue: () => boolean = () => true) {
		this.#words = words;
		this.#stillTrue = stillTrue;
	}

	/** The words, or none once they are no longer true. */
	get words(): ReviewerMessage | undefined {
		return this.#stillTrue() ? this.#words : undefined;
	}
}

/** The words of what may be said, none when nothing is. */
export function wordsOf(said: Said | undefined): string {
	return said?.words ?? '';
}
