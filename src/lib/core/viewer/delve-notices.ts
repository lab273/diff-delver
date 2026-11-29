/**
 * What a Delve's page has to say about the Delve, besides its diff (DESIGN
 * 8.2): which short notices its bar shows, in order of what matters most. The
 * bar shows the first with its one action and how many more there are; the
 * rest, and every explanation, are one press away. A normal state, such as an
 * open Delve whose files have not changed, has no notice.
 */
import type { ReviewNumber } from '../review-number.tiny.ts';
import { reviewerMessage, type ReviewerMessage } from '../reviewer-message.tiny.ts';
import type { RevisionNumber } from '../revision-number.tiny.ts';
import { countOf } from './words.ts';

/** What the page knows of the Delve that may be worth a notice. */
export interface DelveState {
	/** Something the person asked for did not work. */
	readonly problem: boolean;
	/** The daemon answering now is not the one that served the page: updated, or restarted and not letting it in. */
	readonly daemon: 'same' | 'updated' | 'restarted';
	/** The finished review the page shows the Delve as of. */
	readonly asOf: ReviewNumber | undefined;
	/** A newer version than the page shows. */
	readonly newer: RevisionNumber | undefined;
	readonly closed: boolean;
	/** What it follows has changed since this version: how many files of it, and whether it is a pull request. */
	readonly changed: { readonly files: number; readonly pullRequest: boolean } | undefined;
	readonly nothingLeft: boolean;
	readonly commentsOff: boolean;
	readonly checkFailed: boolean;
	/** How many files could not be included. */
	readonly leftOut: number;
}

export type NoticeKind =
	| 'problem'
	| 'daemon'
	| 'as-of'
	| 'newer'
	| 'closed'
	| 'changed'
	| 'nothing-left'
	| 'comments-off'
	| 'check-failed'
	| 'left-out';

export interface DelveNotice {
	readonly kind: NoticeKind;
	/** `info` for what is so, `attention` for what needs doing, `danger` for what failed. */
	readonly tone: 'info' | 'attention' | 'danger';
	/** As the bar shows it: a few words. */
	readonly words: ReviewerMessage;
}

/** The one notice of the Delve's own state: each stands in for those after it. */
function stateNotice(state: DelveState): DelveNotice | undefined {
	if (state.asOf !== undefined) {
		return {
			kind: 'as-of',
			tone: 'info',
			words: reviewerMessage(`As of review ${String(state.asOf)}`)
		};
	}
	if (state.newer !== undefined) {
		return {
			kind: 'newer',
			tone: 'attention',
			words: reviewerMessage(`Version ${String(state.newer)} is newer`)
		};
	}
	if (state.closed) {
		return { kind: 'closed', tone: 'attention', words: reviewerMessage('This Delve is closed') };
	}
	if (state.changed !== undefined) {
		const { files, pullRequest } = state.changed;
		return {
			kind: 'changed',
			tone: 'attention',
			words: reviewerMessage(
				pullRequest
					? 'The pull request has changed'
					: files === 0
						? 'Your files have changed'
						: `${countOf(files, 'file', 'files')} changed`
			)
		};
	}
	if (state.nothingLeft) {
		return {
			kind: 'nothing-left',
			tone: 'attention',
			words: reviewerMessage('Nothing left to review')
		};
	}
	return undefined;
}

/** The page's notices, what matters most first; none when all is as usual. */
export function delveNotices(state: DelveState): readonly DelveNotice[] {
	const notices: DelveNotice[] = [];
	if (state.problem) {
		notices.push({ kind: 'problem', tone: 'danger', words: reviewerMessage('That did not work') });
	}
	if (state.daemon !== 'same') {
		notices.push({
			kind: 'daemon',
			tone: 'attention',
			words: reviewerMessage(
				state.daemon === 'updated' ? 'diff delver was updated' : 'diff delver was restarted'
			)
		});
	}
	const own = stateNotice(state);
	if (own !== undefined) notices.push(own);
	if (state.commentsOff) {
		notices.push({
			kind: 'comments-off',
			tone: 'attention',
			words: reviewerMessage('Comments are off')
		});
	}
	if (state.checkFailed && own === undefined) {
		notices.push({
			kind: 'check-failed',
			tone: 'attention',
			words: reviewerMessage('Could not check for changes')
		});
	}
	if (state.leftOut > 0) {
		notices.push({
			kind: 'left-out',
			tone: 'attention',
			words: reviewerMessage(`${countOf(state.leftOut, 'file', 'files')} left out`)
		});
	}
	return notices;
}

/** What View is hiding, in words for its button, or undefined when nothing is hidden. */
export function describeHidden(hiding: {
	readonly reviewed: boolean;
	readonly whiteSpace: boolean;
	readonly notes: boolean;
}): ReviewerMessage | undefined {
	const said = [
		...(hiding.reviewed ? ['showing only what you have not reviewed'] : []),
		...(hiding.whiteSpace ? ['white-space changes hidden'] : []),
		...(hiding.notes ? ['agent notes hidden'] : [])
	];
	return said.length === 0 ? undefined : reviewerMessage(said.join(', '));
}
