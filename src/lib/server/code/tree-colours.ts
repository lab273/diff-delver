/** Colour from the same syntax tree as the tags. Shared by both workers. */
import { colourQuery } from '../highlight/queries.ts';
import type { Language as ParserLanguage, Node, Query } from 'web-tree-sitter';
import type { GrammarName } from '#lib/core/code/grammars.ts';
import { characterCount } from '#lib/core/character-count.tiny.ts';
import { TOKEN_KINDS, type ColourRun } from '#lib/core/highlight/colour-run.ts';
import { LONGEST_LINE_TO_COLOUR } from '#lib/core/highlight/limits.ts';
import { PackedColours } from '../highlight/packed-colours.ts';

// Capture names are the viewer's token kinds. Later, more specific captures
// replace earlier ones, e.g. a property used as a method in a call.
const ECMA = `
(comment) @comment
(hash_bang_line) @comment
[(string) (template_string) (regex)] @string
(template_substitution) @plain
(template_substitution "\${" @keyword "}" @keyword)
[(number) (true) (false) (null) (undefined) (this) (super)] @constant
(lexical_declaration "const" (variable_declarator name: (identifier) @constant))
(member_expression property: (property_identifier) @constant)

(new_expression constructor: (identifier) @function)
(function_declaration name: (identifier) @function)
(function_expression name: (identifier) @function)
(generator_function_declaration name: (identifier) @function)
(method_definition name: (property_identifier) @function)
(variable_declarator name: (identifier) @function value: [(arrow_function) (function_expression)])
(call_expression function: (identifier) @function)
(call_expression function: (member_expression property: (property_identifier) @function))
(arrow_function parameter: (identifier) @parameter)

[
 "as" "async" "await" "break" "case" "catch" "class" "const" "continue"
 "debugger" "default" "delete" "do" "else" "export" "extends"
 "finally" "for" "from" "function" "get" "if" "import" "in"
 "instanceof" "let" "new" "of"
 "return" "set" "static" "switch" "throw"
 "try" "typeof" "var" "void" "while" "with" "yield"
 "=" "=>" ":" "?" "!" "~" "++" "--" "+" "-" "*" "/" "%" "**" "+=" "-=" "*="
 "/=" "%=" "**=" "==" "===" "!=" "!==" ">=" "<=" "<<" ">>" ">>>" "<<=" ">>="
 ">>>=" "&" "|" "^" "&=" "|=" "^=" "&&" "||" "??" "&&=" "||=" "??="
] @keyword
(binary_expression operator: ["<" ">"] @keyword)
`;

const TYPED = `
(type_identifier) @function
(extends_clause value: (identifier) @function)
(method_signature name: (property_identifier) @function)
(required_parameter pattern: (identifier) @parameter)
(optional_parameter pattern: (identifier) @parameter)
(predefined_type) @constant
["abstract" "declare" "enum" "implements" "infer" "interface" "keyof" "namespace"
 "override" "private" "protected" "public" "readonly" "satisfies" "type"] @keyword
`;

const JSX = `
(jsx_opening_element name: (identifier) @function)
(jsx_self_closing_element name: (identifier) @function)
(jsx_closing_element name: (identifier) @function)
(jsx_attribute (property_identifier) @constant)
`;

const GO = `
(comment) @comment
[(interpreted_string_literal) (raw_string_literal) (rune_literal)] @string
[(float_literal) (int_literal) (imaginary_literal) (true) (false) (nil) (iota)] @constant
(const_spec name: (identifier) @constant)
(package_clause (package_identifier) @function)
(type_identifier) @function
(parameter_declaration name: (identifier) @parameter)
(variadic_parameter_declaration name: (identifier) @parameter)
(function_declaration name: (identifier) @function)
(method_declaration name: (field_identifier) @function)
(method_elem name: (field_identifier) @function)
(call_expression function: (identifier) @function)
(call_expression function: (selector_expression field: (field_identifier) @function))
[
 "break" "case" "chan" "const" "continue" "default" "defer" "else" "fallthrough"
 "for" "func" "go" "goto" "if" "import" "interface" "map" "package" "range" "return"
 "select" "struct" "switch" "type" "var"
 ":=" "=" "==" "!=" "!" ">" ">=" "<" "<=" "+" "-" "*" "/" "%" "++" "--" "<-"
 "+=" "-=" "*=" "/=" "%=" "<<" ">>" "<<=" ">>=" "&" "|" "^" "&^" "&=" "|=" "^="
 "&^=" "&&" "||" "~"
] @keyword
`;

const COLOUR_QUERIES: Readonly<Record<GrammarName, string>> = {
	java: `
 (method_declaration name: (identifier) @function)
 (method_invocation name: (identifier) @function)
 (constructor_declaration name: (identifier) @function)
 (class_declaration name: (identifier) @function)
 (formal_parameter name: (identifier) @parameter)`,
	kotlin: `
 (function_declaration (simple_identifier) @function)
 (call_expression (simple_identifier) @function)
 (parameter (simple_identifier) @parameter)
 (class_parameter (simple_identifier) @parameter)
 (interpolation_expression_start) @keyword
 (interpolation_identifier_start) @keyword
 (interpolation_expression_end) @keyword
 (interpolated_identifier) @parameter`,
	python: `
 (function_definition name: (identifier) @function)
 (class_definition name: (identifier) @function)
 (call function: (identifier) @function)
 (call function: (attribute attribute: (identifier) @function))
 (parameters (identifier) @parameter)
 (typed_parameter (identifier) @parameter)
 (typed_default_parameter name: (identifier) @parameter)
 (default_parameter name: (identifier) @parameter)
 (type (identifier) @function)
 (none) @constant`,
	rust: `
 (function_item name: (identifier) @function)
 (macro_invocation macro: (identifier) @function)
 (call_expression function: (identifier) @function)
 (call_expression function: (field_expression field: (field_identifier) @function))
 (parameter pattern: (identifier) @parameter)
 (primitive_type) @constant`,

	typescript: ECMA + TYPED,
	tsx: ECMA + TYPED + JSX,
	javascript:
		ECMA +
		JSX +
		`(formal_parameters (identifier) @parameter)
(class_declaration name: (identifier) @function)`,
	go: GO
};

export function queryForPack(language: ParserLanguage, name: GrammarName): string {
	const specific = COLOUR_QUERIES[name];
	switch (name) {
		case 'java':
		case 'python':
		case 'rust':
		case 'kotlin':
			return colourQuery(language, name, specific);
		case 'javascript':
		case 'typescript':
		case 'tsx':
		case 'go':
			return specific;
	}
}

const kinds = new Map<string, number>(TOKEN_KINDS.map((kind, i) => [kind, i + 1]));
kinds.set('plain', 0);

/**
 * web-tree-sitter and the viewer both use UTF-16 offsets. A byte per code
 * unit lets nested captures overwrite a string's interpolation, then its
 * contents, without ever emitting overlapping or multi-line runs.
 */
export function treeTokens(root: Node, source: string, query: Query): Uint8Array {
	const tokens = new Uint8Array(source.length);
	for (const { name, node } of query.captures(root)) {
		const kind = kinds.get(name);
		if (kind === undefined) throw new Error(`Unknown colour capture ${name}`);
		tokens.fill(kind, node.startIndex, node.endIndex);
	}
	if (query.didExceedMatchLimit()) throw new Error('Too many matches in a colour query');
	return tokens;
}
export function colourRows(
	tokens: Uint8Array,
	lines: readonly string[],
	longest = LONGEST_LINE_TO_COLOUR
) {
	let offset = 0;
	const rows = lines.map((line) => {
		const runs: ColourRun[] = [];
		const length = line.endsWith('\r') ? line.length - 1 : line.length;
		if (length <= longest) {
			for (let start = 0; start < length;) {
				const token = tokens[offset + start] ?? 0;
				let end = start + 1;
				while (end < length && tokens[offset + end] === token) end++;
				const kind = TOKEN_KINDS[token - 1];
				if (kind !== undefined)
					runs.push({ kind, start: characterCount(start), length: characterCount(end - start) });
				start = end;
			}
		}
		offset += line.length + 1;
		return runs;
	});
	return rows;
}
export function treeColours(
	root: Node,
	source: string,
	lines: readonly string[],
	query: Query
): PackedColours {
	return PackedColours.of(colourRows(treeTokens(root, source, query), lines));
}
