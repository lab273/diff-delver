/**
 * Which languages have a pack (DESIGN 8.7): a grammar with a tag query, whose
 * files' declarations, references and imports diff delver finds. A file in a
 * language with no pack behaves as every file does without codebase
 * exploration: it has no Declarations changed. The packs themselves are in
 * the daemon (`src/lib/server/code/packs/`).
 */
import type { Language } from '../highlight/language.ts';
import { grammarOf, type GrammarName } from './grammars.ts';

/** The grammars that have a pack. */
export const PACK_GRAMMARS: ReadonlySet<GrammarName> = new Set<GrammarName>(['kotlin']);

/** Whether files in `language` have a pack. */
export function hasPack(language: Language): boolean {
	const grammar = grammarOf(language);
	return grammar !== undefined && PACK_GRAMMARS.has(grammar.name);
}
