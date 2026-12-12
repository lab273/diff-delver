/**
 * Python's pack (DESIGN 8.7): its tag query (`python-tags.ts`) and the
 * rules the query leaves to it.
 *
 * - A function in a class's body is a method.
 * - An assignment at the top of a module is a constant when its name is in
 *   capitals, as `MOST = 99`, and otherwise a variable; in a class's body it
 *   is the class's field; in a function, the function's variable. Python
 *   has no declarations, so each assignment to a name is one, and lookup
 *   takes the latest in scope (`lookup.ts`).
 * - The names a loop, a comprehension or `with` binds are variables, and the
 *   one `except` binds a parameter, as a caught exception is elsewhere; at
 *   the top of a module, outside any function, they are not definitions.
 *   A splat binds a parameter only in a function's parameters.
 * - Decorators start the header of what they decorate.
 *
 * What a function declares is local to all of it, as Python scopes it; a
 * lambda's parameters, a comprehension's variables and an exception are
 * local to their own lines. A variable's value, as `x + 1` of `x = x + 1`,
 * or a loop's iterable, is where its name is still another's.
 *
 * An import names what it takes from an absolute module, as
 * `shop.model.Item` for `from shop.model import Item`; a relative import
 * names a module of the repository's own, and is left out. Python has no
 * packages a file declares, so imports do not rank definitions; a name with
 * none is said to be from a library only when its module's first part names
 * no folder or module at the top of the repository (`lookup.ts`).
 */
import type { Node } from 'web-tree-sitter';
import type { DefinitionKind } from '#lib/core/code/tags.ts';
import { PYTHON_TAGS } from './python-tags.ts';
import { importOfName, type Pack } from './packs.ts';

/** Where what is defined is local to the code around it. */
const LOCAL_SCOPES: ReadonlySet<string> = new Set([
	'lambda',
	'except_clause',
	'list_comprehension',
	'set_comprehension',
	'dictionary_comprehension',
	'generator_expression'
]);

/** What a statement of Python is directly in: a module, a class or a function, or a lambda. */
function placeOf(node: Node): 'module' | 'class' | 'function' {
	for (let at = node.parent; at !== null; at = at.parent) {
		if (at.type === 'function_definition' || at.type === 'lambda') return 'function';
		if (at.type === 'class_definition') return 'class';
	}
	return 'module';
}

function within(node: Node, types: ReadonlySet<string>): boolean {
	for (let at = node.parent; at !== null; at = at.parent) {
		if (types.has(at.type)) return true;
	}
	return false;
}

const COMPREHENSIONS: ReadonlySet<string> = new Set([
	'list_comprehension',
	'set_comprehension',
	'dictionary_comprehension',
	'generator_expression'
]);

/**
 * Whether what is defined inside a node is local to it: a lambda's, an
 * `except`'s and a comprehension's, but not a name `:=` assigns in a
 * comprehension, which is the code around it's (PEP 572).
 */
function localScope(node: Node, defined: Node): boolean {
	if (!LOCAL_SCOPES.has(node.type)) return false;
	return !(defined.type === 'named_expression' && COMPREHENSIONS.has(node.type));
}

const PARAMETERS: ReadonlySet<string> = new Set(['parameters', 'lambda_parameters']);

const EXCEPT: ReadonlySet<string> = new Set(['except_clause']);

function variableKind(node: Node): DefinitionKind {
	switch (placeOf(node)) {
		case 'module': {
			const name =
				(node.childForFieldName('left') ?? node.childForFieldName('name'))?.text ?? node.text;
			return /^[A-Z][A-Z0-9_]*$/.test(name) ? 'constant' : 'variable';
		}
		case 'class':
			return 'field';
		case 'function':
			return 'variable';
	}
}

function kindOf(captured: string, node: Node): DefinitionKind | undefined {
	switch (captured) {
		case 'class':
			return 'class';
		case 'function':
			return placeOf(node) === 'class' ? 'method' : 'function';
		case 'variable':
			return variableKind(node);
		case 'parameter':
			if (node.type === 'identifier' && !within(node, PARAMETERS)) return undefined;
			return 'parameter';
		case 'binding':
			if (!within(node, COMPREHENSIONS) && placeOf(node) !== 'function') return undefined;
			return within(node, EXCEPT) ? 'parameter' : 'variable';
		default:
			return undefined;
	}
}

/** The module an import takes from, or undefined when it is relative. */
function moduleOf(statement: Node): string | undefined {
	const module = statement.childForFieldName('module_name');
	return module?.type === 'dotted_name' ? module.text : undefined;
}

/** The name an imported name is written as, an alias aside. */
function importedName(node: Node): string | undefined {
	if (node.type === 'dotted_name') return node.text;
	if (node.type === 'aliased_import') return node.childForFieldName('name')?.text;
	return undefined;
}

/** What a pattern of names an assignment or a loop binds is made of. */
const TARGETS: ReadonlySet<string> = new Set([
	'identifier',
	'pattern_list',
	'tuple_pattern',
	'list_pattern'
]);

/**
 * The value a variable is assigned, by `=` or `:=`, the iterable a loop binds
 * it from, or a parameter's default value, which is worked out where the
 * function is defined, so a name in it is the one outside the function.
 */
function definedFrom(node: Node): Node | undefined {
	let at: Node | null = node;
	while (at !== null && TARGETS.has(at.type)) at = at.parent;
	if (at === null) return undefined;
	switch (at.type) {
		case 'assignment':
		case 'for_statement':
		case 'for_in_clause':
			return at.childForFieldName('right') ?? undefined;
		case 'named_expression':
		case 'default_parameter':
		case 'typed_default_parameter':
			return at.childForFieldName('value') ?? undefined;
		default:
			return undefined;
	}
}

function importsOf(statement: Node): readonly string[] {
	const names = statement.childrenForFieldName('name').flatMap((each) => {
		const name = importedName(each);
		return name === undefined ? [] : [name];
	});
	if (statement.type === 'import_statement') return names;
	const from = moduleOf(statement);
	if (from === undefined) return [];
	if (statement.namedChildren.some((child) => child.type === 'wildcard_import')) {
		return [`${from}.*`];
	}
	return names.map((name) => `${from}.${name}`);
}

export const PYTHON_PACK: Pack = {
	grammar: 'python',
	tags: PYTHON_TAGS,
	rules: 4,
	kindOf,
	unnamed: () => undefined,
	localScope,
	holdsLocals: (kind) =>
		kind === 'function' ||
		kind === 'method' ||
		kind === 'constant' ||
		kind === 'variable' ||
		kind === 'field',
	comment: (type) => type === 'comment',
	wraps: (type) => type === 'decorated_definition',
	leads: () => false,
	imports: (node) => importsOf(node).map(importOfName),
	definedFrom
};
