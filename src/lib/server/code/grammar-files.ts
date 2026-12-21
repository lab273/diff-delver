/**
 * Where the code worker finds the tree-sitter runtime's WebAssembly and each
 * grammar's (`#lib/core/code/grammars.ts`). In the build, all of them are
 * files beside the worker, `build/cli/web-tree-sitter.wasm` and
 * `build/cli/grammars/<file>`, put there by the command's build
 * (`scripts/code-grammars.ts`), so the worker finds them by a path relative to
 * itself, wherever the build was installed. From the sources, as under
 * Vitest, they are where they are: the runtime's and the npm grammars' in
 * their packages, Kotlin's committed here (`grammars/kotlin/`).
 */
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	GRAMMARS_FOLDER,
	RUNTIME_FILE,
	RUNTIME_PACKAGE,
	type GrammarFile
} from '#lib/core/code/grammars.ts';

/** The files the code worker reads, for a worker in `folder`. */
export interface GrammarFiles {
	readonly runtime: string;
	readonly grammar: (grammar: GrammarFile) => string;
}

/** The files beside the built worker, in `folder`. */
export function builtGrammarFiles(folder: string): GrammarFiles {
	return {
		runtime: join(folder, RUNTIME_FILE),
		grammar: (grammar) => join(folder, GRAMMARS_FOLDER, grammar.file)
	};
}

/** The repository, from this module's folder in the sources. */
const ROOT = join(import.meta.dirname, '..', '..', '..', '..');

/** The files where the sources have them. */
export function sourceGrammarFiles(): GrammarFiles {
	const modules = join(ROOT, 'node_modules');
	return {
		runtime: join(modules, RUNTIME_PACKAGE, RUNTIME_FILE),
		grammar: (grammar) => {
			switch (grammar.source.kind) {
				case 'package':
					return join(modules, grammar.source.name, grammar.file);
				case 'built':
					return join(import.meta.dirname, GRAMMARS_FOLDER, grammar.name, grammar.file);
				default: {
					const never: never = grammar.source;
					return never;
				}
			}
		}
	};
}

/**
 * The files for the worker running as `url`: beside it when it is the built
 * one, a `.js` file, or where the sources have them when it is the
 * TypeScript itself.
 */
export function grammarFilesFor(url: string): GrammarFiles {
	return url.endsWith('.ts')
		? sourceGrammarFiles()
		: builtGrammarFiles(dirname(fileURLToPath(url)));
}

/** The hash of a file's bytes, as the worker and what is kept compare them. */
export function bytesHash(bytes: Uint8Array): string {
	return createHash('sha256').update(bytes).digest('hex');
}

/** Which runtime and grammar WebAssembly a file was read with, from their hashes. */
export function wasmIdentity(runtime: string, grammar: string): string {
	return `${runtime}/${grammar}`;
}
