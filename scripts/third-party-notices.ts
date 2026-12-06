/**
 * The notices of the npm packages the build bundled, for the release package
 * (`licences/THIRD-PARTY-NOTICES.txt`, `scripts/release-package.ts`): each
 * package once, sorted by name and version, with the licence its package.json
 * declares and every licence, copying or notice file it carries, as it
 * carries them, so their copyright goes with the copy. Which packages were
 * bundled is what the build recorded (`scripts/bundled-packages.ts`), in each
 * of its output folders. The text holds no path and no time, so the same
 * build gives the same notices on any machine.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { err, ok, type Result } from '../src/lib/core/result.ts';
import { BUNDLED_PACKAGES_FILE } from './bundled-packages.ts';

/** The notices' name in the package's `licences/`. */
export const NOTICES_NAME = 'THIRD-PARTY-NOTICES.txt';

/** The build's output folders, each of which lists the packages it bundled. */
export const BUNDLING_OUTPUTS = ['client', 'server', 'cli'] as const;

/** A file of a package's top folder that holds its licence or a notice. */
const LICENCE_FILE = /^(licen[cs]e|copying|notice)([-._].*)?$/i;

/**
 * Packages whose bundled files are worth naming in the notices, since they
 * gather work of others: Shiki's grammars, each written for its language by
 * its own authors.
 */
const NAMED_FILES = new Map<string, string>([
	[
		'@shikijs/langs',
		"Grammars bundled, from Shiki's collection of TextMate grammars, each from its own project, whose source and licence the tm-grammars package lists"
	]
]);

export type NoticesError =
	| { readonly kind: 'NoBundledPackages'; readonly missing: string }
	| { readonly kind: 'PackageWithoutLicence'; readonly name: string; readonly detail: string };

/** One package as the notices give it. */
interface Notice {
	readonly name: string;
	readonly version: string;
	readonly licence: string;
	readonly files: readonly { readonly name: string; readonly text: string }[];
	readonly bundled: readonly string[];
}

function parsedJson(text: string): unknown {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

function fieldOf(value: unknown, name: string): unknown {
	if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
	return new Map(Object.entries(value)).get(name);
}

function textField(value: unknown, name: string): string | undefined {
	const field = fieldOf(value, name);
	return typeof field === 'string' && field !== '' ? field : undefined;
}

/** The licence a package.json declares: `license`, or the old `licenses` list or object. */
function declaredLicence(manifest: unknown): string | undefined {
	const licence = textField(manifest, 'license') ?? textField(fieldOf(manifest, 'license'), 'type');
	if (licence !== undefined) return licence;
	const old = fieldOf(manifest, 'licenses');
	const types = (Array.isArray(old) ? old : [old])
		.map((entry) => textField(entry, 'type'))
		.filter((type) => type !== undefined);
	return types.length === 0 ? undefined : types.join(' OR ');
}

/** The packages one output of the build lists, by their folders, with the files of each it bundled. */
async function listedPackages(
	root: string,
	output: string
): Promise<Result<readonly { folder: string; files: readonly string[] }[], NoticesError>> {
	const path = join('build', output, BUNDLED_PACKAGES_FILE);
	const listed = parsedJson(await readFile(join(root, path), 'utf8').catch(() => ''));
	if (!Array.isArray(listed)) return err({ kind: 'NoBundledPackages', missing: path });
	const packages: { folder: string; files: readonly string[] }[] = [];
	for (const entry of listed) {
		const folder = textField(entry, 'folder');
		const files = fieldOf(entry, 'files');
		if (folder === undefined || !Array.isArray(files)) {
			return err({ kind: 'NoBundledPackages', missing: path });
		}
		packages.push({ folder, files: files.filter((file) => typeof file === 'string') });
	}
	return ok(packages);
}

/** Every package the build in `root` bundled, once, with its licence. */
export async function bundledNotices(
	root: string
): Promise<Result<readonly Notice[], NoticesError>> {
	const notices = new Map<string, Notice>();
	for (const output of BUNDLING_OUTPUTS) {
		const listed = await listedPackages(root, output);
		if (!listed.ok) return listed;
		for (const { folder, files } of listed.value) {
			const manifest = parsedJson(
				await readFile(join(root, folder, 'package.json'), 'utf8').catch(() => '')
			);
			const name = textField(manifest, 'name');
			const version = textField(manifest, 'version');
			if (name === undefined || version === undefined) {
				return err({
					kind: 'PackageWithoutLicence',
					name: folder.slice(folder.lastIndexOf('node_modules/') + 'node_modules/'.length),
					detail: 'its package.json could not be read'
				});
			}
			const key = `${name}@${version}`;
			const known = notices.get(key);
			if (known !== undefined) {
				notices.set(key, { ...known, bundled: [...new Set([...known.bundled, ...files])].sort() });
				continue;
			}
			const licence = declaredLicence(manifest);
			if (licence === undefined) {
				return err({ kind: 'PackageWithoutLicence', name: key, detail: 'it declares no licence' });
			}
			const names = (await readdir(join(root, folder), { withFileTypes: true }).catch(() => []))
				.filter((entry) => entry.isFile() && LICENCE_FILE.test(entry.name))
				.map((entry) => entry.name)
				.sort();
			if (names.length === 0) {
				return err({
					kind: 'PackageWithoutLicence',
					name: key,
					detail: `it declares ${licence} but carries no licence file`
				});
			}
			const texts = [];
			for (const file of names) {
				const text = await readFile(join(root, folder, file), 'utf8').catch(() => undefined);
				if (text === undefined) {
					return err({
						kind: 'PackageWithoutLicence',
						name: key,
						detail: `its ${file} could not be read`
					});
				}
				texts.push({ name: file, text: text.replace(/\r\n?/g, '\n').trimEnd() });
			}
			notices.set(key, { name, version, licence, files: texts, bundled: [...files].sort() });
		}
	}
	return ok(
		[...notices.values()].sort((a, b) =>
			a.name === b.name ? (a.version < b.version ? -1 : 1) : a.name < b.name ? -1 : 1
		)
	);
}

const RULE = '='.repeat(72);

/** The notices as the package carries them. */
export function noticesText(notices: readonly Notice[]): string {
	const lines = [
		'diff delver: notices of the software it bundles',
		'',
		'diff delver is built with the npm packages below, parts of which are bundled',
		'into its build. Each is listed once, with its version, the licence its',
		'package declares, and the licence and notice files it carries, as it carries',
		'them. The fonts it bundles are under the licences beside this file.',
		'',
		'Packages:',
		...notices.map((notice) => `  ${notice.name} ${notice.version} (${notice.licence})`)
	];
	for (const notice of notices) {
		lines.push('', RULE, `${notice.name} ${notice.version}`, `Licence: ${notice.licence}`);
		const named = NAMED_FILES.get(notice.name);
		if (named !== undefined) {
			const bundled = notice.bundled
				.map((file) => file.replace(/^dist\//, '').replace(/\.m?js$/, ''))
				.filter((file) => file !== 'index');
			lines.push(`${named}: ${bundled.join(', ')}.`);
		}
		for (const file of notice.files) {
			lines.push('', `----- ${file.name} -----`, '', file.text);
		}
	}
	return `${lines.join('\n')}\n`;
}

/** The notices of the build in `root`, as the package carries them. */
export async function thirdPartyNotices(root: string): Promise<Result<string, NoticesError>> {
	const notices = await bundledNotices(root);
	if (!notices.ok) return notices;
	return ok(noticesText(notices.value));
}
