/**
 * The notices of the npm packages the build bundled, for the release package
 * (`licences/THIRD-PARTY-NOTICES.txt`, `scripts/release-package.ts`): each
 * package once, sorted by name and version, with the licence its package.json
 * declares and every licence, copying or notice file it carries, as it
 * carries them, so their copyright goes with the copy. Which packages were
 * bundled is what the build recorded (`scripts/bundled-packages.ts`), in each
 * of its output folders. Shiki's grammars, which gather the work of many
 * projects, are each named with where it came from, its licence and that
 * licence's text, from the tm-grammars package Shiki's grammars were made
 * from (`grammarNotices`). The tree-sitter grammars the code worker reads
 * code with (`build/cli/grammars/`) are each named after the packages, with
 * where it came from: an npm package listed above, with its licence, or, for
 * the one diff delver builds itself, Kotlin's, the repository and commit its
 * record names and the grammar's LICENSE committed beside it
 * (`codeGrammarNotices`). The text holds no path and no time, so the same
 * build gives the same notices on any machine.
 */
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { err, ok, type Result } from '../src/lib/core/result.ts';
import { BUNDLED_PACKAGES_FILE } from './bundled-packages.ts';
import { BUILT_GRAMMARS_FOLDER } from './code-grammars.ts';
import { GRAMMARS, GRAMMARS_FOLDER } from '../src/lib/core/code/grammars.ts';
import { parseGrammarRecord } from '../src/lib/core/code/grammar-record.ts';

/** The notices' name in the package's `licences/`. */
export const NOTICES_NAME = 'THIRD-PARTY-NOTICES.txt';

/** The build's output folders, each of which lists the packages it bundled. */
export const BUNDLING_OUTPUTS = ['client', 'server', 'cli'] as const;

/** A file of a package's top folder that holds its licence or a notice. */
const LICENCE_FILE = /^(licen[cs]e|copying|notice)([-._].*)?$/i;

/** The package whose bundled files are Shiki's grammars, each from its own project. */
const GRAMMARS_PACKAGE = '@shikijs/langs';

/**
 * The package Shiki's grammars are made from, which lists each one's source and
 * licence (`index.js`) and carries their licence texts (`NOTICE`). It is a
 * devDependency pinned to the version Shiki's grammars were built from, one
 * within the range `@shikijs/langs` names in its own devDependencies, and each
 * grammar bundled is checked to be the same as tm-grammars' own copy of it
 * (`grammars/<name>.json`), so the sources and licences are those of what
 * was bundled.
 */
const GRAMMAR_LIST_PACKAGE = 'tm-grammars';

/** The words that introduce the grammars in the notices. */
const GRAMMARS_INTRODUCED =
	"Grammars bundled, from Shiki's collection of TextMate grammars, each from its own project";

/** The licence the TextMate bundles' READMEs give their files. */
const TEXTMATE_BUNDLE_LICENCE = [
	'Permission to copy, use, modify, sell and distribute this',
	'software is granted. This software is provided "as is" without',
	'express or implied warranty, and with no claim as to its',
	'suitability for any purpose.'
].join('\n');

/**
 * Grammars the build bundles whose licence tm-grammars does not list, each with
 * the project it was found in by hand, as the start of tm-grammars' `source`
 * for it, and what that project says instead. Each is used only for a grammar
 * from that project that tm-grammars lists no licence for. A grammar bundled
 * with no licence that is not here, or from another project, stops the
 * packing, as does an entry for a grammar tm-grammars now lists a licence for.
 */
const LICENCES_FOUND_BY_HAND = new Map<
	string,
	{ readonly project: string; readonly licence: string; readonly text: string }
>([
	[
		'toml',
		{
			project: 'https://github.com/textmate/toml.tmbundle/',
			licence: "TextMate bundles' licence, from the project's README",
			text: TEXTMATE_BUNDLE_LICENCE
		}
	],
	[
		'yaml',
		{
			project: 'https://github.com/textmate/yaml.tmbundle/',
			licence: "TextMate bundles' licence, from the project's README",
			text: TEXTMATE_BUNDLE_LICENCE
		}
	]
]);

export type NoticesError =
	| { readonly kind: 'NoBundledPackages'; readonly missing: string }
	| { readonly kind: 'PackageWithoutLicence'; readonly name: string; readonly detail: string }
	| { readonly kind: 'GrammarWithoutLicence'; readonly grammar: string; readonly detail: string }
	| {
			readonly kind: 'CodeGrammarWithoutLicence';
			readonly grammar: string;
			readonly detail: string;
	  }
	| {
			readonly kind: 'GrammarListOutOfStep';
			readonly wanted: string;
			readonly installed: string;
			readonly detail: string;
	  };

/** One of Shiki's grammars the build bundled, as the notices give it. */
interface Grammar {
	readonly name: string;
	readonly source: string;
	readonly licence: string;
}

/** The text of one licence, with the grammars it covers. */
interface GrammarLicence {
	readonly grammars: readonly string[];
	readonly licence: string;
	readonly from: string | undefined;
	readonly text: string;
}

/** Shiki's grammars the build bundled, with their licences. */
interface Grammars {
	readonly version: string;
	readonly grammars: readonly Grammar[];
	readonly licences: readonly GrammarLicence[];
}

/** One package as the notices give it. */
interface Notice {
	readonly name: string;
	readonly version: string;
	readonly licence: string;
	readonly files: readonly { readonly name: string; readonly text: string }[];
	readonly bundled: readonly string[];
	readonly grammars?: Grammars;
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

function byText(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

/** A file of `@shikijs/langs` that only gives another's grammar a second name. */
const ALIAS_FILE =
	/^\/\* Alias [\w.+#-]+ for [\w.+#-]+ \*\/\nexport \{ default \} from '\.\/[\w.+#-]+\.mjs'\n?$/;

/** A grammar a file of `@shikijs/langs` defines: its name, and the grammar as Shiki gives it. */
export interface DefinedGrammar {
	readonly name: string;
	readonly grammar: unknown;
}

/**
 * The grammar a file of `@shikijs/langs` defines, or none for an alias: its
 * grammar is JSON in a string literal, `JSON.parse("…")`. A file of any other
 * form is refused, so a change in how Shiki writes its files stops the packing
 * instead of leaving grammars out of the notices.
 */
export function grammarDefinedIn(text: string): Result<DefinedGrammar | undefined, string> {
	const literal = /JSON\.parse\(("(?:[^"\\]|\\.)*")\)/.exec(text)?.[1];
	if (literal === undefined) {
		return ALIAS_FILE.test(text) ? ok(undefined) : err('its grammar could not be found');
	}
	const inner = parsedJson(literal);
	const grammar = typeof inner === 'string' ? parsedJson(inner) : undefined;
	const name = textField(grammar, 'name');
	return name === undefined ? err('its grammar could not be read') : ok({ name, grammar });
}

/**
 * Whether a grammar Shiki bundled is tm-grammars' copy of it: every field of
 * tm-grammars' copy the same, the fields Shiki adds, such as `embeddedLangs`,
 * aside.
 */
export function sameGrammar(bundled: unknown, listed: unknown): boolean {
	if (typeof listed !== 'object' || listed === null || Array.isArray(listed)) return false;
	return Object.entries(listed).every(([field, value]) =>
		isDeepStrictEqual(fieldOf(bundled, field), value)
	);
}

/** One section of tm-grammars' NOTICE: the grammars' files it covers and its licence's text. */
interface NoticeSection {
	readonly files: readonly string[];
	readonly from: string;
	readonly text: string;
}

/**
 * tm-grammars' NOTICE read into its sections. Each starts with a rule of `=`,
 * then `Files:`, `License:` and `SPDX:` lines and a rule of `-`, then the text,
 * up to the next section. A NOTICE with no sections, or a section without its
 * files, its licence's address, its rule or its text, is refused, naming it.
 */
export function noticeSections(notice: string): Result<readonly NoticeSection[], string> {
	const lines = notice.replace(/\r\n?/g, '\n').split('\n');
	const starts = lines.flatMap((line, at) =>
		/^=+$/.test(line) && (lines[at + 1] ?? '').startsWith('Files:') ? [at] : []
	);
	if (starts.length === 0) return err('it has no sections');
	const sections: NoticeSection[] = [];
	for (const [index, start] of starts.entries()) {
		const end = starts[index + 1] ?? lines.length;
		const head = lines.slice(start + 1, end);
		const field = (name: string): string =>
			(head.find((line) => line.startsWith(`${name}:`)) ?? '').slice(name.length + 1).trim();
		const rule = head.findIndex((line) => /^-+$/.test(line));
		const files = field('Files')
			.split(',')
			.map((file) => file.trim())
			.filter((file) => file !== '');
		const from = field('License');
		const text =
			rule < 0
				? ''
				: head
						.slice(rule + 1)
						.join('\n')
						.replace(/^\n+/, '')
						.trimEnd();
		if (files.length === 0 || from === '' || text === '') {
			return err(`its section at line ${start + 1} could not be read`);
		}
		sections.push({ files, from, text });
	}
	return ok(sections);
}

/**
 * Every grammar the bundled files of `@shikijs/langs` define, with its source and
 * licence from tm-grammars, and the licences' texts, each once with the grammars
 * it covers.
 */
async function grammarNotices(
	root: string,
	folder: string,
	files: readonly string[]
): Promise<Result<Grammars, NoticesError>> {
	const listFolder = join(root, 'node_modules', GRAMMAR_LIST_PACKAGE);
	const langs = parsedJson(
		await readFile(join(root, folder, 'package.json'), 'utf8').catch(() => '')
	);
	const wanted =
		textField(fieldOf(langs, 'devDependencies'), GRAMMAR_LIST_PACKAGE) ?? 'an unknown version';
	const list = parsedJson(await readFile(join(listFolder, 'package.json'), 'utf8').catch(() => ''));
	const installed = textField(list, 'version') ?? 'none';
	const outOfStep = (detail: string): Result<never, NoticesError> =>
		err({ kind: 'GrammarListOutOfStep', wanted, installed, detail });
	if (installed === 'none') return outOfStep('it is not installed');
	const listed: unknown = await import(pathToFileURL(join(listFolder, 'index.js')).href).catch(
		() => undefined
	);
	if (listed === undefined) return outOfStep('its index.js could not be loaded');
	const entries = new Map<string, unknown>();
	for (const field of ['grammars', 'injections']) {
		const group = fieldOf(listed, field);
		for (const entry of Array.isArray(group) ? group : []) {
			const name = textField(entry, 'name');
			if (name !== undefined) entries.set(name, entry);
		}
	}
	const sections = noticeSections(
		await readFile(join(listFolder, 'NOTICE'), 'utf8').catch(() => '')
	);
	if (!sections.ok) return outOfStep(`its NOTICE could not be read: ${sections.error}`);
	const sectionOf = new Map(
		sections.value.flatMap((section) => section.files.map((file) => [file, section] as const))
	);

	const names = new Set<string>();
	for (const file of files) {
		const text = await readFile(join(root, folder, file), 'utf8').catch(() => undefined);
		const defined = text === undefined ? err('it could not be read') : grammarDefinedIn(text);
		if (!defined.ok) {
			return err({ kind: 'GrammarWithoutLicence', grammar: file, detail: defined.error });
		}
		if (defined.value === undefined) continue;
		const { name, grammar } = defined.value;
		const copy = parsedJson(
			await readFile(join(listFolder, 'grammars', `${name}.json`), 'utf8').catch(() => '')
		);
		if (!sameGrammar(grammar, copy)) {
			return outOfStep(
				copy === undefined
					? `it has no grammar ${name}`
					: `its grammar ${name} is not the one Shiki bundled`
			);
		}
		names.add(name);
	}
	if (names.size === 0) {
		return err({
			kind: 'GrammarWithoutLicence',
			grammar: GRAMMARS_PACKAGE,
			detail: 'none of its bundled files defines a grammar'
		});
	}

	const grammars: Grammar[] = [];
	const licences = new Map<
		string,
		{ licence: string; from: string | undefined; text: string; grammars: string[] }
	>();
	for (const name of [...names].sort(byText)) {
		const entry = entries.get(name);
		const source = textField(entry, 'source');
		if (source === undefined) {
			return err({
				kind: 'GrammarWithoutLicence',
				grammar: name,
				detail: `${GRAMMAR_LIST_PACKAGE} ${installed} does not list it`
			});
		}
		const declared = textField(entry, 'license');
		const section = sectionOf.get(`${name}.json`);
		const byHand = LICENCES_FOUND_BY_HAND.get(name);
		const refused = (detail: string): Result<never, NoticesError> =>
			err({ kind: 'GrammarWithoutLicence', grammar: name, detail });
		let found: { licence: string; from: string | undefined; text: string };
		if (declared !== undefined && byHand !== undefined) {
			return refused(
				`${GRAMMAR_LIST_PACKAGE} ${installed} now lists its licence, so take it out of LICENCES_FOUND_BY_HAND`
			);
		} else if (declared !== undefined) {
			if (section === undefined) {
				return refused(`${GRAMMAR_LIST_PACKAGE} ${installed} carries no text of its licence`);
			}
			found = { licence: declared, from: section.from, text: section.text };
		} else if (byHand === undefined) {
			return refused(`${GRAMMAR_LIST_PACKAGE} ${installed} lists no licence for it`);
		} else if (!source.startsWith(byHand.project)) {
			return refused(
				`its source is now ${source}, not ${byHand.project}, where its licence was found by hand`
			);
		} else {
			found = { licence: byHand.licence, from: undefined, text: byHand.text };
		}
		grammars.push({ name, source, licence: found.licence });
		const key = `${found.licence}\n${found.from ?? ''}\n${found.text}`;
		const known = licences.get(key);
		if (known === undefined) licences.set(key, { ...found, grammars: [name] });
		else known.grammars.push(name);
	}
	return ok({
		version: installed,
		grammars,
		licences: [...licences.values()].sort((a, b) =>
			byText(a.grammars[0] ?? '', b.grammars[0] ?? '')
		)
	});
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
	const folders = new Map<string, string>();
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
			folders.set(key, folder);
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
	for (const [key, notice] of notices) {
		const folder = folders.get(key);
		if (notice.name !== GRAMMARS_PACKAGE || folder === undefined) continue;
		const grammars = await grammarNotices(root, folder, notice.bundled);
		if (!grammars.ok) return grammars;
		notices.set(key, { ...notice, grammars: grammars.value });
	}
	return ok(
		[...notices.values()].sort((a, b) =>
			a.name === b.name ? (a.version < b.version ? -1 : 1) : a.name < b.name ? -1 : 1
		)
	);
}

const RULE = '='.repeat(72);

/** The words that introduce the tree-sitter grammars in the notices. */
const CODE_GRAMMARS_INTRODUCED =
	'Grammars bundled for reading code: tree-sitter grammars in WebAssembly, beside the code worker';

/**
 * The tree-sitter grammars the command's build holds (`build/cli/grammars/`),
 * as the notices give them: each with where it came from. One from an npm
 * package must be among the packages listed, which carry its licence; one
 * diff delver built must be the file its record describes, and its LICENSE
 * must be beside the record. A build with no grammars has none.
 */
async function codeGrammarNotices(
	root: string,
	notices: readonly Notice[]
): Promise<Result<readonly string[], NoticesError>> {
	const folder = join(root, 'build', 'cli', GRAMMARS_FOLDER);
	const files = (await readdir(folder).catch(() => [])).filter((file) => file.endsWith('.wasm'));
	if (files.length === 0) return ok([]);
	const lines: string[] = ['', RULE, `${CODE_GRAMMARS_INTRODUCED}:`];
	const licences: string[] = [];
	for (const file of files.sort(byText)) {
		const refused = (detail: string): Result<never, NoticesError> =>
			err({ kind: 'CodeGrammarWithoutLicence', grammar: file, detail });
		const grammar = GRAMMARS.find((each) => each.file === file);
		if (grammar === undefined)
			return refused('it is no grammar src/lib/core/code/grammars.ts names');
		switch (grammar.source.kind) {
			case 'package': {
				const name = grammar.source.name;
				const notice = notices.find((each) => each.name === name);
				if (notice === undefined || !notice.bundled.includes(file)) {
					return refused(`the package ${name} it comes from is not among those the build lists`);
				}
				lines.push(
					`  ${grammar.name}: ${file}, from the npm package ${name} ${notice.version}, above`
				);
				break;
			}
			case 'built': {
				const own = join(root, BUILT_GRAMMARS_FOLDER, grammar.name);
				const record = parseGrammarRecord(
					await readFile(join(own, 'grammar.json'), 'utf8').catch(() => '')
				);
				if (!record.ok) return refused(`its record cannot be read: ${record.error}`);
				const built = await readFile(join(folder, file));
				if (createHash('sha256').update(built).digest('hex') !== record.value.sha256) {
					return refused('the build holds another file than the one its record describes');
				}
				const licence = await readFile(join(own, 'LICENSE'), 'utf8').catch(() => '');
				if (licence.trim() === '') return refused(`there is no LICENSE beside its record`);
				const { repository, commit, cli } = record.value;
				lines.push(
					`  ${grammar.name}: ${file}, built from ${repository} at commit ${commit} with the tree-sitter CLI ${cli.version}, under the licence ${record.value.licence}`
				);
				licences.push(
					'',
					`----- LICENSE of the ${grammar.name} grammar, from ${repository} at commit ${commit} -----`,
					'',
					licence.replace(/\r\n?/g, '\n').trimEnd()
				);
				break;
			}
			default: {
				const never: never = grammar.source;
				return never;
			}
		}
	}
	return ok([...lines, ...licences]);
}

/** The grammars as the notices give them, after the package that bundles them. */
function grammarLines(grammars: Grammars): readonly string[] {
	return [
		'',
		`${GRAMMARS_INTRODUCED}, as ${GRAMMAR_LIST_PACKAGE} ${grammars.version} lists them, with its source and licence:`,
		...grammars.grammars.map(
			(grammar) => `  ${grammar.name} (${grammar.licence}): ${grammar.source}`
		),
		...grammars.licences.flatMap((licence) => [
			'',
			`----- Licence of the ${licence.grammars.length === 1 ? 'grammar' : 'grammars'} ${licence.grammars.join(', ')} (${licence.licence}${licence.from === undefined ? '' : `, from ${licence.from}`}) -----`,
			'',
			licence.text
		])
	];
}

/** The notices as the package carries them, the tree-sitter grammars' lines last. */
export function noticesText(
	notices: readonly Notice[],
	codeGrammars: readonly string[] = []
): string {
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
		for (const file of notice.files) {
			lines.push('', `----- ${file.name} -----`, '', file.text);
		}
		if (notice.grammars !== undefined) lines.push(...grammarLines(notice.grammars));
	}
	lines.push(...codeGrammars);
	return `${lines.join('\n')}\n`;
}

/** The notices of the build in `root`, as the package carries them. */
export async function thirdPartyNotices(root: string): Promise<Result<string, NoticesError>> {
	const notices = await bundledNotices(root);
	if (!notices.ok) return notices;
	const grammars = await codeGrammarNotices(root, notices.value);
	if (!grammars.ok) return grammars;
	return ok(noticesText(notices.value, grammars.value));
}
