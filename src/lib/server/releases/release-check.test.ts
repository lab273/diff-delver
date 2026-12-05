/**
 * A daemon asking for the newest release (`release-check.ts`), against the
 * stand-in's answer (`release-stand-in.ts`), never GitHub: only a release
 * asks, at most once a day by its clock, anonymously, and only while the
 * setting allows it; a failure is one line of its log; and what the command
 * says of a newer release (`newerReleaseLine`).
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { settableClock, type SettableClock } from '#lib/core/clock.ts';
import { parseTimestamp } from '#lib/core/timestamp.tiny.ts';
import { RELEASE_CHECK_EVERY_MS } from '#lib/core/releases/newer-release.ts';
import { clientOf, testDaemon, version } from '../../../../tests/support/daemons.ts';
import { tempDirectory } from '../../../../tests/support/fixture-repos.ts';
import {
	startReleaseStandIn,
	type ReleaseStandIn,
	type ReleaseStandInState
} from '../../../../tests/support/release-stand-in.ts';
import { newerReleaseLine } from '../cli/outcome.ts';
import { RELEASE_FILE } from './release-check.ts';

function clock(): SettableClock {
	const time = parseTimestamp(Date.UTC(2026, 0, 15, 9, 30));
	if (!time.ok) throw new Error('bad time');
	return settableClock(time.value);
}

async function standIn(state: ReleaseStandInState): Promise<ReleaseStandIn> {
	const started = await startReleaseStandIn(state);
	onTestFinished(() => started.close());
	return started;
}

const NPX_COMMAND =
	'/home/someone/.npm/_npx/8441cbaa0729a68d/node_modules/diff-delver/bin/diff-delver.js';

describe('asking for the newest release', () => {
	it('asks once a day, anonymously, and remembers across a restart when it last asked', async () => {
		const github = await standIn({ tag: 'v0.3.0' });
		const dataDirectory = await tempDirectory();
		const time = clock();
		const lines: string[] = [];
		const options = {
			dataDirectory,
			clock: time,
			version: version('0.2.0+aaaaaaaaaaaa'),
			releases: github.options(),
			// The test runs the check when it chooses.
			repeat: () => () => undefined,
			log: (...parts: readonly unknown[]) => lines.push(parts.join(' '))
		};
		const first = await testDaemon(options);
		const client = clientOf(first);
		expect(await client.newerRelease()).toMatchObject({ ok: true, value: { newer: null } });
		await first.releases.checkIfDue();
		expect(github.requests).toHaveLength(1);
		const [asked] = github.requests;
		expect(asked?.headers['user-agent']).toBe('diff-delver');
		expect(asked?.headers['authorization']).toBeUndefined();
		expect(asked?.headers['cookie']).toBeUndefined();
		expect(first.releases.newer()).toBe('0.3.0');
		expect(await client.newerRelease()).toMatchObject({ ok: true, value: { newer: '0.3.0' } });
		expect(lines).toContain('diff delver 0.3.0 is out; this is 0.2.0.');
		// What the command says, by how this copy was run.
		expect(await newerReleaseLine(client, version('0.2.0+aaaaaaaaaaaa'), NPX_COMMAND)).toBe(
			'diff delver 0.3.0 is out; this is 0.2.0. To move to it, run npx https://github.com/lab273/diff-delver/releases/latest/download/diff-delver.tgz upgrade.'
		);
		expect(
			await newerReleaseLine(
				client,
				version('0.2.0+aaaaaaaaaaaa'),
				'/opt/diff-delver/bin/diff-delver.js'
			)
		).toBe(
			'diff delver 0.3.0 is out; this is 0.2.0. To move to it, see "Upgrading" in the README (https://github.com/lab273/diff-delver#upgrading).'
		);

		// Within the day, nothing more is asked.
		time.advance(RELEASE_CHECK_EVERY_MS - 1);
		await first.releases.checkIfDue();
		expect(github.requests).toHaveLength(1);
		await first.stop();
		expect(JSON.parse(await readFile(join(dataDirectory, RELEASE_FILE), 'utf8'))).toEqual({
			askedAt: Date.UTC(2026, 0, 15, 9, 30),
			newest: '0.3.0'
		});

		// A restart remembers when it asked, and what.
		const second = await testDaemon(options);
		expect(second.releases.newer()).toBe('0.3.0');
		await second.releases.checkIfDue();
		expect(github.requests).toHaveLength(1);
		github.set({ tag: 'v0.4.0' });
		time.advance(1);
		await second.releases.checkIfDue();
		expect(github.requests).toHaveLength(2);
		expect(second.releases.newer()).toBe('0.4.0');
	});

	it('never asks from a build that is no release, or while the person has turned it off', async () => {
		const github = await standIn({ tag: 'v0.3.0' });
		const dev = await testDaemon({
			version: version('0.0.1-dev+aaaaaaaaaaaa'),
			releases: github.options(),
			repeat: () => () => undefined
		});
		await dev.releases.checkIfDue();
		expect(github.requests).toHaveLength(0);

		const release = await testDaemon({
			clock: clock(),
			version: version('0.2.0+aaaaaaaaaaaa'),
			releases: github.options(),
			repeat: () => () => undefined
		});
		const client = clientOf(release);
		expect(await client.changeSetting({ name: 'check-releases', value: false })).toMatchObject({
			ok: true,
			value: { checkReleases: false }
		});
		await release.releases.checkIfDue();
		expect(github.requests).toHaveLength(0);
		// Turned on again, it asks, and the command hears of it; turned off, it hears nothing.
		await client.changeSetting({ name: 'check-releases', value: true });
		await release.releases.checkIfDue();
		expect(github.requests).toHaveLength(1);
		expect(await client.newerRelease()).toMatchObject({ ok: true, value: { newer: '0.3.0' } });
		await client.changeSetting({ name: 'check-releases', value: false });
		expect(await client.newerRelease()).toMatchObject({ ok: true, value: { newer: null } });
	});

	it('says nothing of a release that is not newer', async () => {
		const github = await standIn({ tag: 'v0.2.0' });
		const daemon = await testDaemon({
			clock: clock(),
			version: version('0.2.0+aaaaaaaaaaaa'),
			releases: github.options(),
			repeat: () => () => undefined
		});
		await daemon.releases.checkIfDue();
		expect(github.requests).toHaveLength(1);
		expect(daemon.releases.newer()).toBeUndefined();
		expect(
			await newerReleaseLine(clientOf(daemon), version('0.2.0+aaaaaaaaaaaa'), NPX_COMMAND)
		).toBeUndefined();
	});

	it('fails silently but for one line of its log, and asks again a day later', async () => {
		const github = await standIn({ status: 500 });
		const time = clock();
		const lines: string[] = [];
		const daemon = await testDaemon({
			clock: time,
			version: version('0.2.0+aaaaaaaaaaaa'),
			releases: github.options(1),
			repeat: () => () => undefined,
			log: (...parts) => lines.push(parts.join(' '))
		});
		await daemon.releases.checkIfDue();
		expect(lines.filter((line) => line.includes('newest release'))).toEqual([
			'diff delver could not ask GitHub for its newest release (GitHub answered 500); it asks again in a day.'
		]);
		expect(await clientOf(daemon).newerRelease()).toMatchObject({
			ok: true,
			value: { newer: null }
		});
		// No answer within the time limit is a failure too, said the same way.
		github.set({ hang: true });
		time.advance(RELEASE_CHECK_EVERY_MS);
		await daemon.releases.checkIfDue();
		expect(lines.filter((line) => line.includes('newest release'))).toEqual([
			'diff delver could not ask GitHub for its newest release (GitHub answered 500); it asks again in a day.',
			'diff delver could not ask GitHub for its newest release (no answer within 1 second); it asks again in a day.'
		]);
		expect(github.requests).toHaveLength(2);
		// Not sooner than a day after.
		github.set({ tag: 'v0.3.0' });
		await daemon.releases.checkIfDue();
		expect(github.requests).toHaveLength(2);
		time.advance(RELEASE_CHECK_EVERY_MS);
		await daemon.releases.checkIfDue();
		expect(daemon.releases.newer()).toBe('0.3.0');
	});
});
