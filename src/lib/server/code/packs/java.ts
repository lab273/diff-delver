/**
 * Java's pack (DESIGN 8.7): its tag query (`java-tags.ts`) and the rules
 * the query leaves to it. A record's components are its fields, not
 * parameters, so they are not local; every other formal parameter is a
 * parameter. What a method, a constructor, a field's initialiser, a block,
 * a lambda, a loop, a `catch` or a `try`'s resources declare is local to it.
 * A static import imports its class, for ranking, not the member it names.
 */
import type { Node } from 'web-tree-sitter';
import type { DefinitionKind } from '#lib/core/code/tags.ts';
import { JAVA_TAGS } from './java-tags.ts';
import type { Pack } from './packs.ts';

/** Where what is defined is local to the code around it. */
const LOCAL_SCOPES: ReadonlySet<string> = new Set([
	'block',
	'constructor_body',
	'lambda_expression',
	'for_statement',
	'enhanced_for_statement',
	'catch_clause',
	'try_with_resources_statement',
	'switch_block'
]);

/** The kind each `@definition.<captured>` is. */
const KINDS: ReadonlyMap<string, DefinitionKind> = new Map<string, DefinitionKind>([
	['class', 'class'],
	['interface', 'interface'],
	['enum', 'enum'],
	['record', 'record'],
	['annotation', 'annotation'],
	['method', 'method'],
	['constructor', 'constructor'],
	['enum_entry', 'enum entry'],
	['field', 'field'],
	['variable', 'variable'],
	['parameter', 'parameter']
]);

/**
 * What an import names: a class, as `shop.Cart`, or all of a package, as
 * `shop.*`. A static import names its class, as `shop.Util` of
 * `import static shop.Util.max` and of `import static shop.Util.*`.
 */
function importsOf(node: Node, wildcard: Node | undefined): readonly string[] {
	const isStatic = node.parent?.children.some((child) => child.type === 'static') === true;
	if (!isStatic) return [wildcard === undefined ? node.text : `${node.text}.*`];
	if (wildcard !== undefined) return [node.text];
	const scope = node.type === 'scoped_identifier' ? node.childForFieldName('scope') : null;
	return scope === null ? [] : [scope.text];
}

export const JAVA_PACK: Pack = {
	grammar: 'java',
	tags: JAVA_TAGS,
	rules: 2,
	kindOf: (captured, node) => {
		if (captured === 'parameter' && node.parent?.parent?.type === 'record_declaration') {
			return 'field';
		}
		return KINDS.get(captured);
	},
	unnamed: (kind) => (kind === 'constructor' ? 'constructor' : undefined),
	localScope: (node) => LOCAL_SCOPES.has(node.type),
	holdsLocals: (kind) =>
		kind === 'method' || kind === 'constructor' || kind === 'field' || kind === 'variable',
	comment: (type) => type === 'line_comment' || type === 'block_comment',
	wraps: () => false,
	leads: () => false,
	imports: importsOf
};
