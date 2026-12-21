/** Colour queries for languages without a declaration pack. Capture names
 * are the viewer's token kinds. Only query literal keywords and operators
 * the parser actually exposes, never match words inside strings or comments. */
import type { Language } from 'web-tree-sitter';

const C = `
(function_declarator declarator: (identifier) @function)
(call_expression function: (identifier) @function)
(parameter_declaration declarator: (identifier) @parameter)
`;
const CSS = `
[(tag_name) (class_name) (id_name)] @function
(property_name) @constant
[(integer_value) (float_value) (color_value)] @constant
`;
const HTML = `
(tag_name) @function
(attribute_name) @constant
(quoted_attribute_value) @string
`;

const patterns: Readonly<Record<string, string>> = {
	c: C,
	cpp: C,
	csharp: `
(method_declaration name: (identifier) @function)
(class_declaration name: (identifier) @function)
(parameter name: (identifier) @parameter)
(invocation_expression function: (identifier) @function)`,
	css: CSS,
	scss: CSS + '(variable_name) @parameter',
	diff: `(location) @function (addition) @string (deletion) @keyword
 [(old_file) (new_file)] @constant`,
	dockerfile:
		'(image_name) @function (image_tag) @constant (variable) @parameter (unquoted_string) @string',
	graphql:
		'(operation_type) @keyword (field (name) @function) (variable) @parameter (named_type) @function (string_value) @string',
	html: HTML,
	svelte: HTML,
	vue: HTML + '(directive_value) @constant',
	ini: '(section_name) @function (setting_name) @constant (setting_value) @string',
	json: '(pair key: (string) @constant)',
	lua: '(function_declaration name: (identifier) @function) (parameters (identifier) @parameter) (function_call name: (identifier) @function)',
	make: '(targets) @function (variable_reference) @parameter (variable_assignment name: (word) @constant)',
	markdown_inline: `[(code_span) (link_destination) (uri_autolink) (email_autolink)] @string (link_text) @function [(strong_emphasis) (emphasis) (strikethrough)] @keyword`,
	markdown: `[(atx_heading) (setext_heading)] @function
 [(fenced_code_block_delimiter) (info_string) (block_quote_marker)] @keyword
 [(indented_code_block) (code_fence_content)] @string (link_destination) @string`,
	php: '[(php_tag) (php_end_tag)] @keyword (function_definition name: (name) @function) (method_declaration name: (name) @function) (function_call_expression function: (name) @function) (variable_name) @parameter',
	protobuf: '[(message_name) (enum_name) (type)] @function (field_number) @constant',
	ruby: '(method name: (identifier) @function) (call method: (identifier) @function) (method_parameters (identifier) @parameter) (constant) @constant',
	bash: '(command_name) @function (variable_name) @parameter (function_definition name: (word) @function)',
	sql: `(invocation (object_reference) @function) (literal) @string
 ((literal) @constant (#match? @constant "^[0-9]"))`,
	swift:
		'(function_declaration name: (simple_identifier) @function) (parameter (simple_identifier) @parameter) (call_expression (simple_identifier) @function)',
	toml: '[(bare_key) (quoted_key)] @function',
	xml: '(Name) @function (Attribute (Name) @constant) (AttValue) @string (Comment) @comment (XMLDecl) @keyword',
	yaml: `[(string_scalar) (double_quote_scalar) (single_quote_scalar) (block_scalar)] @string
 [(integer_scalar) (float_scalar) (null_scalar) (boolean_scalar)] @constant
 (block_mapping_pair key: (flow_node (plain_scalar (string_scalar) @function)))
 (flow_mapping (flow_pair key: (flow_node (plain_scalar (string_scalar) @function))))`
};

const shared: Readonly<Record<string, string>> = {
	comment:
		'comment line_comment block_comment multiline_comment single_line_comment js_comment marginalia shebang_line hash_bang_line',
	string:
		'string string_literal character_literal char_literal raw_string_literal raw_string string_value encapsed_string line_string_literal multi_line_string_literal regex_literal verbatim_string_literal interpolated_string_expression ansi_c_string',
	constant:
		'integer float number true false null nil boolean integer_literal boolean_literal nil_literal null_literal float_literal real_literal hex_literal bin_literal oct_literal decimal_integer_literal decimal_floating_point_literal hex_integer_literal binary_integer_literal octal_integer_literal hex_floating_point_literal number_literal',
	keyword:
		'primitive_type void_type predefined_type integral_type floating_point_type boolean_type modifiers visibility_modifier modifier',
	function: 'type_identifier',
	plain: 'interpolation interpolated_expression'
};

export function colourQuery(language: Language, name: string, specific = patterns[name]): string {
	if (specific === undefined) throw new Error('Missing colour query for ' + name);
	const rules = new Set<string>();
	const markup = ['svelte', 'html', 'vue', 'xml', 'markdown', 'markdown_inline', 'diff'].includes(
		name
	);
	for (let i = 1; i < language.nodeTypeCount; i++) {
		if (!language.nodeTypeIsVisible(i)) continue;
		const text = language.nodeTypeForId(i);
		if (!text) continue;
		if (language.nodeTypeIsNamed(i)) {
			if (text.startsWith('keyword_')) rules.add('(' + text + ') @keyword');
		} else if (!markup && /^(?:[a-zA-Z][a-zA-Z0-9_]*|[-+*/%<>=!&|^~?]+)$/.test(text)) {
			rules.add(
				JSON.stringify(text) + (/^(?:true|false|null|nil)$/.test(text) ? ' @constant' : ' @keyword')
			);
		}
	}
	for (const [kind, types] of Object.entries(shared)) {
		for (const type of types.split(' ')) {
			if (language.idForNodeType(type, true) !== null) rules.add('(' + type + ') @' + kind);
		}
	}
	return [...rules, specific].join('\n');
}
