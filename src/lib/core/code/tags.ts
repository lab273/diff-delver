/**
 * What a language's tag query finds in a file (DESIGN 8.7): its definitions,
 * with their kind, name, lines and header, the names it uses, and what it
 * imports and its package where the language has them. The code worker
 * finds them (`src/lib/server/code/`); they are kept on disk by the file's
 * blob, so every Delve that holds the blob shares them.
 *
 * Only a language with a pack (`packs.ts`) has tags.
 */
import type { LineNumber } from '../line-number.tiny.ts';
import type { CodeHeader } from './code-header.tiny.ts';
import type { CodeName } from './code-name.tiny.ts';
import type { LineLead } from './line-lead.tiny.ts';
import type { TextColumn } from './text-column.tiny.ts';
import type { TextHash } from './text-hash.tiny.ts';

/**
 * The kinds of definition every pack names its own by. A kind is a word the
 * page shows, so it is in plain words: "type alias", not "typealias". Each
 * pack uses the words of its language: Kotlin's functions and properties
 * are Java's methods and fields, and Rust's structs and traits are its own.
 */
export const DEFINITION_KINDS = [
	'class',
	'interface',
	'enum',
	'annotation',
	'object',
	'record',
	'struct',
	'trait',
	'impl',
	'module',
	'function',
	'method',
	'macro',
	'property',
	'field',
	'constant',
	'variable',
	'type',
	'type alias',
	'constructor',
	'enum entry',
	'parameter'
] as const;
export type DefinitionKind = (typeof DEFINITION_KINDS)[number];

/** A place in a file's definitions, from 0, in the order the file has them. */
export type DefinitionIndex = number;

/** A place in a file's text: its line, and its column from 0, in UTF-16 units. */
export interface TextPlace {
	readonly line: LineNumber;
	readonly column: TextColumn;
}

/** A stretch of a file's text, from one place to another, which is not in it. */
export interface TextSpan {
	readonly from: TextPlace;
	readonly to: TextPlace;
}

/** Lines from `first` to `last`, both included. */
export interface LineSpan {
	readonly first: LineNumber;
	readonly last: LineNumber;
}

export interface CodeDefinition {
	readonly kind: DefinitionKind;
	readonly name: CodeName;
	/** The definition it is inside, nearest first; undefined at the top of the file. */
	readonly parent: DefinitionIndex | undefined;
	/**
	 * Whether it is local: defined inside a function's body or an initialiser,
	 * as a variable or a function within a function is, or a parameter.
	 * Declarations changed leaves locals out.
	 */
	readonly local: boolean;
	/** Its whole lines, its annotations among them. */
	readonly first: LineNumber;
	readonly last: LineNumber;
	/**
	 * For a local, the lines of the code it is local to, where that is
	 * narrower than the definition holding it: the lambda a lambda's
	 * parameter belongs to, the block a variable is declared in, or the loop
	 * or catch that declares one. Left out, it is the holder's whole lines.
	 */
	readonly scope?: LineSpan;
	/**
	 * For a local variable, the code it is defined from, where its name is
	 * still another's: `x + 1` of Python's `x = x + 1`, `x` of Rust's
	 * `if let Some(x) = x`.
	 */
	readonly value?: TextSpan;
	/** Its own text up to its body, comments taken out. */
	readonly header: CodeHeader;
	/**
	 * Where each line of its header is written in the file: the line, and the
	 * column its first character is at, so a name the file's line uses is
	 * found in the header where it is written.
	 */
	readonly headerAt: readonly TextPlace[];
	/**
	 * What its header's first line has before it on its line, as white space,
	 * so it can be drawn indented as in its file, tabs and all.
	 */
	readonly headerLead: LineLead;
	/**
	 * A hash of its own text, with comments and white space taken out, and
	 * the definitions it holds that are not local: a class whose member alone
	 * changed keeps it.
	 */
	readonly text: TextHash;
	/**
	 * A hash of its whole text, members and all, with its name taken out
	 * wherever it is written, so a renamed or moved definition keeps it.
	 */
	readonly shape: TextHash;
}

/** A name used in a file, where it is written: its line and its column from 0, in UTF-16 units. */
export interface CodeReference {
	readonly name: CodeName;
	readonly line: LineNumber;
	readonly column: TextColumn;
}

/**
 * What a file imports: a declaration, as `kotlin.math.max`, or all of a
 * package, as `shop.model.*`; or, a `member` import, a member of the class
 * its name ends with before the member, as Java's `import static
 * shop.Util.max`, or all of that class's members, as `shop.Util.*`.
 */
export interface CodeImport {
	readonly name: CodeName;
	readonly member: boolean;
}

export interface CodeTags {
	/** Its definitions, in the order they start in the file, a container before what it holds. */
	readonly definitions: readonly CodeDefinition[];
	/** The names it uses that are not a definition's own name, in the order they are written. */
	readonly references: readonly CodeReference[];
	/** What it imports, as written. */
	readonly imports: readonly CodeImport[];
	/** Its package, where the language has one and it says it. */
	readonly package: CodeName | undefined;
}

/**
 * Whether a name is looked up to this definition: one that is not local,
 * and not a Rust `impl` block, which holds the methods of a type defined
 * elsewhere and is named after it only so that they are shown in it.
 */
export function isFoundByName(definition: Pick<CodeDefinition, 'local' | 'kind'>): boolean {
	return !definition.local && definition.kind !== 'impl';
}

/** The definitions that hold the one at `index`, outermost first. */
export function containersOf(
	definitions: readonly CodeDefinition[],
	index: DefinitionIndex
): readonly DefinitionIndex[] {
	const chain: DefinitionIndex[] = [];
	for (let at = definitions[index]?.parent; at !== undefined; at = definitions[at]?.parent) {
		chain.unshift(at);
	}
	return chain;
}
