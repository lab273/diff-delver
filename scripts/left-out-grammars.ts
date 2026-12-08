/**
 * The plugin that leaves Shiki's grammars named in
 * `src/lib/server/highlight/left-out-grammars.ts` out of the command's build
 * (`vite.cli.config.ts`), which alone bundles Shiki: each import that resolves
 * to one's file of `@shikijs/langs` (`dist/glsl.mjs`, which Shiki's C++
 * grammars import) is given `no-grammar.ts` instead, which defines none. An
 * import named after a grammar left out is resolved, and replaced only when the
 * file it resolves to is that grammar's, whichever grammar imports it. A later
 * Shiki that imports it by another name is not caught here; `release.test.ts`
 * then fails, finding its file among the build's bundled packages.
 */
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { LEFT_OUT_GRAMMARS } from '../src/lib/server/highlight/left-out-grammars.ts';

/** The names of the grammars left out, as alternatives of a regular expression. */
const NAMES = LEFT_OUT_GRAMMARS.map((grammar) =>
	grammar.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
).join('|');

/** The files of `@shikijs/langs` that define a grammar left out. */
const LEFT_OUT_FILE = new RegExp(`[/\\\\]@shikijs[/\\\\]langs[/\\\\]dist[/\\\\](${NAMES})\\.mjs$`);

/** The words in an import that may resolve to one of those files. */
const MAY_BE_LEFT_OUT = new RegExp(`(^|[/\\\\])(${NAMES})(\\.mjs)?$`);

export function leftOutGrammars(root: string): Plugin {
	const none = join(root, 'src', 'lib', 'server', 'highlight', 'no-grammar.ts');
	return {
		name: 'diff-delver:left-out-grammars',
		enforce: 'pre',
		async resolveId(source, importer, options) {
			if (!MAY_BE_LEFT_OUT.test(source)) return null;
			const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
			return resolved !== null && LEFT_OUT_FILE.test(resolved.id) ? none : null;
		}
	};
}
