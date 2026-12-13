/**
 * Languages are packs (DESIGN 8.7): a grammar, its tag query (`kotlin-tags.ts`)
 * and the small rules the query cannot say, such as telling an interface from
 * a class by its keyword. The code worker runs a pack's query over each file
 * of its grammar (`tags-of.ts`); a grammar with no pack gives no tags. Packs
 * stay in the daemon: the page receives what they find, never a pack.
 *
 * To add a pack, write its query and rules beside the others, add it to
 * `PACKS` and its grammar to `PACK_GRAMMARS` (`#lib/core/code/packs.ts`),
 * and test it on a fixture of its own (`../fixtures/`), as `pack-tags.test.ts`
 * does each.
 */
import type { Node } from 'web-tree-sitter';
import type { GrammarName } from '#lib/core/code/grammars.ts';
import type { DefinitionKind } from '#lib/core/code/tags.ts';
import { GO_PACK } from './go.ts';
import { JAVA_PACK } from './java.ts';
import { JAVASCRIPT_PACK, TSX_PACK, TYPESCRIPT_PACK } from './javascript.ts';
import { KOTLIN_PACK } from './kotlin.ts';
import { PYTHON_PACK } from './python.ts';
import { RUST_PACK } from './rust.ts';

/**
 * An import a pack found: its name, as `a.b.C` or `a.b.*`, and whether it
 * imports a member of a class, or all of them, as Java's `import static`
 * does (`CodeImport`).
 */
export interface ImportFound {
	readonly name: string;
	readonly member: boolean;
}

/** An import of a declaration or a package, not of a class's members. */
export function importOfName(name: string): ImportFound {
	return { name, member: false };
}

export interface Pack {
	readonly grammar: GrammarName;
	/** The tag query. */
	readonly tags: string;
	/**
	 * The rules' own version, written by hand: raise it whenever a rule
	 * changes what a file yields, so what was kept on disk from the earlier
	 * rules is not taken for theirs. A change to the query, the grammar or the
	 * runtime needs nothing: each is part of what is kept's key (`packKey`).
	 */
	readonly rules: number;
	/** The kind a node captured as `@definition.<captured>` is, or undefined to leave it out. */
	readonly kindOf: (captured: string, node: Node) => DefinitionKind | undefined;
	/** The name of a definition captured without one, as Kotlin calls a companion object with none. */
	readonly unnamed: (kind: DefinitionKind, node: Node) => string | undefined;
	/**
	 * Whether a definition inside this node, within its container, is local to
	 * it: `defined` is the definition's own node, as Python's `:=` in a
	 * comprehension defines its name in the code around the comprehension.
	 */
	readonly localScope: (node: Node, defined: Node) => boolean;
	/** Whether a definition of this kind holds only locals: what a function or a property defines. */
	readonly holdsLocals: (kind: DefinitionKind) => boolean;
	/** Whether a node of this type is a comment, taken out of headers and of what is compared. */
	readonly comment: (type: string) => boolean;
	/** Whether a node of this type wraps the definition it holds, its text the start of the definition's, as `export` does. */
	readonly wraps: (type: string) => boolean;
	/** Whether a node of this type, just before a definition, is the start of its text, as an attribute is. */
	readonly leads: (type: string) => boolean;
	/** What an import captured as `@import`, with `@import.wildcard` when it takes all a package has, imports, as names such as `a.b.C` or `a.b.*`. */
	readonly imports: (node: Node, wildcard: Node | undefined) => readonly ImportFound[];
	/**
	 * Whether a node captured as `@reference` is a name used; by default every
	 * one is. Rust's lifetimes, as `'a`, are not.
	 */
	readonly uses?: (node: Node) => boolean;
	/**
	 * Where a definition captured as `@definition.<captured>` is placed, when
	 * not where it is written: the node its container is looked for above.
	 * TypeScript's `constructor(private readonly items: Item[])` declares a
	 * property of the class as well as a parameter of the constructor.
	 */
	readonly placedAt?: (captured: string, node: Node) => Node | undefined;
	/** The declaration whose keyword prefixes a definition written as a spec of its own. */
	readonly declarationOf?: (node: Node) => Node | undefined;
	/** Whether a single definition node can bind several distinct names. */
	readonly multipleNames?: boolean;
	/**
	 * Where a definition's header stops when its query cannot say: the
	 * earlier of this and its `@body` is taken. TypeScript's type alias of a
	 * union or intersection of object types stops at the first, however many
	 * members it has, and before the operator written ahead of it.
	 */
	readonly bodyOf?: (captured: string, node: Node) => Node | undefined;
	/**
	 * For a local variable, the code it is defined from, where its name is
	 * still another's, as `x + 1` of Python's `x = x + 1`; by default none,
	 * as where the language makes the new name the one meant there.
	 */
	readonly definedFrom?: (node: Node) => Node | undefined;
}

/** Every pack, by its grammar. */
export const PACKS: ReadonlyMap<GrammarName, Pack> = new Map(
	[
		GO_PACK,
		JAVA_PACK,
		JAVASCRIPT_PACK,
		KOTLIN_PACK,
		PYTHON_PACK,
		RUST_PACK,
		TSX_PACK,
		TYPESCRIPT_PACK
	].map((pack) => [pack.grammar, pack])
);
