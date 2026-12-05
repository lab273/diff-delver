import { describe, expect, it } from 'vitest';
import { parseReleaseVersion, type ReleaseVersion } from '../release-version.tiny.ts';
import { copyKindOf, describeNotUpgraded, describeUpgraded, UPGRADE_COMMAND } from './upgrade.ts';

function release(text: string): ReleaseVersion {
	const parsed = parseReleaseVersion(text);
	if (!parsed.ok) throw new Error(text);
	return parsed.value;
}

describe('which kind of copy is running', () => {
	it("knows npx's copy only in the form npx installs a package from an address", () => {
		expect(
			copyKindOf(
				'/home/someone/.npm/_npx/8441cbaa0729a68d/node_modules/diff-delver/bin/diff-delver.js'
			)
		).toEqual({ kind: 'npx', folder: '/home/someone/.npm/_npx/8441cbaa0729a68d' });
		for (const path of [
			// Not the package's own folder, or not its command.
			'/home/someone/.npm/_npx/8441cbaa0729a68d/node_modules/other/bin/diff-delver.js',
			'/home/someone/.npm/_npx/8441cbaa0729a68d/diff-delver.js',
			// Not a hash as npx names its folders.
			'/home/someone/.npm/_npx/8441/node_modules/diff-delver/bin/diff-delver.js',
			'/home/someone/.npm/_npx/../node_modules/diff-delver/bin/diff-delver.js'
		]) {
			expect(copyKindOf(path)).toEqual({
				kind: 'npx-unclear',
				path,
				npx: '/home/someone/.npm/_npx'
			});
		}
	});

	it("names the _npx folder a copy that is not plainly npx's runs from, wherever npx's cache is", () => {
		const copy = copyKindOf('/var/cache/npm/_npx/8441/node_modules/diff-delver/bin/diff-delver.js');
		expect(copy).toEqual({
			kind: 'npx-unclear',
			path: '/var/cache/npm/_npx/8441/node_modules/diff-delver/bin/diff-delver.js',
			npx: '/var/cache/npm/_npx'
		});
		if (copy.kind !== 'npx-unclear') throw new Error(copy.kind);
		expect(describeNotUpgraded(copy)).toContain('rm -rf /var/cache/npm/_npx, then run');
	});

	it("tells pnpm dlx's copy, a global install and a clone's build apart", () => {
		expect(
			copyKindOf(
				'/home/someone/.cache/pnpm/dlx/abc123/19a-2b/node_modules/diff-delver/bin/diff-delver.js'
			)
		).toEqual({ kind: 'pnpm-dlx', folder: '/home/someone/.cache/pnpm/dlx/abc123' });
		expect(copyKindOf('/usr/local/lib/node_modules/diff-delver/bin/diff-delver.js')).toEqual({
			kind: 'npm-global',
			folder: '/usr/local/lib/node_modules/diff-delver'
		});
		expect(copyKindOf('/home/someone/src/diff-delver/bin/diff-delver.js')).toEqual({
			kind: 'own',
			folder: '/home/someone/src/diff-delver'
		});
		expect(copyKindOf('/somewhere/else.js')).toEqual({ kind: 'own', folder: undefined });
	});
});

describe('what upgrade says', () => {
	it('is the command a newcomer runs, with upgrade after it', () => {
		expect(UPGRADE_COMMAND).toBe(
			'npx https://github.com/lab273/diff-delver/releases/latest/download/diff-delver.tgz upgrade'
		);
	});

	it('names the release installed, and the one it replaces', () => {
		expect(describeUpgraded(release('0.2.0'), release('0.3.0'))).toBe(
			'diff delver 0.3.0 is installed now, in place of 0.2.0. The next diff-delver command runs it and replaces an older diff delver that is still running, whose open pages offer to reload; an agent’s diff delver server runs it the next time the agent starts it.'
		);
		expect(describeUpgraded(release('0.3.0'), release('0.3.0'))).toBe(
			'diff delver 0.3.0 is still the newest release; npx has downloaded it again.'
		);
		expect(describeUpgraded(undefined, undefined)).toContain(
			'npx has downloaded the newest release of diff delver again.'
		);
	});
});
