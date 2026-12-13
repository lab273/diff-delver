/**
 * Go's pack (DESIGN 8.7). A struct or interface holds the fields or methods
 * written in its body. A receiver method stands on its own with the receiver
 * in its header. A declaration outside a group starts at its keyword.
 *
 * Blocks, loops and switch clauses limit locals' scope. A local is still
 * the outer name while the expression that initializes the local is read.
 * Repository lookup ranks Go files by folder. Go import paths name modules
 * and directories, so the package clause alone cannot identify an import.
 */
import type { Node } from 'web-tree-sitter';
import type { DefinitionKind } from '#lib/core/code/tags.ts';
import { GO_TAGS } from './go-tags.ts';
import type { Pack } from './packs.ts';

const LOCAL_SCOPES: ReadonlySet<string> = new Set([
	'block',
	'func_literal',
	'if_statement',
	'for_statement',
	'expression_switch_statement',
	'type_switch_statement',
	'expression_case',
	'type_case',
	'communication_case',
	'default_case'
]);

/** The type or value spec's declaration, where its keyword directly precedes it. */
function declarationOf(node: Node): Node | undefined {
	let before = node.previousSibling;
	while (before?.type === 'comment') before = before.previousSibling;
	const keyword = before?.type;
	return keyword === 'type' || keyword === 'var' || keyword === 'const'
		? (node.parent ?? undefined)
		: undefined;
}

function kindOf(captured: string, node: Node): DefinitionKind | undefined {
	switch (captured) {
		case 'type': {
			const type = node.childForFieldName('type')?.type;
			if (type === 'struct_type') return 'struct';
			if (type === 'interface_type') return 'interface';
			return 'type';
		}
		case 'alias':
			return 'type alias';
		case 'function':
		case 'method':
		case 'field':
		case 'constant':
		case 'variable':
		case 'parameter':
			return captured;
		default:
			return undefined;
	}
}

/** A struct or interface header includes its keyword and stops before its members. */
function bodyOf(captured: string, node: Node): Node | undefined {
	if (captured !== 'type' && captured !== 'alias') return undefined;
	const type = node.childForFieldName('type');
	return type?.children.find(
		(child) => child.type === 'field_declaration_list' || child.type === '{'
	);
}

function definedFrom(node: Node): Node | undefined {
	switch (node.type) {
		case 'const_spec':
		case 'var_spec':
			return node.childForFieldName('value') ?? undefined;
		case 'short_var_declaration':
		case 'range_clause':
		case 'receive_statement':
			return node.childForFieldName('right') ?? undefined;
		case 'identifier': {
			const statement = node.parent?.parent;
			return statement?.type === 'type_switch_statement'
				? (statement.childForFieldName('value') ?? undefined)
				: undefined;
		}
		default:
			return undefined;
	}
}

export const GO_PACK: Pack = {
	grammar: 'go',
	tags: GO_TAGS,
	rules: 1,
	kindOf,
	unnamed: () => undefined,
	localScope: (node) => LOCAL_SCOPES.has(node.type),
	holdsLocals: (kind) => kind === 'function' || kind === 'method' || kind === 'variable',
	comment: (type) => type === 'comment',
	wraps: () => false,
	leads: () => false,
	imports: () => [],
	uses: (node) => node.text !== '_',
	declarationOf,
	multipleNames: true,
	bodyOf,
	definedFrom
};
