/**
 * The packs of JavaScript and of TypeScript, with TSX (DESIGN 8.7): their
 * tag queries (`javascript-tags.ts`) and the rules the queries leave to
 * them, the same for all three.
 *
 * - A variable holding a function is a function; one declared `const` is a
 *   constant, and any other a variable.
 * - A method named `constructor` is the class's constructor, and a method
 *   of an object literal is none: like a key holding a function, it
 *   declares nothing a name finds. Nor is a member of an object type
 *   written in place, as a parameter's `{ items: string[] }`: only an
 *   interface's and a type alias's are.
 * - A name bound by a pattern is a parameter in a function's parameters or
 *   a `catch`, and a variable in a declaration or a `for` loop that declares
 *   it; in an assignment, which declares nothing, it is not a definition.
 * - A constructor's parameter with `private`, `public`, `protected` or
 *   `readonly` is a property of the class as well as a parameter.
 * - An object type joined to others in a type alias, as `A & {` or `{ … } |
 *   {`, holds members of the alias.
 * - `export`, `export default` and `declare` start the header of what they
 *   hold.
 *
 * What a function, a method, a block, a loop or a `catch` declares is local
 * to it; what a namespace declares is its member. Imports are not read: a module is named by its file, which no
 * nearness here knows, so they would not help lookup.
 */
import type { Node } from 'web-tree-sitter';
import type { DefinitionKind } from '#lib/core/code/tags.ts';
import type { GrammarName } from '#lib/core/code/grammars.ts';
import { JAVASCRIPT_TAGS, TYPESCRIPT_TAGS } from './javascript-tags.ts';
import type { Pack } from './packs.ts';

/** Where what is defined is local to the code around it. */
const LOCAL_SCOPES: ReadonlySet<string> = new Set([
	'statement_block',
	'arrow_function',
	'function_expression',
	'generator_function',
	'for_statement',
	'for_in_statement',
	'catch_clause',
	'switch_body',
	'class_static_block'
]);

/** The declarations whose body holds members, not locals. */
const NAMESPACES: ReadonlySet<string> = new Set(['internal_module', 'module']);

/** Whether what a node holds is local to it: a namespace's block is not. */
function localScope(node: Node): boolean {
	if (!LOCAL_SCOPES.has(node.type)) return false;
	const holder = node.parent?.type;
	return holder === undefined || !NAMESPACES.has(holder);
}

/** The nodes a pattern is made of, between a name it binds and what declares it. */
const PATTERNS: ReadonlySet<string> = new Set([
	'object_pattern',
	'array_pattern',
	'pair_pattern',
	'assignment_pattern',
	'object_assignment_pattern',
	'rest_pattern',
	'required_parameter',
	'optional_parameter'
]);

const FUNCTION_VALUES: ReadonlySet<string> = new Set([
	'arrow_function',
	'function_expression',
	'generator_function'
]);

/** What a name a pattern binds is, by what holds the pattern; undefined when nothing declares it. */
function bindingKind(node: Node): DefinitionKind | undefined {
	let at = node.parent;
	while (at !== null && PATTERNS.has(at.type)) at = at.parent;
	if (at === null) return undefined;
	switch (at.type) {
		case 'formal_parameters':
		case 'catch_clause':
			return 'parameter';
		case 'variable_declarator':
			return 'variable';
		case 'for_in_statement':
			// Only a loop that declares its variable, as `for (const x of xs)`.
			return at.children.some((child) => ['const', 'let', 'var'].includes(child.type))
				? 'variable'
				: undefined;
		default:
			return undefined;
	}
}

/** The declarations whose object type's members are definitions. */
const NAMED_TYPES: ReadonlySet<string> = new Set([
	'interface_declaration',
	'type_alias_declaration'
]);

/** What an object type of a named type may be inside, as `Children & { label?: string }`. */
const INTERSECTIONS: ReadonlySet<string> = new Set([
	'intersection_type',
	'union_type',
	'parenthesized_type'
]);

/**
 * Whether a member is a definition: any in a class, but in an object type only
 * those of an interface or a type alias, not of a type written in place, as a
 * parameter's `{ items: string[] }`.
 */
function ofNamedType(node: Node): boolean {
	const signature = node.type === 'property_signature' || node.type === 'method_signature';
	if (!signature) return true;
	let at = node.parent?.parent;
	while (at !== null && at !== undefined && INTERSECTIONS.has(at.type)) at = at.parent;
	return at !== null && at !== undefined && NAMED_TYPES.has(at.type);
}

/** What a declared variable is: a function, a constant or a variable. */
function variableKind(node: Node): DefinitionKind {
	const value = node.childForFieldName('value');
	if (value !== null && FUNCTION_VALUES.has(value.type)) return 'function';
	const declaration = node.parent;
	const constant =
		declaration?.type === 'lexical_declaration' && declaration.child(0)?.type === 'const';
	return constant ? 'constant' : 'variable';
}

function kindOf(captured: string, node: Node): DefinitionKind | undefined {
	switch (captured) {
		case 'class':
			return 'class';
		case 'interface':
			return 'interface';
		case 'enum':
			return 'enum';
		case 'enum_entry':
			return 'enum entry';
		case 'type_alias':
			return 'type alias';
		case 'module':
			return 'module';
		case 'function':
			return 'function';
		case 'method':
			if (node.parent?.type === 'object' || !ofNamedType(node)) return undefined;
			return node.childForFieldName('name')?.text === 'constructor' ? 'constructor' : 'method';
		case 'property':
			return ofNamedType(node) ? 'property' : undefined;
		case 'variable':
			return variableKind(node);
		case 'binding':
			return bindingKind(node);
		case 'parameter':
			return 'parameter';
		case 'parameter_property':
			return 'property';
		default:
			return undefined;
	}
}

/** A constructor's parameter that is a property too is placed in the class, beside the constructor. */
function placedAt(captured: string, node: Node): Node | undefined {
	if (captured !== 'parameter_property') return undefined;
	let at = node.parent;
	while (at !== null && at.type !== 'method_definition') at = at.parent;
	return at ?? undefined;
}

/** The first object type of what a node is made of through unions, intersections and parentheses, in the order written. */
function firstObjectType(node: Node): Node | undefined {
	if (node.type === 'object_type') return node;
	if (!INTERSECTIONS.has(node.type)) return undefined;
	for (const child of node.namedChildren) {
		const found = firstObjectType(child);
		if (found !== undefined) return found;
	}
	return undefined;
}

/**
 * Where a type alias's header stops: at the first object type of a union or
 * intersection, however deep, or at the `|` or `&` written just before it,
 * so `type Shipping = | { … } | { … }` reads `type Shipping =`, and
 * `type Picked = Base & { … }` reads `type Picked = Base`.
 */
function bodyOf(captured: string, node: Node): Node | undefined {
	if (captured !== 'type_alias') return undefined;
	const value = node.childForFieldName('value');
	if (value === null || value.type === 'object_type') return undefined;
	const first = firstObjectType(value);
	if (first === undefined) return undefined;
	let stop = first;
	for (let before = stop.previousSibling; before !== null; before = stop.previousSibling) {
		if (before.type !== '|' && before.type !== '&') break;
		stop = before;
	}
	return stop;
}

function packOf(grammar: GrammarName, tags: string): Pack {
	return {
		grammar,
		tags,
		rules: 3,
		kindOf,
		unnamed: () => undefined,
		localScope,
		holdsLocals: (kind) =>
			kind === 'function' ||
			kind === 'method' ||
			kind === 'constructor' ||
			kind === 'property' ||
			kind === 'constant' ||
			kind === 'variable',
		comment: (type) => type === 'comment',
		wraps: (type) => type === 'export_statement' || type === 'ambient_declaration',
		leads: () => false,
		imports: () => [],
		placedAt,
		bodyOf
	};
}

export const JAVASCRIPT_PACK = packOf('javascript', JAVASCRIPT_TAGS);
export const TYPESCRIPT_PACK = packOf('typescript', TYPESCRIPT_TAGS);
export const TSX_PACK = packOf('tsx', TYPESCRIPT_TAGS);
