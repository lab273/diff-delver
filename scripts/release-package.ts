/**
 * Packs the built diff delver into the tarball a release attaches
 * (`pnpm release:package`, docs/DEVELOPING.md "Releasing"):
 *
 *   node scripts/release-package.ts [--version <release>] [--out <folder>]
 *
 * It uses the build already in `build/`, as `pnpm build` or `pnpm verify` made
 * it, and never builds itself, so what is packed is what was tested. With
 * `--version`, the build must report that release (it does when it was made
 * with `DIFF_DELVER_RELEASE_VERSION` set to it); without, the package takes
 * whatever version the build reports, such as `0.0.1-dev`, which is how the
 * tests pack it.
 *
 * The folder (`release/` by default, ignored by git) gets:
 *   diff-delver.tgz         the package: bin, the build without its source maps
 *                           and what else it does not run (`leftOutOfPackage`),
 *                           LICENSE, README.md, the licences of the fonts the
 *                           build bundles (`licences/`, `fontLicences`), the
 *                           notices of the npm packages it bundles
 *                           (`licences/THIRD-PARTY-NOTICES.txt`,
 *                           `third-party-notices.ts`) and a package.json for it
 *   diff-delver.tgz.sha256  its checksum, as `sha256sum -c` reads it
 *   release-notes.md        what the release's page says
 *
 * The package.json is the repository's, cut down to what running needs: no
 * scripts (so installing it runs nothing), no development dependencies, and
 * still `"private": true`. It must list no dependencies, since the build bundles
 * everything; a package that needed a registry would not be the tested one.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
	cp,
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	rename,
	rm,
	stat,
	writeFile
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { parseAbsolutePath, type AbsolutePath } from '../src/lib/core/absolute-path.tiny.ts';
import { parseByteSize, type ByteSize } from '../src/lib/core/byte-size.tiny.ts';
import type { CodeVersion } from '../src/lib/core/code-version.tiny.ts';
import {
	isCalendarVersion,
	parseReleaseVersion,
	releaseOfCodeVersion,
	releaseTag,
	type ReleaseVersion
} from '../src/lib/core/release-version.tiny.ts';
import { err, ok, type Result } from '../src/lib/core/result.ts';
import { versionOfLine } from '../src/lib/core/cli/version-line.ts';
import { NOTICES_NAME, thirdPartyNotices, type NoticesError } from './third-party-notices.ts';

const run = promisify(execFile);

/** The repository on GitHub, whose releases hold the package. */
export const REPOSITORY = 'lab273/diff-delver';

/** The tarball's name in every release, so the latest one has a fixed address. */
export const TARBALL_NAME = 'diff-delver.tgz';
export const CHECKSUM_NAME = `${TARBALL_NAME}.sha256`;
export const NOTES_NAME = 'release-notes.md';

/** Where the newest release's tarball always is. */
export const LATEST_TARBALL_URL = `https://github.com/${REPOSITORY}/releases/latest/download/${TARBALL_NAME}`;

/** The command a newcomer runs. */
export const RUN_COMMAND = `npx ${LATEST_TARBALL_URL}`;

/** What the package holds, besides package.json: the build is copied without what it does not run. */
const CONTENTS = ['bin', 'build', 'LICENSE', 'README.md'] as const;

/** The folder of the package that holds the licences of the fonts the build bundles. */
export const LICENCES_FOLDER = 'licences';

/** A font file of the build, by its format alone. */
const FONT_FILE = /\.(woff2?|ttf|otf)$/;

/** A font file as Vite names it: the font package's file name, a hash, then its format. */
const HASHED_FONT = /^(.+)\.[A-Za-z0-9_-]{6,}\.(woff2?|ttf|otf)$/;

/** The font files under `folder`, by their paths relative to `root`, that the package holds. */
async function packedFonts(root: string, folder: string): Promise<readonly string[]> {
	const entries = await readdir(join(root, folder), { recursive: true, withFileTypes: true });
	return entries
		.filter((entry) => entry.isFile() && FONT_FILE.test(entry.name))
		.map((entry) => relative(root, join(entry.parentPath, entry.name)))
		.filter((path) => !leftOutOfPackage(path))
		.sort();
}

/** One font's licence, as the package holds it. */
export interface FontLicence {
	/** Its name in `licences/`, such as `Inter-OFL-1.1.txt`. */
	readonly name: string;
	/** The font package's own licence file, copied as it is. */
	readonly source: string;
}

/**
 * The licence of every font the build bundles, from the Fontsource package
 * each font file came from (`node_modules/@fontsource/<font>/files/`), so a
 * font upgraded brings its own licence and a font added brings its own too, or
 * packing stops. Each is named by the font's family and the licence its
 * package declares, and copied as the package has it, its copyright with it.
 */
export async function fontLicences(
	root: string
): Promise<Result<readonly FontLicence[], PackageError>> {
	const fontsource = join(root, 'node_modules', '@fontsource');
	const packages = (await readdir(fontsource).catch(() => [])).sort();
	const licences = new Map<string, FontLicence>();
	for (const font of await packedFonts(root, 'build')) {
		// The name the font package gives it: without Vite's hash, or as it is when it has none.
		const names = [...new Set([basename(font).replace(HASHED_FONT, '$1.$2'), basename(font)])];
		let found: FontLicence | undefined;
		for (const name of packages) {
			const folder = join(fontsource, name);
			let held = false;
			for (const file of names) {
				if ((await stat(join(folder, 'files', file)).catch(() => undefined)) !== undefined)
					held = true;
			}
			if (!held) continue;
			const manifest = parsedJson(
				await readFile(join(folder, 'package.json'), 'utf8').catch(() => '')
			);
			const metadata = parsedJson(
				await readFile(join(folder, 'metadata.json'), 'utf8').catch(() => '{}')
			);
			const licence = fieldOf(manifest, 'license');
			const family = fieldOf(metadata, 'family') ?? name;
			const source = join(folder, 'LICENSE');
			if (licence === undefined || (await stat(source).catch(() => undefined)) === undefined) {
				return err({ kind: 'FontWithoutLicence', font, detail: `@fontsource/${name} has none` });
			}
			found = { name: `${family.replace(/[^A-Za-z0-9]+/g, '-')}-${licence}.txt`, source };
			break;
		}
		if (found === undefined) {
			return err({ kind: 'FontWithoutLicence', font, detail: 'no @fontsource package holds it' });
		}
		licences.set(found.name, found);
	}
	return ok([...licences.values()].sort((a, b) => (a.name < b.name ? -1 : 1)));
}

function parsedJson(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

function fieldOf(value: unknown, name: string): string | undefined {
	if (typeof value !== 'object' || value === null || !(name in value)) return undefined;
	const field: unknown = new Map(Object.entries(value)).get(name);
	return typeof field === 'string' && field !== '' ? field : undefined;
}

/**
 * What of the build is left out of the package, by its path under the root:
 * source maps; the server build's copy of the pages' assets
 * (`build/server/_app`), which SvelteKit writes for styles it would inline, as
 * diff delver has it inline none, while the daemon serves the pages' assets from
 * `build/client`; and the `.vite/` folders, Vite's manifests and the lists of bundled
 * packages, which only the build and packing read.
 */
export function leftOutOfPackage(path: string): boolean {
	const parts = path.split(/[/\\]/);
	const normal = parts.join('/');
	return (
		normal.endsWith('.map') ||
		parts.includes('.vite') ||
		normal === 'build/server/_app' ||
		normal.startsWith('build/server/_app/')
	);
}

/** The build's files the command needs; their absence means there is no build. */
const BUILT = [
	join('build', 'cli', 'diff-delver.js'),
	join('build', 'cli', 'highlight-worker.js'),
	join('build', 'cli', 'code-worker.js'),
	join('build', 'handler.js')
];

export type PackageError =
	| { readonly kind: 'NoBuild'; readonly missing: string }
	| { readonly kind: 'BuildDoesNotRun'; readonly detail: string }
	| {
			readonly kind: 'WrongBuildVersion';
			readonly wanted: ReleaseVersion;
			readonly built: CodeVersion;
	  }
	| { readonly kind: 'UnreadablePackageJson'; readonly detail: string }
	| { readonly kind: 'HasDependencies'; readonly names: readonly string[] }
	| { readonly kind: 'FontWithoutLicence'; readonly font: string; readonly detail: string }
	| NoticesError
	| { readonly kind: 'PackFailed'; readonly detail: string };

/** What happened and what to do next, for the person packaging. */
export function describePackageError(error: PackageError): string {
	switch (error.kind) {
		case 'NoBuild':
			return `There is no build to pack: ${error.missing} is missing. Run pnpm build (for a release, with DIFF_DELVER_RELEASE_VERSION set to its version), then try again.`;
		case 'BuildDoesNotRun':
			return `The build in build/ did not say its version when asked (${error.detail}). Run pnpm build again, then try again.`;
		case 'WrongBuildVersion':
			return `The build in build/ is version ${error.built}, not release ${error.wanted}. Build it for this release with DIFF_DELVER_RELEASE_VERSION=${error.wanted} pnpm build, then try again.`;
		case 'UnreadablePackageJson':
			return `package.json could not be read (${error.detail}). Fix it, then try again.`;
		case 'HasDependencies':
			return `package.json lists dependencies (${error.names.join(', ')}), but the released package must need nothing from a registry. Move them to devDependencies, so the build bundles them, then build and try again.`;
		case 'FontWithoutLicence':
			return `The build bundles the font ${error.font}, but its licence could not be found (${error.detail}). Every font the package holds must carry its licence: bundle fonts from @fontsource packages, which hold a LICENSE, then build and try again.`;
		case 'NoBundledPackages':
			return `The build does not say which packages it bundled: ${error.missing} is missing or cannot be read. Run pnpm build again, then try again.`;
		case 'PackageWithoutLicence':
			return `The build bundles the package ${error.name}, but its licence could not be found (${error.detail}). Every package the build bundles must carry its licence: use a version or another package that carries its licence, then build and try again.`;
		case 'GrammarWithoutLicence':
			return `The build bundles Shiki's grammar ${error.grammar}, but its licence could not be found (${error.detail}). Every grammar the build bundles must carry its licence: if its project states one, add it to LICENCES_FOUND_BY_HAND in scripts/third-party-notices.ts, then try again.`;
		case 'CodeGrammarWithoutLicence':
			return `The build holds the tree-sitter grammar ${error.grammar}, but where it came from, with its licence, could not be found (${error.detail}). Take its grammar from an npm package the build lists, or for Kotlin's, run pnpm grammars:build, then build and try again.`;
		case 'GrammarListOutOfStep':
			return `Shiki's grammars were made from tm-grammars ${error.wanted}, but the tm-grammars installed (${error.installed}) does not match them: ${error.detail}. Their sources and licences would not be those of the grammars bundled. Pin the devDependency tm-grammars to the version within ${error.wanted} whose grammars are Shiki's, with pnpm add -D -E tm-grammars@<version>, then try again.`;
		case 'PackFailed':
			return `npm could not pack the package (${error.detail}). Check that npm, which comes with Node, works, then try again.`;
	}
}

/** The repository's package.json, cut down to what the released package needs. */
export function releasePackageJson(
	source: unknown,
	version: string
): Result<Record<string, unknown>, PackageError> {
	if (typeof source !== 'object' || source === null || Array.isArray(source)) {
		return err({ kind: 'UnreadablePackageJson', detail: 'it is not a JSON object' });
	}
	const fields = new Map<string, unknown>(Object.entries(source));
	const dependencies = fields.get('dependencies');
	if (typeof dependencies === 'object' && dependencies !== null) {
		const names = Object.keys(dependencies);
		if (names.length > 0) return err({ kind: 'HasDependencies', names });
	}
	const kept: Record<string, unknown> = {};
	for (const name of ['name', 'description', 'license', 'type', 'bin', 'engines']) {
		const value = fields.get(name);
		if (value === undefined) {
			return err({ kind: 'UnreadablePackageJson', detail: `it has no "${name}"` });
		}
		kept[name] = value;
	}
	return ok({
		name: kept['name'],
		// npm requires unpadded numeric fields. The CLI and git tag retain the display version.
		version: isCalendarVersion(version) ? version.split('.').map(Number).join('.') : version,
		description: kept['description'],
		license: kept['license'],
		private: true,
		repository: `github:${REPOSITORY}`,
		type: kept['type'],
		bin: kept['bin'],
		files: [...CONTENTS, LICENCES_FOLDER],
		engines: kept['engines'],
		// The command loads the app from the build by this name (src/build-handler.d.ts).
		imports: { '#build/handler.js': './build/handler.js' }
	});
}

/** What a release's page says. */
export function releaseNotes(version: ReleaseVersion | undefined): string {
	const pinned =
		version === undefined
			? undefined
			: `https://github.com/${REPOSITORY}/releases/download/${releaseTag(version)}/${TARBALL_NAME}`;
	return [
		`diff delver${version === undefined ? '' : ` ${version}`}: review a diff in your browser.`,
		'',
		'With Node 26 (or newer) and git, run this in a git repository with changes:',
		'',
		'```',
		RUN_COMMAND,
		'```',
		'',
		"That address always gives the newest release. npx asks once whether to install it, and then keeps the copy it installed first; to move to a newer release, run the same command with upgrade after it. If it says it does not know upgrade, that copy is older than the command: delete npx's copies with `rm -rf ~/.npm/_npx` and run it again.",
		...(pinned === undefined
			? []
			: ['', 'To run exactly this release:', '', '```', `npx ${pinned}`, '```']),
		'',
		`To check the download, compare it with ${CHECKSUM_NAME}: \`sha256sum -c ${CHECKSUM_NAME}\` in the folder holding both.`,
		'',
		'diff delver is not published to npm. This release ran every test (`pnpm verify`) on its commit before it was packed, and the packed package was installed and run before it was released.',
		''
	].join('\n');
}

export interface Packaged {
	readonly tarball: AbsolutePath;
	readonly size: ByteSize;
	readonly sha256: string;
	readonly version: CodeVersion;
}

function absolute(path: string): AbsolutePath {
	const parsed = parseAbsolutePath(resolve(path));
	if (!parsed.ok) throw new Error(`Not a path: ${path}`);
	return parsed.value;
}

function detailOf(error: unknown): string {
	const stderr =
		typeof error === 'object' && error !== null && 'stderr' in error ? String(error.stderr) : '';
	const message = error instanceof Error ? error.message : String(error);
	return (stderr.trim() || message).split('\n').slice(-3).join(' ');
}

/** The version the build in `root` reports, by running it. */
export async function builtVersion(root: AbsolutePath): Promise<Result<CodeVersion, PackageError>> {
	for (const path of BUILT) {
		if ((await stat(join(root, path)).catch(() => undefined)) === undefined) {
			return err({ kind: 'NoBuild', missing: path });
		}
	}
	try {
		const { stdout } = await run(process.execPath, [
			join(root, 'bin', 'diff-delver.js'),
			'--version'
		]);
		const version = versionOfLine(stdout);
		if (version === undefined)
			return err({ kind: 'BuildDoesNotRun', detail: `it printed "${stdout.trim()}"` });
		return ok(version);
	} catch (error) {
		return err({ kind: 'BuildDoesNotRun', detail: detailOf(error) });
	}
}

/** An environment for npm that asks nothing of the network and changes nothing of the machine's. */
function npmEnvironment(cache: string): NodeJS.ProcessEnv {
	return {
		...process.env,
		npm_config_cache: cache,
		npm_config_update_notifier: 'false',
		npm_config_audit: 'false',
		npm_config_fund: 'false'
	};
}

export async function packageRelease(options: {
	readonly root: AbsolutePath;
	readonly out: AbsolutePath;
	readonly version: ReleaseVersion | undefined;
}): Promise<Result<Packaged, PackageError>> {
	const { root, out } = options;
	const built = await builtVersion(root);
	if (!built.ok) return built;
	const release = releaseOfCodeVersion(built.value);
	if (options.version !== undefined && release !== options.version) {
		return err({ kind: 'WrongBuildVersion', wanted: options.version, built: built.value });
	}
	const packageVersion = built.value.split('+')[0] ?? built.value;
	let source: unknown;
	try {
		source = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
	} catch (error) {
		return err({ kind: 'UnreadablePackageJson', detail: detailOf(error) });
	}
	const manifest = releasePackageJson(source, packageVersion);
	if (!manifest.ok) return manifest;
	const licences = await fontLicences(root);
	if (!licences.ok) return licences;
	const notices = await thirdPartyNotices(root);
	if (!notices.ok) return notices;

	const scratch = await mkdtemp(join(tmpdir(), 'diff-delver-package-'));
	try {
		const stage = join(scratch, 'package');
		await mkdir(stage);
		for (const name of CONTENTS) {
			await cp(join(root, name), join(stage, name), {
				recursive: true,
				filter: (path) => !leftOutOfPackage(relative(root, path))
			});
		}
		await mkdir(join(stage, LICENCES_FOLDER));
		for (const licence of licences.value) {
			await cp(licence.source, join(stage, LICENCES_FOLDER, licence.name));
		}
		await writeFile(join(stage, LICENCES_FOLDER, NOTICES_NAME), notices.value);
		await writeFile(join(stage, 'package.json'), `${JSON.stringify(manifest.value, null, '\t')}\n`);
		await mkdir(out, { recursive: true });
		let packed: string;
		try {
			const { stdout } = await run(
				'npm',
				['pack', '--ignore-scripts', '--json', '--pack-destination', scratch],
				{ cwd: stage, env: npmEnvironment(join(scratch, 'npm-cache')) }
			);
			const listed: unknown = JSON.parse(stdout);
			const first: unknown = Array.isArray(listed) ? listed[0] : undefined;
			const filename =
				typeof first === 'object' && first !== null && 'filename' in first
					? first.filename
					: undefined;
			if (typeof filename !== 'string') {
				return err({ kind: 'PackFailed', detail: 'it did not say which file it wrote' });
			}
			packed = join(scratch, basename(filename));
		} catch (error) {
			return err({ kind: 'PackFailed', detail: detailOf(error) });
		}
		const tarball = join(out, TARBALL_NAME);
		await rename(packed, tarball).catch(async () => {
			await cp(packed, tarball);
		});
		const bytes = await readFile(tarball);
		const sha256 = createHash('sha256').update(bytes).digest('hex');
		await writeFile(join(out, CHECKSUM_NAME), `${sha256}  ${TARBALL_NAME}\n`);
		await writeFile(join(out, NOTES_NAME), releaseNotes(release));
		const size = parseByteSize(bytes.length);
		if (!size.ok) throw new Error('A file has no size.');
		return ok({ tarball: absolute(tarball), size: size.value, sha256, version: built.value });
	} finally {
		await rm(scratch, { recursive: true, force: true });
	}
}

function usage(problem: string): never {
	process.stderr.write(
		`${problem}\nUsage: node scripts/release-package.ts [--version <release, such as 2026.12.001>] [--out <folder>]\n`
	);
	process.exit(2);
}

async function main(args: readonly string[]): Promise<number> {
	let version: ReleaseVersion | undefined;
	let out = 'release';
	for (let i = 0; i < args.length; i += 1) {
		const arg = args[i];
		const next = args[i + 1];
		if (arg === '--version' && next !== undefined) {
			const parsed = parseReleaseVersion(next);
			if (!parsed.ok) {
				usage(`"${next}" is not a release version. Use YYYY.MM.PPP, such as 2026.12.001.`);
			}
			version = parsed.value;
			i += 1;
		} else if (arg === '--out' && next !== undefined) {
			out = next;
			i += 1;
		} else {
			usage(`"${arg ?? ''}" is not something this script takes.`);
		}
	}
	const root = absolute(join(import.meta.dirname, '..'));
	const packaged = await packageRelease({ root, out: absolute(out), version });
	if (!packaged.ok) {
		process.stderr.write(`${describePackageError(packaged.error)}\n`);
		return 1;
	}
	const { tarball, size, sha256 } = packaged.value;
	process.stdout.write(
		`Packed diff delver ${packaged.value.version} into ${tarball} (${String(Math.round(size / 1024))} KiB, sha256 ${sha256}).\nCheck it works with: pnpm release:check ${tarball}\n`
	);
	return 0;
}

if (import.meta.main) {
	process.exitCode = await main(process.argv.slice(2));
}
