/**
 * Whether diff delver is on the person's tailnet, and what the command says of
 * it (DESIGN 9.2). The daemon holds the state and gives it through its API;
 * pages and the command read it.
 */
import type { TailnetAddress } from '../daemon/tailnet-address.tiny.ts';
import { reviewerMessage, type ReviewerMessage } from '../reviewer-message.tiny.ts';

/** Where diff delver is on the tailnet now. */
export type TailnetState =
	/** Not turned on, or turned off. */
	| { readonly kind: 'off' }
	/** Turned on, and the daemon is starting to serve there. */
	| { readonly kind: 'starting' }
	/** Served at `address`. */
	| { readonly kind: 'serving'; readonly address: TailnetAddress }
	/** Turned on, but it cannot serve there now, for `reason`; it tries again every minute. */
	| { readonly kind: 'not-serving'; readonly reason: ReviewerMessage };

/** What became of asking the daemon to turn serving on the tailnet on or off. */
export type TailnetChange =
	/** Served at `address`: turned on just now when `newly`, else it was already on. */
	| { readonly kind: 'serving'; readonly address: TailnetAddress; readonly newly: boolean }
	/** It could not serve, for `reason`: still on, and trying again, when it was on before. */
	| { readonly kind: 'refused'; readonly reason: ReviewerMessage; readonly stillOn: boolean }
	/** Turned off; whether it had been on. */
	| { readonly kind: 'off'; readonly wasOn: boolean };

/** How often a daemon that is on but not serving on the tailnet tries again, by its clock. */
export const TAILNET_RETRY_EVERY_MS = 60 * 1000;

/** Said once, when it is turned on. */
export const WHO_CAN_REACH = reviewerMessage(
	'Anyone who can reach this computer on your tailnet can read and review your Delves.'
);

/** Said once, when it is turned on. */
export const FIRST_PAGE_SLOWER = reviewerMessage(
	'The first page you open there can take a few seconds more, while Tailscale fetches this computer’s certificate.'
);

/** What the command prints after asking for the tailnet to be turned on or off. */
export function describeTailnetChange(change: TailnetChange): readonly ReviewerMessage[] {
	return tailnetChangeLines(change).map(reviewerMessage);
}

function tailnetChangeLines(change: TailnetChange): readonly string[] {
	switch (change.kind) {
		case 'serving':
			return change.newly
				? [
						`diff delver is on your tailnet too, at ${change.address}`,
						WHO_CAN_REACH,
						FIRST_PAGE_SLOWER,
						'It stays on until you run diff-delver tailscale off.'
					]
				: [`diff delver is on your tailnet, at ${change.address}`];
		case 'refused':
			return change.stillOn
				? [
						change.reason,
						'diff delver stays on for your tailnet, and tries again every minute; diff-delver tailscale off stops it.'
					]
				: [
						change.reason,
						'diff delver is not on your tailnet. Once that is done, run diff-delver --tailscale again.'
					];
		case 'off':
			return [
				change.wasOn
					? 'diff delver is no longer on your tailnet.'
					: 'diff delver was not on your tailnet.'
			];
	}
}

/** What `diff-delver tailscale` prints. */
export function describeTailnetState(state: TailnetState): readonly ReviewerMessage[] {
	return tailnetStateLines(state).map(reviewerMessage);
}

function tailnetStateLines(state: TailnetState): readonly string[] {
	switch (state.kind) {
		case 'off':
			return [
				'diff delver is not on your tailnet. Run diff-delver --tailscale to serve it there too.'
			];
		case 'starting':
			return [
				'diff delver is starting to serve on your tailnet. Run diff-delver tailscale again in a moment for its address.'
			];
		case 'serving':
			return [
				`diff delver is on your tailnet, at ${state.address}`,
				'Run diff-delver tailscale off to stop serving it there.'
			];
		case 'not-serving':
			return [
				'diff delver is on for your tailnet, but cannot serve there now.',
				state.reason,
				'It tries again every minute. Run diff-delver tailscale off to stop it.'
			];
	}
}

/** What the daemon's log says when it cannot serve on the tailnet though it is on. */
export function describeNotServing(reason: ReviewerMessage): string {
	return `diff delver cannot serve on your tailnet now: ${reason} It goes on serving on this computer, and tries again every minute.`;
}
