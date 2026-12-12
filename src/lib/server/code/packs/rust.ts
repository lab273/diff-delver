/**
 * Rust's pack (DESIGN 8.7): its tag query (`rust-tags.ts`) and the rules
 * the query leaves to it.
 *
 * - A function in a trait or an `impl` block is a method.
 * - An `impl` block is named after its type, as `Line<T>` for
 *   `impl<T> Line<T>`, and a trait's after its trait too, as
 *   `Display for Line<T>` for `impl<T> fmt::Display for Line<T>`, their
 *   paths left out and their arguments kept, so `From<Item> for Cart` and
 *   `From<Line> for Cart` are two; its methods are shown in it, and it is
 *   never what a name is looked up to (`tags.ts`).
 * - A lifetime, as `'a`, and a loop's label are not names used.
 * - What a `let`, an `if let`, a `while let` or a `for` binds a name from,
 *   as `x * 2` of `let x = x * 2`, is where the name is still another's.
 * - A union is a struct, and a static a variable.
 * - A name a pattern binds is a parameter in a function's or a closure's
 *   parameters, and otherwise a variable; a name in capitals, as `None` in
 *   a `match`, is an enum variant or a constant matched, not one bound.
 * - Attributes, as `#[derive(Debug)]`, start the header of what follows.
 *
 * What a function, a block, a closure, a loop, an `if let` or a `match`
 * arm declares is local to it. A `use` imports what it names from another
 * crate, as `std::fmt::Display`, so a name from a library is told as one;
 * one from this crate (`crate::`, `self::`, `super::`) is left out.
 */
import type { Node } from 'web-tree-sitter';
import type { DefinitionKind } from '#lib/core/code/tags.ts';
import { RUST_TAGS } from './rust-tags.ts';
import { importOfName, type Pack } from './packs.ts';

/** Where what is defined is local to the code around it. */
const LOCAL_SCOPES: ReadonlySet<string> = new Set([
	'block',
	'closure_expression',
	'for_expression',
	'if_expression',
	'while_expression',
	'match_arm'
]);

/** The nodes a pattern is made of, between a name it binds and what binds it. */
const PATTERNS: ReadonlySet<string> = new Set([
	'tuple_pattern',
	'tuple_struct_pattern',
	'slice_pattern',
	'struct_pattern',
	'field_pattern',
	'ref_pattern',
	'mut_pattern',
	'captured_pattern',
	'or_pattern',
	'reference_pattern'
]);

/** Text on one line, its white space as a header's is when shortened: `Map<K, V>`. */
function oneLine(text: string): string {
	return text
		.replace(/\s+/g, ' ')
		.replace(/([<(]) /g, '$1')
		.replace(/ ([>)])/g, '$1')
		.replace(/,([>)])/g, '$1');
}

/** A type's own name and arguments, its path aside: `Line<T>` of `fmt::Line<T>`. */
function typeName(node: Node | null): string | undefined {
	if (node === null) return undefined;
	switch (node.type) {
		case 'generic_type': {
			const name = typeName(node.childForFieldName('type'));
			const typeArguments = node.childForFieldName('type_arguments');
			if (name === undefined) return undefined;
			return typeArguments === null ? name : `${name}${oneLine(typeArguments.text)}`;
		}
		case 'scoped_type_identifier':
			return typeName(node.childForFieldName('name'));
		case 'reference_type':
			return typeName(node.childForFieldName('type'));
		default:
			return oneLine(node.text);
	}
}

function implName(node: Node): string | undefined {
	const type = typeName(node.childForFieldName('type'));
	if (type === undefined) return undefined;
	const trait = node.childForFieldName('trait');
	if (trait === null) return type;
	const name = typeName(trait);
	return name === undefined ? undefined : `${name} for ${type}`;
}

/** What a name a pattern binds is, by what binds the pattern. */
function bindingKind(node: Node): DefinitionKind | undefined {
	if (/^[A-Z]/.test(node.text)) return undefined;
	// The name of a tuple struct matched, as `Some` in `Some(x)`, is not bound.
	if (node.parent?.childForFieldName('type')?.id === node.id) return undefined;
	let at = node.parent;
	while (at !== null && PATTERNS.has(at.type)) at = at.parent;
	return at?.type === 'parameter' || at?.type === 'closure_parameters' ? 'parameter' : 'variable';
}

/** What a `let`, an `if let`, a `while let` or a `for` binds a name from. */
function definedFrom(node: Node): Node | undefined {
	let at: Node | null = node.type === 'identifier' ? node.parent : node;
	while (at !== null && PATTERNS.has(at.type)) at = at.parent;
	if (at === null) return undefined;
	switch (at.type) {
		case 'let_declaration':
		case 'let_condition':
		case 'for_expression':
			return at.childForFieldName('value') ?? undefined;
		default:
			return undefined;
	}
}

function inTraitOrImpl(node: Node): boolean {
	const list = node.parent;
	return (
		list?.type === 'declaration_list' &&
		(list.parent?.type === 'impl_item' || list.parent?.type === 'trait_item')
	);
}

function kindOf(captured: string, node: Node): DefinitionKind | undefined {
	switch (captured) {
		case 'struct':
			return 'struct';
		case 'enum':
			return 'enum';
		case 'enum_entry':
			return 'enum entry';
		case 'trait':
			return 'trait';
		case 'impl':
			return 'impl';
		case 'function':
			return inTraitOrImpl(node) ? 'method' : 'function';
		case 'constant':
			return 'constant';
		case 'static':
			return 'variable';
		case 'type_alias':
			return 'type alias';
		case 'module':
			return 'module';
		case 'macro':
			return 'macro';
		case 'field':
			return 'field';
		case 'variable':
			return 'variable';
		case 'parameter':
			return 'parameter';
		case 'binding':
			return bindingKind(node);
		default:
			return undefined;
	}
}

/** Each path a `use` names, `self` in a list naming the list's own path. */
function usePaths(node: Node, prefix: string): readonly string[] {
	const joined = (path: string): string => (prefix === '' ? path : `${prefix}::${path}`);
	switch (node.type) {
		case 'scoped_use_list': {
			const path = node.childForFieldName('path');
			const list = node.childForFieldName('list');
			const inner = path === null ? prefix : joined(path.text);
			return list === null ? [] : usePaths(list, inner);
		}
		case 'use_list':
			return node.namedChildren.flatMap((child) => usePaths(child, prefix));
		case 'self':
			return prefix === '' ? [] : [prefix];
		case 'use_as_clause': {
			const path = node.childForFieldName('path');
			return path === null ? [] : [joined(path.text)];
		}
		default:
			return [joined(node.text)];
	}
}

function importsOf(node: Node): readonly string[] {
	return usePaths(node, '').filter(
		(path) => !/^(crate|self|super)(::|$)/.test(path) && !path.includes('\n')
	);
}

export const RUST_PACK: Pack = {
	grammar: 'rust',
	tags: RUST_TAGS,
	rules: 3,
	kindOf,
	unnamed: (kind, node) => (kind === 'impl' ? implName(node) : undefined),
	localScope: (node) => LOCAL_SCOPES.has(node.type),
	holdsLocals: (kind) =>
		kind === 'function' || kind === 'method' || kind === 'constant' || kind === 'variable',
	comment: (type) => type === 'line_comment' || type === 'block_comment',
	wraps: () => false,
	leads: (type) => type === 'attribute_item',
	imports: (node) => importsOf(node).map(importOfName),
	uses: (node) => node.parent?.type !== 'lifetime' && node.parent?.type !== 'label',
	definedFrom
};
