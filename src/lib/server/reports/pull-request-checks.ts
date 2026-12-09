/**
 * Asking GitHub about pull requests politely, for the report service (DESIGN
 * 6.1): what GitHub last said of each pull request, kept so a page's check
 * asks at most every `PULL_REQUEST_CHECK_EVERY_MS` (signed out,
 * `PULL_REQUEST_CHECK_SIGNED_OUT_EVERY_MS`) and with the tag of its last
 * answer, and GitHub's refusals, one for too many requests kept for every
 * pull request of its host until GitHub said to try again; and who the
 * person is signed in as, for each sign-in, to say whether they opened a pull
 * request (DESIGN 8.6).
 */
import { createHash } from 'node:crypto';
import { authorshipOf, type PullRequestAuthorship } from '#lib/core/github/authorship.ts';
import type { GitHubAuthor } from '#lib/core/github/github-author.tiny.ts';
import type { GitHubToken } from '#lib/core/github/github-token.tiny.ts';
import { err, ok, type Result } from '#lib/core/result.ts';
import type { GitHubEtag } from '#lib/core/github/github-etag.tiny.ts';
import type { GitHubHost } from '#lib/core/github/github-host.tiny.ts';
import { pullRequestIdentityParts, type PullRequestRef } from '#lib/core/github/pull-request.ts';
import { timeBetween, type Timestamp } from '#lib/core/timestamp.tiny.ts';
import {
	readPullRequest,
	readSignedInLogin,
	type GitHubApiError,
	type GitHubRateLimited,
	type PullRequestDetails
} from '../sources/github/index.ts';
import type { ReportError } from './report-error.ts';
import type { ServiceContext } from './service-context.ts';

/**
 * How long, by the service's clock, what GitHub said of a pull request is
 * taken as still true by a page's check for changes, so a page that checks
 * often asks GitHub at most this often. Opening it and updating it, which a
 * person asks for, always ask again.
 */
export const PULL_REQUEST_CHECK_EVERY_MS = 60_000;

/**
 * How often a page's check asks GitHub when the person is not signed in:
 * GitHub allows a computer only 60 requests an hour then, and counts even
 * the answers that say nothing has changed.
 */
export const PULL_REQUEST_CHECK_SIGNED_OUT_EVERY_MS = 300_000;

/** How long to leave GitHub alone after it refused for too many requests without saying. */
const RATE_LIMIT_WAIT_SECONDS = 60;

/** Where a refusal for too many requests is kept: GitHub counts a host's requests by who asks. */
function rateLimitKey(host: GitHubHost, signedIn: boolean): string {
	return `${host}/${signedIn ? 'signed-in' : 'signed-out'}`;
}

/**
 * Who asks what GitHub says of a pull request: a page's check, which takes
 * what it said within the last minute (five, signed out); a person, who
 * opened it, updated it or ran the command, and is asked for now; or a
 * snapshot, which takes what was asked just before.
 */
export type GitHubAsking = 'check' | 'person' | 'just-asked';

/** What GitHub last said of a pull request, kept by the service. */
interface KeptPullRequest {
	/** When GitHub last gave its details, or said they had not changed. */
	readonly at: Timestamp;
	readonly details: PullRequestDetails;
	/** The tag of the answer that gave the details, to ask with next. */
	readonly etag: GitHubEtag | undefined;
	/** Whether it was last asked signed in, which says how often a page's check asks again. */
	readonly signedIn: boolean;
}

/**
 * Where the login a sign-in gives is kept: its host and a hash of its token,
 * so the token itself is never kept, and a token signs in as one account for
 * as long as it lasts, so signing in as someone else gives another key.
 */
function signInKey(host: GitHubHost, token: GitHubToken): string {
	return `${host}/${createHash('sha256').update(token).digest('hex')}`;
}

function checkEvery(signedIn: boolean): number {
	return signedIn ? PULL_REQUEST_CHECK_EVERY_MS : PULL_REQUEST_CHECK_SIGNED_OUT_EVERY_MS;
}

export class PullRequestChecks {
	readonly #context: ServiceContext;
	/** What GitHub last said of each pull request, by its identity, and when. */
	readonly #pullRequests = new Map<string, KeptPullRequest>();
	/**
	 * GitHub's last refusal to say of a pull request, other than for too many
	 * requests, by the pull request's identity: when, and for how many
	 * milliseconds it stands.
	 */
	readonly #pullRequestRefusals = new Map<
		string,
		{ readonly error: GitHubApiError; readonly at: Timestamp; readonly wait: number }
	>();
	/**
	 * GitHub's last refusal for too many requests, by host and whether it was
	 * asked signed in (`rateLimitKey`), since GitHub counts requests by account,
	 * or by computer for a person signed out, not by pull request: when, and for
	 * how many milliseconds it stands.
	 */
	readonly #rateLimits = new Map<
		string,
		{ readonly error: GitHubRateLimited; readonly at: Timestamp; readonly wait: number }
	>();

	/**
	 * Who each sign-in is, by `signInKey`: the login GitHub gave, kept while
	 * the daemon runs; or, when GitHub could not say, undefined, asked again
	 * after `PULL_REQUEST_CHECK_EVERY_MS`.
	 */
	readonly #signIns = new Map<
		string,
		{ readonly login: GitHubAuthor | undefined; readonly at: Timestamp }
	>();

	constructor(context: ServiceContext) {
		this.#context = context;
	}

	/**
	 * What GitHub says of a pull request, asked as `asking` says (see
	 * `GitHubAsking`), with the tag of its last answer so that an unchanged
	 * pull request costs a signed-in person nothing. A refusal is kept too: one
	 * for too many requests until GitHub said to try again, for every caller
	 * and every pull request of its host, while the person is signed in or out
	 * as they were when it was refused (`rateLimited`); any other for
	 * `PULL_REQUEST_CHECK_EVERY_MS`, for a page's checks of this pull request only.
	 */
	async details(
		ref: PullRequestRef,
		asking: GitHubAsking
	): Promise<Result<PullRequestDetails, ReportError>> {
		const key = pullRequestIdentityParts(ref).join('/');
		const now = this.#context.clock.now();
		const kept = this.#pullRequests.get(key);
		if (asking === 'just-asked' && kept !== undefined) return ok(kept.details);
		if (asking === 'check' && kept !== undefined && now - kept.at < checkEvery(kept.signedIn)) {
			return ok(kept.details);
		}
		const limited = await this.rateLimited(ref.repository.host);
		if (limited !== undefined) return err(limited);
		const refused = this.#pullRequestRefusals.get(key);
		if (
			asking === 'check' &&
			refused !== undefined &&
			timeBetween(refused.at, now) < refused.wait
		) {
			return err(refused.error);
		}
		const { signedIn, read } = await readPullRequest(this.#context.github, ref, now, kept?.etag);
		if (!read.ok) {
			const { error } = read;
			if (error.kind === 'GitHubRateLimited') this.noteRateLimit(error, now);
			else
				this.#pullRequestRefusals.set(key, { error, at: now, wait: PULL_REQUEST_CHECK_EVERY_MS });
			return read;
		}
		this.#pullRequestRefusals.delete(key);
		if (read.value.kind === 'not-modified') {
			if (kept === undefined) {
				return err({ kind: 'GitHubAnswerUnreadable', host: ref.repository.host, status: 304 });
			}
			this.#pullRequests.set(key, { ...kept, at: now, signedIn });
			return ok(kept.details);
		}
		const { details, etag } = read.value;
		this.#pullRequests.set(key, { at: now, details, etag, signedIn });
		return ok(details);
	}

	/**
	 * GitHub's refusal for too many requests to `host` that still stands for
	 * the person as they are now, signed in or out, with how long is left; or
	 * undefined, when GitHub may be asked. Whether they are signed in is asked
	 * only while a refusal stands, so that signing in, or out, asks GitHub
	 * again at once.
	 */
	async rateLimited(host: GitHubHost): Promise<GitHubRateLimited | undefined> {
		const now = this.#context.clock.now();
		let standing = false;
		for (const signedIn of [false, true]) {
			const key = rateLimitKey(host, signedIn);
			const limit = this.#rateLimits.get(key);
			if (limit === undefined) continue;
			if (timeBetween(limit.at, now) < limit.wait) standing = true;
			else this.#rateLimits.delete(key);
		}
		if (!standing) return undefined;
		const signedIn = (await this.#context.github.token(host)) !== undefined;
		const limit = this.#rateLimits.get(rateLimitKey(host, signedIn));
		if (limit === undefined) return undefined;
		const left = limit.wait - timeBetween(limit.at, now);
		return { ...limit.error, waitSeconds: Math.ceil(left / 1000) };
	}

	/** Keeps a refusal for too many requests until GitHub said to try again, or a minute. */
	noteRateLimit(error: GitHubApiError, now: Timestamp): void {
		if (error.kind !== 'GitHubRateLimited') return;
		this.#rateLimits.set(rateLimitKey(error.host, error.signedIn), {
			error,
			at: now,
			wait: (error.waitSeconds ?? RATE_LIMIT_WAIT_SECONDS) * 1000
		});
	}

	/**
	 * Whether the person signed in now opened the pull request, so the review
	 * panel offers no approval GitHub would refuse. The author is what a
	 * page's check last read (`details`, asked as `check`); who a sign-in is
	 * is asked of GitHub once per token, so this asks GitHub nothing more
	 * while the person stays signed in as they were. The token is asked for
	 * each time, so signing in as someone else is seen at once. `unknown`
	 * when they are signed out or GitHub cannot say.
	 */
	async authorship(ref: PullRequestRef): Promise<PullRequestAuthorship> {
		const details = await this.details(ref, 'check');
		if (!details.ok) return 'unknown';
		const { author } = details.value;
		if (author.kind !== 'account') return authorshipOf(author, undefined);
		const { host } = ref.repository;
		const token = await this.#context.github.token(host);
		if (token === undefined) return 'unknown';
		const key = signInKey(host, token);
		const now = this.#context.clock.now();
		const kept = this.#signIns.get(key);
		if (
			kept !== undefined &&
			(kept.login !== undefined || timeBetween(kept.at, now) < PULL_REQUEST_CHECK_EVERY_MS)
		) {
			return authorshipOf(author, kept.login);
		}
		if ((await this.rateLimited(host)) !== undefined) return 'unknown';
		const read = await readSignedInLogin(this.#context.github, ref.repository, token, now);
		if (!read.ok) this.noteRateLimit(read.error, now);
		const login = read.ok ? read.value : undefined;
		this.#signIns.set(key, { login, at: now });
		return authorshipOf(author, login);
	}

	/** What GitHub last said of a pull request, if it has been asked. */
	kept(ref: PullRequestRef): PullRequestDetails | undefined {
		return this.#pullRequests.get(pullRequestIdentityParts(ref).join('/'))?.details;
	}
}
