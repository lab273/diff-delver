/**
 * The tag queries of JavaScript and TypeScript (DESIGN 8.7), diff delver's
 * own. JavaScript's grammar package's query takes an object literal's key
 * that holds a function, as `delay: () => 0`, for a definition; here it is
 * none, as it declares nothing a name can be looked up to, and the
 * functions in it are local to the declaration that holds the object.
 * TypeScript's grammar holds JavaScript's, so its query is JavaScript's
 * with what TypeScript adds: interfaces, type aliases, enums and their
 * members, namespaces, signatures, typed parameters and type names.
 *
 * Each definition is captured as `@definition.<kind>`, its name as `@name`
 * and the start of its body as `@body`, so its header is its text up to its
 * body. A variable's header stops at its value (`@value`), unless the value
 * is a function, whose header goes on to its body, parameters and all, as
 * `export const delay = (ms: number): Promise<void> =>`. A variable that is
 * one of several declared at once starts with their declaration's keyword
 * (`@declaration`), and `export` and `declare` start their declaration's
 * header (`javascript.ts`). A type alias's header stops at its object
 * type, written alone, joined to others, as `type ListProps = Children &
 * {`, or one of several it may be, as `type Shape = { round: true } | {`,
 * whose members are the alias's. A constructor's parameter with `private`,
 * `public`, `protected` or `readonly` is also a property of its class
 * (`parameter_property`). A name bound by a pattern, in a parameter or a
 * declaration, is a `binding`, which the pack makes a parameter or a
 * variable by where the pattern is.
 *
 * `@reference` is every name written, private names and JSX's element
 * names among them, as `Command.Item` in `<Command.Item>`.
 */

/** What JavaScript's and TypeScript's queries share, which both grammars read. */
const SHARED = String.raw`
(class_declaration
  name: (_) @name
  body: (class_body) @body) @definition.class

(function_declaration
  name: (identifier) @name
  body: (statement_block) @body) @definition.function

(generator_function_declaration
  name: (identifier) @name
  body: (statement_block) @body) @definition.function

(method_definition
  name: (_) @name
  body: (statement_block) @body) @definition.method

(lexical_declaration
  (variable_declarator
    name: (identifier) @name
    "="? @value
    value: [
      (arrow_function body: (_) @body)
      (function_expression body: (_) @body)
      (generator_function body: (_) @body)
    ]?) @definition.variable) @declaration

(variable_declaration
  (variable_declarator
    name: (identifier) @name
    "="? @value
    value: [
      (arrow_function body: (_) @body)
      (function_expression body: (_) @body)
      (generator_function body: (_) @body)
    ]?) @definition.variable) @declaration

(object_pattern
  (shorthand_property_identifier_pattern) @name @definition.binding)

(object_pattern
  (pair_pattern
    value: (identifier) @name @definition.binding))

(object_pattern
  (object_assignment_pattern
    left: (shorthand_property_identifier_pattern) @name @definition.binding))

(pair_pattern
  value: (assignment_pattern
    left: (identifier) @name @definition.binding))

(array_pattern
  (identifier) @name @definition.binding)

(array_pattern
  (assignment_pattern
    left: (identifier) @name @definition.binding))

(rest_pattern
  (identifier) @name @definition.binding)

(for_in_statement
  left: (identifier) @name @definition.binding)

(arrow_function
  parameter: (identifier) @name @definition.parameter)

(catch_clause
  parameter: (identifier) @name @definition.parameter)

(identifier) @reference
(property_identifier) @reference
(private_property_identifier) @reference
(shorthand_property_identifier) @reference
`;

/** JavaScript's query. */
export const JAVASCRIPT_TAGS = String.raw`
${SHARED}

(field_definition
  property: (_) @name
  "="? @value) @definition.property

(formal_parameters
  (identifier) @name @definition.parameter)

(formal_parameters
  (assignment_pattern
    left: (identifier) @name) @definition.parameter)
`;

/** TypeScript's query, for TypeScript and TSX alike. */
export const TYPESCRIPT_TAGS = String.raw`
${SHARED}

(abstract_class_declaration
  name: (_) @name
  body: (class_body) @body) @definition.class

(interface_declaration
  name: (_) @name
  body: (_) @body) @definition.interface

(type_alias_declaration
  name: (_) @name
  value: [
    (object_type) @body
    (intersection_type [
      (object_type) @body
      (intersection_type [
        (object_type) @body
        (intersection_type (object_type) @body)
      ])
    ])
    (union_type [
      (object_type) @body
      (union_type [
        (object_type) @body
        (union_type (object_type) @body)
      ])
    ])
  ]?
  ";"? @body) @definition.type_alias

(enum_declaration
  name: (_) @name
  body: (enum_body) @body) @definition.enum

(enum_body
  name: (property_identifier) @name @definition.enum_entry)

(enum_assignment
  name: (_) @name
  "=" @value) @definition.enum_entry

(internal_module
  name: (_) @name
  body: (statement_block) @body) @definition.module

(module
  name: (_) @name
  body: (statement_block) @body) @definition.module

(function_signature
  name: (_) @name
  ";"? @body) @definition.function

(method_signature
  name: (_) @name) @definition.method

(abstract_method_signature
  name: (_) @name) @definition.method

(property_signature
  name: (_) @name) @definition.property

(public_field_definition
  name: (_) @name
  "="? @value) @definition.property

(required_parameter
  pattern: (identifier) @name
  "="? @value) @definition.parameter

(optional_parameter
  pattern: (identifier) @name
  "="? @value) @definition.parameter

(required_parameter
  (accessibility_modifier)
  pattern: (identifier) @name
  "="? @value) @definition.parameter_property

(required_parameter
  "readonly"
  pattern: (identifier) @name
  "="? @value) @definition.parameter_property

(optional_parameter
  (accessibility_modifier)
  pattern: (identifier) @name
  "="? @value) @definition.parameter_property

(optional_parameter
  "readonly"
  pattern: (identifier) @name
  "="? @value) @definition.parameter_property

(type_identifier) @reference
`;
