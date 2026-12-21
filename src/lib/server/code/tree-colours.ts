/** Colour from the same syntax tree as the tags. Only the code worker runs these queries. */
import type { Node, Query } from 'web-tree-sitter';
import { grammarOf, type GrammarName } from '#lib/core/code/grammars.ts';
import type { Language } from '#lib/core/highlight/language.ts';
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

export const COLOUR_QUERIES: Partial<Readonly<Record<GrammarName, string>>> = {
	typescript: ECMA + TYPED,
	tsx: ECMA + TYPED + JSX,
	javascript:
		ECMA +
		JSX +
		`(formal_parameters (identifier) @parameter)
(class_declaration name: (identifier) @function)`,
	go: GO
};

export function hasTreeColours(language: Language): boolean {
	const grammar = grammarOf(language);
	return grammar !== undefined && COLOUR_QUERIES[grammar.name] !== undefined;
}

const kinds = new Map<string, number>(TOKEN_KINDS.map((kind, i) => [kind, i + 1]));
kinds.set('plain', 0);

/**
 * web-tree-sitter and the viewer both use UTF-16 offsets. A byte per code
 * unit lets nested captures overwrite a string's interpolation, then its
 * contents, without ever emitting overlapping or multi-line runs.
 */
export function treeColours(
	root: Node,
	source: string,
	lines: readonly string[],
	query: Query
): PackedColours {
	const tokens = new Uint8Array(source.length);
	for (const { name, node } of query.captures(root)) {
		const kind = kinds.get(name);
		if (kind === undefined) throw new Error(`Unknown colour capture ${name}`);
		tokens.fill(kind, node.startIndex, node.endIndex);
	}
	if (query.didExceedMatchLimit()) throw new Error('Too many matches in a colour query');
	let offset = 0;
	const rows = lines.map((line) => {
		const runs: ColourRun[] = [];
		if (line.length <= LONGEST_LINE_TO_COLOUR) {
			for (let start = 0; start < line.length;) {
				const token = tokens[offset + start] ?? 0;
				let end = start + 1;
				while (end < line.length && tokens[offset + end] === token) end++;
				const kind = TOKEN_KINDS[token - 1];
				if (kind !== undefined)
					runs.push({ kind, start: characterCount(start), length: characterCount(end - start) });
				start = end;
			}
		}
		offset += line.length + 1;
		return runs;
	});
	return PackedColours.of(rows);
}
