/**
 * Kotlin's pack (DESIGN 8.7): its tag query (`kotlin-tags.ts`) and the rules
 * the query leaves to it. A `class_declaration` is an interface when it has
 * the keyword `interface` (as `fun interface` and `sealed interface` do), an
 * enum when it has `enum`, an annotation class when its modifiers say
 * `annotation`, and otherwise a class, data, value, sealed and inner ones
 * alike. A class's parameter is a property when it says `val` or `var`, and
 * otherwise a parameter. A loop's variables and a caught exception are
 * parameters too, local to the loop or the catch.
 */
import type { Node } from 'web-tree-sitter';
import type { DefinitionKind } from '#lib/core/code/tags.ts';
import { KOTLIN_TAGS } from './kotlin-tags.ts';
import { importOfName, type Pack } from './packs.ts';

function hasKeyword(node: Node, keyword: string): boolean {
	return node.children.some((child) => !child.isNamed && child.type === keyword);
}

function classKind(node: Node): DefinitionKind {
	if (hasKeyword(node, 'interface')) return 'interface';
	if (hasKeyword(node, 'enum')) return 'enum';
	const modifiers = node.namedChildren.find((child) => child.type === 'modifiers');
	const annotation = modifiers?.namedChildren.some(
		(modifier) => modifier.type === 'class_modifier' && modifier.text === 'annotation'
	);
	return annotation === true ? 'annotation' : 'class';
}

/** Where what is defined is local to the code around it. */
const LOCAL_SCOPES: ReadonlySet<string> = new Set([
	'function_body',
	'statements',
	'anonymous_initializer',
	'lambda_literal',
	'object_literal',
	'getter',
	'setter',
	'property_delegate',
	'for_statement',
	'catch_block'
]);

export const KOTLIN_PACK: Pack = {
	grammar: 'kotlin',
	tags: KOTLIN_TAGS,
	rules: 4,
	kindOf: (captured, node) => {
		switch (captured) {
			case 'class':
				return classKind(node);
			case 'object':
				return 'object';
			case 'function':
				return 'function';
			case 'property':
				return 'property';
			case 'type_alias':
				return 'type alias';
			case 'constructor':
				return 'constructor';
			case 'enum_entry':
				return 'enum entry';
			case 'class_parameter':
				return node.namedChildren.some((child) => child.type === 'binding_pattern_kind')
					? 'property'
					: 'parameter';
			case 'parameter':
				return 'parameter';
			default:
				return undefined;
		}
	},
	unnamed: (kind, node) => {
		if (node.type === 'companion_object') return 'Companion';
		if (kind === 'constructor') return 'constructor';
		return undefined;
	},
	localScope: (node) => LOCAL_SCOPES.has(node.type),
	holdsLocals: (kind) => kind === 'function' || kind === 'property' || kind === 'constructor',
	comment: (type) => type === 'line_comment' || type === 'multiline_comment',
	wraps: () => false,
	leads: () => false,
	imports: (node, wildcard) => [importOfName(wildcard === undefined ? node.text : `${node.text}.*`)]
};
