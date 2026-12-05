/**
 * What the command does once it has a daemon: asks it to open something in the
 * folder the command runs in, and works out what to print and which page to
 * open. The command (`main.ts`) and the journeys both use this, so a journey
 * follows the command exactly as a person's terminal would.
 */
import { describeApiError, type ApiClient, type ApiError } from '#lib/api/client.ts';
import type { DiffSummary, OpenResponse, StartResponse } from '#lib/api/schemas.ts';
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import { describeTooOldForDaemon } from '#lib/core/cli/replaced-daemon.ts';
import type { CodeVersion } from '#lib/core/code-version.tiny.ts';
import type { Platform } from '#lib/core/data-directory.ts';
import type { ReviewerMessage } from '#lib/core/reviewer-message.tiny.ts';
import { describeNewerRelease } from '#lib/core/releases/newer-release.ts';
import { describeTailnetChange } from '#lib/core/tailscale/tailnet-state.ts';
import { describeTailscaleProblem, tailscaleOfferedOn } from '#lib/core/tailscale/tailscale.ts';
import type { FoundDaemon } from '../daemon/launcher.ts';
import {
	formatGitSourceSpec,
	parseGitSourceSpec,
	type GitSourceSpec
} from '#lib/core/sources/git-source-spec.ts';
import { formatSourceSpec, type SourceSpec } from '#lib/core/sources/source-spec.ts';

export interface CommandOutcome {
	/** What to print, one plain sentence per line. */
	readonly lines: readonly string[];
	/**
	 * The page to open: a path of the daemon, such as `/diffs/r_1`; undefined
	 * when there is none worth opening and the lines say everything.
	 */
	readonly page: string | undefined;
	/** 0 when what was asked for was done or explained; 1 when something went wrong. */
	readonly exitCode: 0 | 1;
}

/** The start page, which explains a folder: its choice of what to review, or why there is nothing, or not a repository. */
export function startPage(directory: AbsolutePath, asked?: GitSourceSpec): string {
	const query = new URLSearchParams({ directory });
	if (asked !== undefined) query.set('asked', formatGitSourceSpec(asked));
	return `/start?${query.toString()}`;
}

/** The choose page, where a person picks commits or a branch to review in a folder. */
export function choosePage(directory: AbsolutePath): string {
	return `/choose?${new URLSearchParams({ directory }).toString()}`;
}

/** A source as the API sends it, which it formatted from a valid one. */
function parsedSource(text: string): GitSourceSpec | undefined {
	const spec = parseGitSourceSpec(text);
	return spec.ok ? spec.value : undefined;
}

/**
 * A diff's size inside a sentence, its tests apart and its binary files after
 * them: "3 files changed, 40 lines added and 12 removed, plus 6 added in tests;
 * 1 binary file added (12 KB)". Only its first letter is lowered, so "KB" stays.
 */
function sizeInSentence(diff: DiffSummary): string {
	const size = `${diff.sizeText.charAt(0).toLowerCase()}${diff.sizeText.slice(1)}`;
	return diff.binaryText === null ? size : `${size}; ${diff.binaryText}`;
}

function described(
	response: StartResponse | OpenResponse,
	directory: AbsolutePath,
	asked: GitSourceSpec | undefined,
	pull = false
): CommandOutcome {
	switch (response.kind) {
		case 'opened': {
			const { diff } = response;
			const { update } = response;
			const lines = [
				!response.resumed
					? `${diff.title} in ${diff.repository}: ${sizeInSentence(diff)}.`
					: update === null
						? `${diff.title} in ${diff.repository}, opened again where you left it (${diff.progressText.toLowerCase()}). Nothing has changed since.`
						: `${diff.title} in ${diff.repository}, updated to ${pull ? 'the pull request as it is now on GitHub' : 'your files as they are now'} (version ${String(update.version)}). ${update.text}`
			];
			if (diff.leftOut > 0) {
				lines.push(
					`${diff.leftOut === 1 ? 'One file' : `${String(diff.leftOut)} files`} could not be included; the page says why.`
				);
			}
			return { lines, page: `/diffs/${diff.id}`, exitCode: 0 };
		}
		case 'choose':
			return {
				lines: [
					`Several changes could be reviewed in ${response.repository}; choose one in your browser.`
				],
				page: startPage(directory),
				exitCode: 0
			};
		case 'nothing':
			return {
				lines: [response.reason],
				page: startPage(directory, asked),
				exitCode: 0
			};
		case 'failed':
			// The page says what could not be opened and why, then what can be.
			return {
				lines: [response.problem],
				page: startPage(directory, parsedSource(response.source)),
				exitCode: 1
			};
	}
}

/** How the command words an error from the daemon; `describeApiError` unless it says more, as for a newer daemon. */
export type DescribeApiError = (error: ApiError) => ReviewerMessage;

/**
 * Whether an error means the daemon and this command do not understand each
 * other: an answer the command cannot read, or a request the daemon could not.
 */
function misunderstood(error: ApiError): boolean {
	switch (error.kind) {
		case 'unreadable':
			return true;
		case 'refused':
			return error.reason === 'BadRequest';
		case 'unreachable':
		case 'interrupted':
			return false;
	}
}

/**
 * How the command words errors from the daemon it found. A newer daemon may
 * answer in a way this older copy cannot read, or not read what it sends:
 * then this copy is too old, and the message says how to upgrade.
 */
export function describerFor(
	found: FoundDaemon,
	mine: CodeVersion,
	commandPath: string
): DescribeApiError {
	switch (found.kind) {
		case 'own':
		case 'replaced':
			return describeApiError;
		case 'newer':
		case 'database-newer':
			return (error) =>
				misunderstood(error)
					? describeTooOldForDaemon(found.version, mine, commandPath)
					: describeApiError(error);
	}
}

/** `diff-delver` with no arguments. */
export async function startOutcome(
	client: ApiClient,
	directory: AbsolutePath,
	describe: DescribeApiError = describeApiError
): Promise<CommandOutcome> {
	const started = await client.start({ directory });
	if (!started.ok) {
		return { lines: [describe(started.error)], page: startPage(directory), exitCode: 1 };
	}
	return described(started.value, directory, undefined);
}

/** `diff-delver open <source>`. */
export async function openOutcome(
	client: ApiClient,
	directory: AbsolutePath,
	source: SourceSpec,
	describe: DescribeApiError = describeApiError
): Promise<CommandOutcome> {
	const opened = await client.open({ directory, source: formatSourceSpec(source) });
	const asked = source.kind === 'pull-request' ? undefined : source;
	if (!opened.ok) {
		// The start page says what was asked for and why it could not be opened, then what can
		// be. Of a pull request only the lines say why, and no page is opened: one that did not
		// say it would leave the person wondering what happened.
		return {
			lines: [describe(opened.error)],
			page: asked === undefined ? undefined : startPage(directory, asked),
			exitCode: 1
		};
	}
	if (asked === undefined && opened.value.kind === 'nothing') {
		return { lines: [opened.value.reason], page: undefined, exitCode: 0 };
	}
	return described(opened.value, directory, asked, asked === undefined);
}

/** `diff-delver choose`: the choose page, once the folder is known to be a repository. */
export async function chooseOutcome(
	client: ApiClient,
	directory: AbsolutePath,
	describe: DescribeApiError = describeApiError
): Promise<CommandOutcome> {
	const found = await client.history({ directory, find: '' });
	if (!found.ok) {
		return { lines: [describe(found.error)], page: choosePage(directory), exitCode: 1 };
	}
	return {
		lines: [
			`Choose commits, or a whole branch, to review in ${found.value.repository}, in your browser.`
		],
		page: choosePage(directory),
		exitCode: 0
	};
}

/** What `--tailscale` says before the command carries on as it would without it. */
export interface TailnetOnOutcome {
	/** What to print, one plain sentence per line. */
	readonly lines: readonly string[];
	/** An error from the daemon, to print as one. */
	readonly error: ReviewerMessage | undefined;
}

/**
 * `--tailscale`: asks the daemon to serve on the person's tailnet too, on a
 * system where that is offered (DESIGN 9.2), and says what became of it:
 * where it is, and who can reach it, when it was turned on just now.
 */
export async function tailnetOnOutcome(
	client: ApiClient,
	platform: Platform,
	describe: DescribeApiError = describeApiError
): Promise<TailnetOnOutcome> {
	if (!tailscaleOfferedOn(platform)) {
		const notOffered = describeTailscaleProblem({ kind: 'not-offered', platform });
		return {
			lines: [`${notOffered} diff delver carries on without your tailnet.`],
			error: undefined
		};
	}
	const changed = await client.changeTailnet(true);
	return changed.ok
		? { lines: describeTailnetChange(changed.value), error: undefined }
		: { lines: [], error: describe(changed.error) };
}

/**
 * The one line the command says after what it opened when the daemon knows of
 * a newer release (`releases/newer-release.ts`), with how to move to it;
 * undefined when it knows of none, the person turned asking off, or the
 * daemon cannot say, as one from before it asked. The command never asks
 * GitHub itself. `commandPath` is the command's file with its links resolved.
 */
export async function newerReleaseLine(
	client: ApiClient,
	running: CodeVersion,
	commandPath: string
): Promise<ReviewerMessage | undefined> {
	const read = await client.newerRelease();
	if (!read.ok || read.value.newer === null) return undefined;
	return describeNewerRelease(read.value.newer, running, commandPath);
}
