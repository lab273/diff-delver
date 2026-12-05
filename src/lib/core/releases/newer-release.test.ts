import { describe, expect, it } from 'vitest';
import { parseCodeVersion, type CodeVersion } from '../code-version.tiny.ts';
import { parseReleaseVersion, type ReleaseVersion } from '../release-version.tiny.ts';
import { parseTimestamp, type Timestamp } from '../timestamp.tiny.ts';
import {
	newerRelease,
	releaseCheckDue,
	releasePageAddress,
	RELEASE_CHECK_EVERY_MS
} from './newer-release.ts';

function code(text: string): CodeVersion {
	const parsed = parseCodeVersion(text);
	if (!parsed.ok) throw new Error(text);
	return parsed.value;
}

function release(text: string): ReleaseVersion {
	const parsed = parseReleaseVersion(text);
	if (!parsed.ok) throw new Error(text);
	return parsed.value;
}

function at(time: number): Timestamp {
	const parsed = parseTimestamp(time);
	if (!parsed.ok) throw new Error(String(time));
	return parsed.value;
}

describe('when a release asks again', () => {
	const asked = at(1_000_000_000_000);
	it('asks when it never has, and a day after it last did, answered or not', () => {
		expect(releaseCheckDue({ askedAt: undefined, newest: undefined }, asked)).toBe(true);
		const record = { askedAt: asked, newest: release('0.2.0') };
		expect(releaseCheckDue(record, at(asked + RELEASE_CHECK_EVERY_MS - 1))).toBe(false);
		expect(releaseCheckDue(record, at(asked + RELEASE_CHECK_EVERY_MS))).toBe(true);
	});

	it('asks when it last asked at a time after now, as when the clock was set back', () => {
		expect(releaseCheckDue({ askedAt: asked, newest: undefined }, at(asked - 1))).toBe(true);
	});
});

describe('which release is newer', () => {
	it('is the newest only when it comes after the running release', () => {
		expect(newerRelease(code('0.2.0+aaaaaaaaaaaa'), release('0.10.0'))).toBe('0.10.0');
		expect(newerRelease(code('0.2.0+aaaaaaaaaaaa'), release('0.2.0'))).toBeUndefined();
		expect(newerRelease(code('0.2.0+aaaaaaaaaaaa'), release('0.1.9'))).toBeUndefined();
		expect(newerRelease(code('0.2.0+aaaaaaaaaaaa'), undefined)).toBeUndefined();
	});

	it('is never one for a build that is no release', () => {
		expect(newerRelease(code('0.0.1-dev+aaaaaaaaaaaa'), release('9.0.0'))).toBeUndefined();
	});

	it('is shown on GitHub at its tag', () => {
		expect(releasePageAddress(release('0.3.0'))).toBe(
			'https://github.com/lab273/diff-delver/releases/tag/v0.3.0'
		);
	});
});
