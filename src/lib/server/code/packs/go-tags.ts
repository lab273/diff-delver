/**
 * Go's tag query (DESIGN 8.7). A function or method's header stops at its
 * block, and a constant or variable's at its initializer. A spec with
 * several names gives each its own definition. The blank identifier binds
 * nothing. A range or receive clause binds names only with `:=`.
 */
export const GO_TAGS = String.raw`
(function_declaration name: (identifier) @name body: (block)? @body) @definition.function
(method_declaration name: (field_identifier) @name body: (block)? @body) @definition.method
(method_elem name: (field_identifier) @name) @definition.method

(type_spec name: (type_identifier) @name) @definition.type
(type_alias name: (type_identifier) @name) @definition.alias

((field_declaration name: (field_identifier) @name) @definition.field
 (#not-eq? @name "_"))
((const_spec (identifier) @name "="? @value) @definition.constant
 (#not-eq? @name "_"))
((var_spec name: (identifier) @name "="? @value) @definition.variable
 (#not-eq? @name "_"))

((parameter_declaration name: (identifier) @name) @definition.parameter
 (#not-eq? @name "_"))
((variadic_parameter_declaration name: (identifier) @name) @definition.parameter
 (#not-eq? @name "_"))
((type_parameter_declaration name: (identifier) @name) @definition.parameter
 (#not-eq? @name "_"))
((short_var_declaration left: (expression_list (identifier) @name) ":=" @value) @definition.variable
 (#not-eq? @name "_"))
((range_clause left: (expression_list (identifier) @name) ":=" @value) @definition.variable
 (#not-eq? @name "_"))
((receive_statement left: (expression_list (identifier) @name) ":=" @value) @definition.variable
 (#not-eq? @name "_"))
((type_switch_statement alias: (expression_list (identifier) @name @definition.variable))
 (#not-eq? @name "_"))

[(identifier) (type_identifier) (field_identifier)] @reference
`;
