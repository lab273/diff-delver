/**
 * Java's pack (DESIGN 8.7): its tag query (`java-tags.ts`) and the rules
 * the query leaves to it. A record's components are its fields, not
 * parameters, so they are not local; every other formal parameter is a
 * parameter. What a method, a constructor, a field's initialiser, a block,
 * a lambda, a loop, a `catch` or a `try`'s resources declare is local to it.
 */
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

export const JAVA_PACK: Pack = {
	grammar: 'java',
	tags: JAVA_TAGS,
	rules: 1,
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
	imports: (node, wildcard) => [wildcard === undefined ? node.text : `${node.text}.*`]
};
