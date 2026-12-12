/**
 * Java's tag query (DESIGN 8.7), diff delver's own. The grammar package's
 * own query finds only classes, interfaces and methods; this one finds
 * every kind of type, records and annotation types among them, with their
 * fields, constructors, enum constants and annotation elements.
 *
 * Each definition is captured as `@definition.<kind>`, its name as `@name`
 * and the start of its body as `@body`, so its header is its text up to its
 * body: a method's `;` with no body is left off too, as are an enum
 * constant's arguments. A field or variable's
 * header stops at its value (`@value`), and one of several declared at once,
 * as in `int a = 1, b = 2;`, starts with their declaration's modifiers and
 * type (`@declaration`), so `b`'s header is `int b`. A constructor is named
 * `constructor`, as Kotlin's are, so the class's name finds the class. A
 * record's components are its fields; a method's, a constructor's and a
 * lambda's parameters, a loop's variable, a caught exception and a
 * resource are parameters and variables, local to what declares them.
 *
 * `@reference` is every name written, `@import` each import and `@package`
 * the package.
 */
export const JAVA_TAGS = String.raw`
(class_declaration
  name: (identifier) @name
  body: (class_body) @body) @definition.class

(interface_declaration
  name: (identifier) @name
  body: (interface_body) @body) @definition.interface

(enum_declaration
  name: (identifier) @name
  body: (enum_body) @body) @definition.enum

(record_declaration
  name: (identifier) @name
  body: (class_body) @body) @definition.record

(annotation_type_declaration
  name: (identifier) @name
  body: (annotation_type_body) @body) @definition.annotation

(method_declaration
  name: (identifier) @name
  [(block) ";"]? @body) @definition.method

(annotation_type_element_declaration
  name: (identifier) @name
  ["default" ";"]? @body) @definition.method

(constructor_declaration
  body: (constructor_body) @body) @definition.constructor

(compact_constructor_declaration
  body: (block) @body) @definition.constructor

(enum_constant
  name: (identifier) @name
  arguments: (argument_list)? @body
  body: (class_body)? @body) @definition.enum_entry

(field_declaration
  declarator: (variable_declarator
    name: (identifier) @name
    "="? @value) @definition.field) @declaration

(constant_declaration
  declarator: (variable_declarator
    name: (identifier) @name
    "="? @value) @definition.field) @declaration

(local_variable_declaration
  declarator: (variable_declarator
    name: (identifier) @name
    "="? @value) @definition.variable) @declaration

(formal_parameter
  name: (identifier) @name) @definition.parameter

(spread_parameter
  (variable_declarator
    name: (identifier) @name)) @definition.parameter

(lambda_expression
  parameters: (identifier) @name @definition.parameter)

(inferred_parameters
  (identifier) @name @definition.parameter)

(enhanced_for_statement
  name: (identifier) @name @definition.parameter)

(catch_formal_parameter
  name: (identifier) @name) @definition.parameter

(resource
  name: (identifier) @name
  "=" @value) @definition.variable

(identifier) @reference
(type_identifier) @reference

(import_declaration
  [(scoped_identifier) (identifier)] @import
  (asterisk)? @import.wildcard)

(package_declaration
  [(scoped_identifier) (identifier)] @package)
`;
