/**
 * The released package, without releasing: packs the build `pnpm verify` made,
 * as the release workflow does, and runs the same check the workflow runs before
 * it releases (install with npx from a local address, with only Node and git,
 * open a diff, stop), offline. A change that breaks the released package fails
 * here, long before anyone starts a release.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseAbsolutePath, type AbsolutePath } from '../src/lib/core/absolute-path.tiny.ts';
import { parseReleaseVersion, type ReleaseVersion } from '../src/lib/core/release-version.tiny.ts';
import { ensureBuild } from '../tests/support/build.ts';
import { tempDirectory } from '../tests/support/fixture-repos.ts';
import { codeHash } from './code-hash.ts';
import { checkPackage, describeCheckError, unexpectedEntries } from './release-check.ts';
import {
	CHECKSUM_NAME,
	describePackageError,
	fontLicences,
	LATEST_TARBALL_URL,
	leftOutOfPackage,
	NOTES_NAME,
	packageRelease,
	releaseNotes,
	releasePackageJson,
	RUN_COMMAND
} from './release-package.ts';

const ROOT = absolute(join(import.meta.dirname, '..'));

function absolute(path: string): AbsolutePath {
	const parsed = parseAbsolutePath(path);
	if (!parsed.ok) throw new Error(path);
	return parsed.value;
}

function release(text: string): ReleaseVersion {
	const parsed = parseReleaseVersion(text);
	if (!parsed.ok) throw new Error(text);
	return parsed.value;
}

describe('the released package', () => {
	it('packs from the build, installs with npx from an address with only Node and git, opens a diff and stops, offline', async () => {
		ensureBuild();
		const out = await tempDirectory();
		const packaged = await packageRelease({ root: ROOT, out, version: undefined });
		if (!packaged.ok) throw new Error(describePackageError(packaged.error));
		expect(packaged.value.version).toMatch(/^0\.0\.1-dev\+[0-9a-f]{12}$/);

		const bytes = await readFile(packaged.value.tarball);
		const sha256 = createHash('sha256').update(bytes).digest('hex');
		expect(packaged.value.sha256).toBe(sha256);
		expect(await readFile(join(out, CHECKSUM_NAME), 'utf8')).toBe(`${sha256}  diff-delver.tgz\n`);
		expect(await readFile(join(out, NOTES_NAME), 'utf8')).toContain(RUN_COMMAND);

		const checked = await checkPackage({ tarball: packaged.value.tarball, version: undefined });
		if (!checked.ok) throw new Error(describeCheckError(checked.error));
		expect(checked.value.version).toBe(packaged.value.version);
		expect(checked.value.downloaded).toBeGreaterThanOrEqual(bytes.length);
	});

	it('packs the same build into the same bytes every time, owned by nobody and dated by no clock', async () => {
		ensureBuild();
		const tarballs = [];
		for (const out of [await tempDirectory(), await tempDirectory()]) {
			const packaged = await packageRelease({ root: ROOT, out, version: undefined });
			if (!packaged.ok) throw new Error(describePackageError(packaged.error));
			tarballs.push(await readFile(packaged.value.tarball));
		}
		const [first, second] = tarballs;
		if (first === undefined || second === undefined) throw new Error('Nothing was packed.');
		expect(first.equals(second)).toBe(true);
		// gzip's header: no time (bytes 4 to 7) and no file name (flag 8).
		expect(first.readUInt32LE(4)).toBe(0);
		expect((first[3] ?? 0) & 0x08).toBe(0);
		// Each tar header: owner and group 0, and the same time for every entry.
		const tar = gunzipSync(first);
		// An octal field, which npm leaves empty for 0.
		const field = (at: number, length: number): number =>
			Number.parseInt(
				tar
					.subarray(at, at + length)
					.toString('latin1')
					.replace(/\0.*$/s, '')
					.trim() || '0',
				8
			);
		const times = new Set<number>();
		let entries = 0;
		for (let at = 0; at + 512 <= tar.length && tar[at] !== 0; entries += 1) {
			expect([field(at + 108, 8), field(at + 116, 8)]).toEqual([0, 0]);
			times.add(field(at + 136, 12));
			at += 512 + Math.ceil(field(at + 124, 12) / 512) * 512;
		}
		expect(entries).toBeGreaterThan(100);
		expect(times.size).toBe(1);
	});

	it('is built with a version made of its code, not the time it was built, and fonts as WOFF2 alone', async () => {
		ensureBuild();
		const version: unknown = JSON.parse(
			await readFile(join(ROOT, 'build', 'client', '_app', 'version.json'), 'utf8')
		);
		expect(version).toEqual({ version: codeHash(ROOT) });
		const assets = await readdir(join(ROOT, 'build', 'client', '_app', 'immutable', 'assets'));
		expect(assets.filter((name) => name.endsWith('.woff2')).length).toBeGreaterThan(0);
		expect(assets.filter((name) => name.endsWith('.woff'))).toEqual([]);
	});

	it('carries the licence of every font the build bundles, copied from the font package it came from', async () => {
		ensureBuild();
		const out = await tempDirectory();
		const packaged = await packageRelease({ root: ROOT, out, version: undefined });
		if (!packaged.ok) throw new Error(describePackageError(packaged.error));
		const unpacked = await tempDirectory();
		execFileSync('tar', ['-xzf', packaged.value.tarball, '-C', unpacked]);
		const folder = join(unpacked, 'package');
		const fonts = (await readdir(join(folder, 'build'), { recursive: true }))
			.filter((path) => /\.(woff2?|ttf|otf)$/.test(path))
			.sort();
		expect(fonts.length).toBeGreaterThan(0);
		const licences = new Map<string, string>();
		for (const name of await readdir(join(folder, 'licences'))) {
			licences.set(name, await readFile(join(folder, 'licences', name), 'utf8'));
		}
		// Which package each font came from, found here on its own, so a font from anywhere else fails.
		const fontsource = join(ROOT, 'node_modules', '@fontsource');
		const families = new Set<string>();
		for (const font of fonts) {
			const file =
				font
					.split('/')
					.at(-1)
					?.replace(/\.[A-Za-z0-9_-]+\.(\w+)$/, '.$1') ?? '';
			const holders: string[] = [];
			for (const name of await readdir(fontsource)) {
				const held = await readdir(join(fontsource, name, 'files')).catch((): string[] => []);
				if (held.includes(file)) holders.push(name);
			}
			expect(holders, font).toHaveLength(1);
			const holder = holders[0] ?? '';
			// The package's own file, unchanged, so the licence beside it is this font's.
			expect(
				(await readFile(join(folder, 'build', font))).equals(
					await readFile(join(fontsource, holder, 'files', file))
				),
				font
			).toBe(true);
			families.add(holder);
		}
		for (const family of families) {
			const licence = await readFile(join(fontsource, family, 'LICENSE'), 'utf8');
			expect(licence, family).toMatch(/SIL Open Font License,? (Version |v)1\.1/i);
			expect([...licences.values()], family).toContain(licence);
		}
		expect([...licences.keys()].sort()).toEqual([
			'Inter-OFL-1.1.txt',
			'Iosevka-OFL-1.1.txt',
			'JetBrains-Mono-OFL-1.1.txt'
		]);
		expect(licences.size).toBe(families.size);
		// No font inlined in a style, where neither packing nor this test would see it.
		const styles = (await readdir(join(folder, 'build'), { recursive: true })).filter((path) =>
			path.endsWith('.css')
		);
		for (const style of styles) {
			expect(await readFile(join(folder, 'build', style), 'utf8'), style).not.toContain(
				'data:font/'
			);
		}
	});

	it('refuses a build of another version than the release asked for', async () => {
		const packaged = await packageRelease({
			root: ROOT,
			out: await tempDirectory(),
			version: release('9.9.9')
		});
		expect(packaged.ok).toBe(false);
		if (packaged.ok) return;
		expect(packaged.error.kind).toBe('WrongBuildVersion');
		expect(describePackageError(packaged.error)).toContain(
			'DIFF_DELVER_RELEASE_VERSION=9.9.9 pnpm build'
		);
	});

	it('refuses a font of the build whose licence no font package holds', async () => {
		const root = await tempDirectory();
		const assets = join(root, 'build', 'client', '_app', 'immutable', 'assets');
		await mkdir(assets, { recursive: true });
		await writeFile(join(assets, 'other-latin-400-normal.Ab_9-x.woff2'), '');
		const licences = await fontLicences(root);
		expect(licences.ok ? undefined : licences.error).toEqual({
			kind: 'FontWithoutLicence',
			font: 'build/client/_app/immutable/assets/other-latin-400-normal.Ab_9-x.woff2',
			detail: 'no @fontsource package holds it'
		});
		const real = await fontLicences(ROOT);
		expect(real.ok ? real.value.map((licence) => licence.name) : real.error).toEqual([
			'Inter-OFL-1.1.txt',
			'Iosevka-OFL-1.1.txt',
			'JetBrains-Mono-OFL-1.1.txt'
		]);
	});

	it('refuses to pack when there is no build', async () => {
		const empty = await tempDirectory();
		const packaged = await packageRelease({ root: empty, out: empty, version: undefined });
		expect(packaged.ok).toBe(false);
		if (!packaged.ok) expect(packaged.error.kind).toBe('NoBuild');
	});

	it('refuses to check what is not a package of diff delver', async () => {
		const folder = await tempDirectory();
		const missing = await checkPackage({
			tarball: absolute(join(folder, 'none.tgz')),
			version: undefined
		});
		expect(missing.ok ? undefined : missing.error.kind).toBe('NoTarball');
		const junk = absolute(join(folder, 'junk.tgz'));
		await writeFile(junk, 'not a tarball');
		const unreadable = await checkPackage({ tarball: junk, version: undefined });
		expect(unreadable.ok ? undefined : unreadable.error.kind).toBe('StepFailed');
	});
});

describe('the released package.json', () => {
	const source = {
		name: 'diff-delver',
		version: '0.0.1',
		description: 'd',
		license: 'AGPL-3.0-only',
		private: true,
		type: 'module',
		bin: { 'diff-delver': 'bin/diff-delver.js' },
		engines: { node: '>=26' },
		scripts: { prepare: 'vite build' },
		devDependencies: { vite: '^8' },
		packageManager: 'pnpm@12'
	};

	it('keeps what running needs, stays private, and has no scripts or development dependencies', () => {
		const made = releasePackageJson(source, '0.2.0');
		expect(made).toEqual({
			ok: true,
			value: {
				name: 'diff-delver',
				version: '0.2.0',
				description: 'd',
				license: 'AGPL-3.0-only',
				private: true,
				repository: 'github:lab273/diff-delver',
				type: 'module',
				bin: { 'diff-delver': 'bin/diff-delver.js' },
				files: ['bin', 'build', 'LICENSE', 'README.md', 'licences'],
				engines: { node: '>=26' },
				imports: { '#build/handler.js': './build/handler.js' }
			}
		});
	});

	it('refuses dependencies, which a registry would have to supply', () => {
		const made = releasePackageJson({ ...source, dependencies: { zod: '^4' } }, '0.2.0');
		expect(made.ok).toBe(false);
		if (made.ok) return;
		expect(made.error).toEqual({ kind: 'HasDependencies', names: ['zod'] });
		expect(describePackageError(made.error)).toContain('Move them to devDependencies');
	});

	it('is the repository package.json, which lists no dependencies', async () => {
		const real: unknown = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
		expect(releasePackageJson(real, '0.2.0').ok).toBe(true);
	});
});

describe('what a released tarball may hold', () => {
	it("is package.json, the licence, the README, the fonts' licences, bin and the build, without what the build does not run", () => {
		expect(
			unexpectedEntries([
				'package/package.json',
				'package/LICENSE',
				'package/README.md',
				'package/licences/Inter-OFL-1.1.txt',
				'package/bin/diff-delver.js',
				'package/build/handler.js',
				'package/build/client/_app/immutable/a.js',
				'package/build/cli/diff-delver.js.map',
				'package/build/server/_app/immutable/assets/a.woff2',
				'package/build/server/.vite/manifest.json',
				'package/src/lib/core/result.ts',
				'package/tests/journeys/screenshots/a.png',
				'package/.beads/config.yaml',
				'package/build/node_modules/zod/index.js',
				'package/pnpm-lock.yaml'
			])
		).toEqual([
			'package/build/cli/diff-delver.js.map',
			'package/build/server/_app/immutable/assets/a.woff2',
			'package/build/server/.vite/manifest.json',
			'package/src/lib/core/result.ts',
			'package/tests/journeys/screenshots/a.png',
			'package/.beads/config.yaml',
			'package/build/node_modules/zod/index.js',
			'package/pnpm-lock.yaml'
		]);
	});
});

describe('what of the build is left out of the package', () => {
	it("is its source maps, the server build's copy of the pages' assets and Vite's manifests", () => {
		for (const path of [
			'build/cli/diff-delver.js.map',
			'build/server/_app',
			'build/server/_app/immutable/assets/inter-latin-400-normal.woff2',
			'build/server/.vite',
			'build/client/.vite/manifest.json'
		]) {
			expect(leftOutOfPackage(path), path).toBe(true);
		}
		for (const path of [
			'build/client/_app/immutable/assets/inter-latin-400-normal.woff2',
			'build/client/_app/version.json',
			'build/server/index.js',
			'build/server/chunks/internal.js',
			'build/cli/highlight-worker.js'
		]) {
			expect(leftOutOfPackage(path), path).toBe(false);
		}
	});
});

describe('release notes', () => {
	it('say how to run the newest release and exactly this one, and how to check the download', () => {
		const notes = releaseNotes(release('0.2.0'));
		expect(notes).toContain(`npx ${LATEST_TARBALL_URL}`);
		expect(notes).toContain(
			'npx https://github.com/lab273/diff-delver/releases/download/v0.2.0/diff-delver.tgz'
		);
		expect(notes).toContain('sha256sum -c diff-delver.tgz.sha256');
		expect(notes).toContain('not published to npm');
	});
});
