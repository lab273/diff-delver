/**
 * The plugin that puts the code worker's WebAssembly beside it in the
 * command's build (`vite.cli.config.ts`): the tree-sitter runtime's own,
 * `build/cli/web-tree-sitter.wasm`, which the runtime's code loads but Vite
 * does not copy, and every grammar's, `build/cli/grammars/<file>`
 * (`src/lib/core/code/grammars.ts`), from its npm package or, for Kotlin's,
 * from where it is committed. Each is copied as it is, under a fixed name, so
 * the build stays the same byte for byte.
 *
 * The files copied from npm packages are recorded among the packages the
 * build bundled (`bundled-packages.ts`), so packing carries their licences;
 * Kotlin's is named in the notices from its record
 * (`third-party-notices.ts`).
 */
import { readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import {
	BUNDLED_GRAMMARS,
	GRAMMARS_FOLDER,
	RUNTIME_FILE,
	RUNTIME_PACKAGE
} from '../src/lib/core/code/grammars.ts';
import { packageOfModule, type BundledPackage } from './bundled-packages.ts';

/** One file the build copies: where from, and its name in the build's output folder. */
export interface CopiedFile {
	readonly from: string;
	readonly fileName: string;
}

/** Kotlin's grammar as committed, built by diff delver (`pnpm grammars:build`). */
export const BUILT_GRAMMARS_FOLDER = join('src', 'lib', 'server', 'code', 'grammars');

/** Every file the code worker needs beside it, from the repository at `root`. */
export function codeWorkerFiles(root: string): readonly CopiedFile[] {
	const fromPackage = (name: string, file: string): string =>
		realpathSync(join(root, 'node_modules', name, file));
	return [
		{ from: fromPackage(RUNTIME_PACKAGE, RUNTIME_FILE), fileName: RUNTIME_FILE },
		...BUNDLED_GRAMMARS.map((grammar) => ({
			from:
				grammar.source.kind === 'package'
					? fromPackage(grammar.source.name, grammar.file)
					: join(root, BUILT_GRAMMARS_FOLDER, grammar.name, grammar.file),
			fileName: `${GRAMMARS_FOLDER}/${grammar.file}`
		}))
	];
}

/** The files of npm packages among them, as the build's list of bundled packages records them. */
export function copiedPackageFiles(root: string): readonly BundledPackage[] {
	return codeWorkerFiles(root).flatMap(({ from }) => {
		const found = packageOfModule(root, from);
		return found === undefined ? [] : [{ folder: found.folder, files: [found.file] }];
	});
}

export function codeGrammars(root: string): Plugin {
	return {
		name: 'diff-delver:code-grammars',
		apply: 'build',
		generateBundle() {
			for (const { from, fileName } of codeWorkerFiles(root)) {
				this.emitFile({ type: 'asset', fileName, source: readFileSync(from) });
			}
		}
	};
}
