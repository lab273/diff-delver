/**
 * A release asking GitHub, at most once a day, for the newest release of diff
 * delver (DESIGN 2, "Upgrades"; DESIGN 9), so its pages and the command can
 * say when a newer one is out.
 *
 * It asks GitHub's REST API for the repository's latest release
 * (`GET /repos/lab273/diff-delver/releases/latest`), the release the
 * download address `releases/latest/download/diff-delver.tgz` gives and so
 * the one `diff-delver upgrade` would install. That answer is documented and
 * versioned, read with Zod, and needs no token for a public repository; the
 * address the download redirects to would say the same, but only as a
 * redirect GitHub does not promise to keep. It is asked anonymously: no
 * token, no cookie, a User-Agent that says only `diff-delver`, and nothing
 * about the person or their repositories; at once a day it is far within
 * what GitHub allows a computer without a sign-in.
 *
 * It asks only when the daemon is a release, only while the person's setting
 * allows it (`checkReleases`), and only when it was given where to ask
 * (`DaemonOptions.releases`): the command gives GitHub's address, tests a
 * stand-in's, and a daemon given none never asks. It asks from the daemon's
 * repeating check, never holding up its start or a request, within a time
 * limit. A failure is said once, in the log, and it asks again a day later.
 * When it last asked and what GitHub named are kept in the data folder, in
 * `release-check.json`, written whole, so a restart does not ask sooner.
 */
import { randomBytes } from 'node:crypto';
import { readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import type { Clock } from '#lib/core/clock.ts';
import type { CodeVersion } from '#lib/core/code-version.tiny.ts';
import {
	describeReleaseCheckFailed,
	newerRelease,
	NOTHING_ASKED,
	releaseCheckDue,
	RELEASES_REPOSITORY,
	type ReleaseRecord
} from '#lib/core/releases/newer-release.ts';
import {
	parseReleaseVersion,
	releaseOfCodeVersion,
	releaseOfTag,
	type ReleaseVersion
} from '#lib/core/release-version.tiny.ts';
import { parseTimestamp } from '#lib/core/timestamp.tiny.ts';
import type { DaemonLog } from '../daemon/daemon-log.ts';

/** Where a release asks for the newest release, and how long it waits for an answer. */
export interface ReleaseCheckOptions {
	/** The address of the latest release's answer, as GitHub's REST API gives it. */
	readonly address: string;
	readonly seconds: number;
}

/** GitHub's answer for the repository's latest release. */
export const LATEST_RELEASE_ADDRESS = `https://api.github.com/repos/${RELEASES_REPOSITORY}/releases/latest`;

/** How long GitHub has to answer. */
export const RELEASE_CHECK_SECONDS = 20;

/** The command's: GitHub itself. */
export function machineReleaseCheck(): ReleaseCheckOptions {
	return { address: LATEST_RELEASE_ADDRESS, seconds: RELEASE_CHECK_SECONDS };
}

export const RELEASE_FILE = 'release-check.json';

const RecordSchema = z.object({
	askedAt: z.number().nullable(),
	newest: z.string().nullable()
});

/** What the data folder remembers; nothing asked when there is no file or it cannot be read. */
export async function readReleaseRecord(dataDirectory: AbsolutePath): Promise<ReleaseRecord> {
	try {
		const read = RecordSchema.safeParse(
			JSON.parse(await readFile(join(dataDirectory, RELEASE_FILE), 'utf8'))
		);
		if (!read.success) return NOTHING_ASKED;
		const askedAt = read.data.askedAt === null ? undefined : parseTimestamp(read.data.askedAt);
		const newest = read.data.newest === null ? undefined : parseReleaseVersion(read.data.newest);
		return {
			askedAt: askedAt?.ok === true ? askedAt.value : undefined,
			newest: newest?.ok === true ? newest.value : undefined
		};
	} catch {
		return NOTHING_ASKED;
	}
}

/** Writes what the data folder remembers, whole: to a file beside it first, then in its place. */
async function writeReleaseRecord(
	dataDirectory: AbsolutePath,
	record: ReleaseRecord
): Promise<void> {
	const path = join(dataDirectory, RELEASE_FILE);
	const pending = `${path}.${randomBytes(6).toString('hex')}.pending`;
	try {
		await writeFile(
			pending,
			JSON.stringify({ askedAt: record.askedAt ?? null, newest: record.newest ?? null }),
			{ mode: 0o600 }
		);
		await rename(pending, path);
	} catch (error) {
		await rm(pending, { force: true }).catch(() => undefined);
		throw error;
	}
}

const LatestRelease = z.object({ tag_name: z.string() });

/** The newest release GitHub names, or why it could not be had. */
async function askLatest(
	options: ReleaseCheckOptions,
	stopped: AbortSignal
): Promise<{ ok: true; newest: ReleaseVersion } | { ok: false; reason: string }> {
	let response: Response;
	try {
		response = await fetch(options.address, {
			headers: {
				accept: 'application/vnd.github+json',
				'user-agent': 'diff-delver',
				'x-github-api-version': '2022-11-28'
			},
			credentials: 'omit',
			signal: AbortSignal.any([stopped, AbortSignal.timeout(options.seconds * 1000)])
		});
	} catch (error) {
		const timedOut = error instanceof Error && error.name === 'TimeoutError';
		return {
			ok: false,
			reason: timedOut
				? `no answer within ${String(options.seconds)} ${options.seconds === 1 ? 'second' : 'seconds'}`
				: `GitHub could not be reached: ${error instanceof Error ? error.message : String(error)}`
		};
	}
	if (!response.ok) {
		await response.body?.cancel().catch(() => undefined);
		return { ok: false, reason: `GitHub answered ${String(response.status)}` };
	}
	let body: unknown;
	try {
		body = await response.json();
	} catch {
		return { ok: false, reason: 'GitHub’s answer was not JSON' };
	}
	const read = LatestRelease.safeParse(body);
	const newest = read.success ? releaseOfTag(read.data.tag_name) : undefined;
	return newest === undefined
		? { ok: false, reason: 'GitHub named no release diff delver can read' }
		: { ok: true, newest };
}

export interface ReleaseCheck {
	/** The newest release GitHub named, when it is newer than this daemon's; whatever the setting. */
	newer(): ReleaseVersion | undefined;
	/** Asks GitHub when it is due and allowed; settles once that is done, or at once. */
	checkIfDue(): Promise<void>;
	/** Stops asking, cutting short an ask under way. */
	stop(): Promise<void>;
}

export interface ReleaseCheckSetup {
	readonly dataDirectory: AbsolutePath;
	readonly version: CodeVersion;
	readonly clock: Clock;
	readonly log: DaemonLog;
	/** Where to ask; undefined, never asked. */
	readonly options: ReleaseCheckOptions | undefined;
	/** Whether the person's setting allows asking, read each time it is due. */
	readonly allowed: () => boolean;
}

/** A daemon's asking, with what its data folder remembers of it. */
export async function releaseCheck(setup: ReleaseCheckSetup): Promise<ReleaseCheck> {
	let record = await readReleaseRecord(setup.dataDirectory);
	let asking: Promise<void> | undefined;
	const stopping = new AbortController();
	const { options } = setup;
	const isRelease = releaseOfCodeVersion(setup.version) !== undefined;
	const ask = async (to: ReleaseCheckOptions): Promise<void> => {
		const now = setup.clock.now();
		const asked = await askLatest(to, stopping.signal);
		if (stopping.signal.aborted) return;
		if (asked.ok) {
			const was = newerRelease(setup.version, record.newest);
			record = { askedAt: now, newest: asked.newest };
			const newer = newerRelease(setup.version, asked.newest);
			if (newer !== undefined && newer !== was) {
				setup.log(
					`diff delver ${newer} is out; this is ${String(releaseOfCodeVersion(setup.version))}.`
				);
			}
		} else {
			record = { askedAt: now, newest: record.newest };
			setup.log(describeReleaseCheckFailed(asked.reason));
		}
		await writeReleaseRecord(setup.dataDirectory, record).catch((error: unknown) => {
			setup.log(
				`diff delver could not remember when it last asked for its newest release, in ${RELEASE_FILE}: ${error instanceof Error ? error.message : String(error)}`
			);
		});
	};
	return {
		newer: () => newerRelease(setup.version, record.newest),
		checkIfDue: () => {
			if (asking !== undefined) return asking;
			if (options === undefined || !isRelease || stopping.signal.aborted) return Promise.resolve();
			if (!releaseCheckDue(record, setup.clock.now()) || !setup.allowed()) {
				return Promise.resolve();
			}
			asking = ask(options).finally(() => {
				asking = undefined;
			});
			return asking;
		},
		stop: async () => {
			stopping.abort();
			await asking;
		}
	};
}
