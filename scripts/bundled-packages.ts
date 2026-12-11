/**
 * Which npm packages a build bundled, so packing the release can carry each
 * one's licence (`scripts/third-party-notices.ts`). The plugin here, in the
 * app's build (`vite.config.ts`) and the command's (`vite.cli.config.ts`),
 * looks at the chunks the bundler wrote and records every module of theirs
 * that came from a package, by the package's folder relative to the
 * repository and the module's file within it, in
 * `.vite/bundled-packages.json` beside them, which is left out of the package
 * as Vite's manifests are. Code Vite and Rolldown write in of their own, which
 * has no file under `node_modules`, is recorded as theirs; any other module
 * that is neither a package's nor the repository's stops the build.
 *
 * Files of a package a build copies as they are, rather than bundles, such as
 * the code worker's WebAssembly (`code-grammars.ts`), are given to the plugin
 * (`copied`) and recorded with the rest.
 *
 * The client's list is written where SvelteKit leaves out `.vite`, so the
 * app's adapter is wrapped to copy it into the build
 * (`withClientBundledPackages`).
 */
import { copyFileSync, mkdirSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, sep } from 'node:path';
import type { Adapter } from '@sveltejs/kit';
import type { Plugin } from 'vite';

/** Where each output folder of the build lists the packages it bundled. */
export const BUNDLED_PACKAGES_FILE = join('.vite', 'bundled-packages.json');

/** One package a build bundled: its folder from the repository, and the files of it that went in. */
export interface BundledPackage {
	readonly folder: string;
	readonly files: readonly string[];
}

/**
 * Code the bundler writes in of its own, by its module's id, and where the
 * package it comes from is found: Vite's own folder, or a package beside it.
 */
const BUNDLER_MODULES: readonly (readonly [RegExp, string])[] = [
	[/^\0vite\//, 'vite'],
	[/^\0rolldown\//, 'rolldown']
];

/** The real folder of a package the bundler's own code comes from. */
function bundlerFolder(root: string, name: string): string {
	const vite = realpathSync(join(root, 'node_modules', 'vite'));
	if (name === 'vite') return vite;
	const entry = createRequire(join(vite, 'package.json')).resolve(name);
	const found = packageOfModule(root, entry);
	if (found === undefined) throw new Error(`${name} was not found beside Vite.`);
	return join(root, found.folder);
}

/** A package's folder from the repository and the file within it, from a module's id, or undefined for one of no package. */
export function packageOfModule(
	root: string,
	id: string
): { readonly folder: string; readonly file: string } | undefined {
	const path = (id.split('?')[0] ?? id).split(sep).join('/');
	// The repository's own code, wherever the repository is, even in a folder of a `node_modules`.
	const own = relative(root, id.split('?')[0] ?? id)
		.split(sep)
		.join('/');
	if (id.startsWith(root + sep) && !own.startsWith('..') && !`/${own}`.includes('/node_modules/')) {
		return undefined;
	}
	const at = path.lastIndexOf('/node_modules/');
	if (at !== -1) {
		const rest = path.slice(at + '/node_modules/'.length).split('/');
		const length = rest[0]?.startsWith('@') === true ? 2 : 1;
		const folder = relative(
			root,
			`${path.slice(0, at)}/node_modules/${rest.slice(0, length).join('/')}`
		);
		return { folder: folder.split(sep).join('/'), file: rest.slice(length).join('/') };
	}
	for (const [pattern, name] of BUNDLER_MODULES) {
		if (pattern.test(id)) {
			const folder = relative(root, bundlerFolder(root, name)).split(sep).join('/');
			return { folder, file: '' };
		}
	}
	return undefined;
}

/**
 * The plugin that records which packages each output of a build bundled, and
 * the files of packages it copies as they are (`copied`).
 */
export function bundledPackages(
	root: string,
	copied: () => readonly BundledPackage[] = () => []
): Plugin {
	return {
		name: 'diff-delver:bundled-packages',
		apply: 'build',
		generateBundle(_options, bundle) {
			const packages = new Map<string, Set<string>>();
			for (const { folder, files } of copied()) {
				packages.set(folder, new Set([...(packages.get(folder) ?? []), ...files]));
			}
			for (const output of Object.values(bundle)) {
				if (output.type !== 'chunk') continue;
				for (const id of output.moduleIds) {
					const found = packageOfModule(root, id);
					if (found === undefined) {
						// The repository's own code; anything else, such as a plugin's virtual module,
						// is code of a package whose licence would otherwise go unsaid.
						if (!id.startsWith(root + sep)) {
							this.error(
								`The build bundles ${JSON.stringify(id)}, which is of no package diff delver knows the licence of. Say which package it comes from in scripts/bundled-packages.ts.`
							);
						}
						continue;
					}
					const files = packages.get(found.folder) ?? new Set<string>();
					if (found.file !== '') files.add(found.file);
					packages.set(found.folder, files);
				}
			}
			const listed: BundledPackage[] = [...packages.entries()]
				.map(([folder, files]) => ({ folder, files: [...files].sort() }))
				.sort((a, b) => (a.folder < b.folder ? -1 : a.folder > b.folder ? 1 : 0));
			this.emitFile({
				type: 'asset',
				fileName: BUNDLED_PACKAGES_FILE.split(sep).join('/'),
				source: `${JSON.stringify(listed, null, '\t')}\n`
			});
		}
	};
}

/** The app's adapter, which then copies the client's list of packages into the build's `out` folder. */
export function withClientBundledPackages(adapter: Adapter, out: string): Adapter {
	return {
		...adapter,
		async adapt(builder) {
			await adapter.adapt(builder);
			const to = join(out, 'client', BUNDLED_PACKAGES_FILE);
			mkdirSync(dirname(to), { recursive: true });
			copyFileSync(join(builder.getClientDirectory(), BUNDLED_PACKAGES_FILE), to);
		}
	};
}
