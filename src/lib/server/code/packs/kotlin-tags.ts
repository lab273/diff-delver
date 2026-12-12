/**
 * Kotlin's tag query (DESIGN 8.7), diff delver's own, written for the grammar
 * built from a pinned commit (`grammars/kotlin/`), which parses Kotlin 2.x.
 *
 * Each definition is captured as `@definition.<kind>`, its name as `@name`
 * and, where it has one, the start of its body as `@body`, so its header is
 * its own text up to its body. Classes, interfaces, enums and annotation
 * classes are all a `class_declaration` in this grammar, told apart by their
 * keywords (`kotlin.ts`). A companion object may have no name; it is then
 * `Companion`, as Kotlin calls it. A property's body is what follows its
 * type: its initialiser from `=`, its delegate from `by`, or its getter.
 * A class's parameter is a property when it says `val` or `var`, and
 * otherwise a parameter, as a function's and a lambda's are (`kotlin.ts`);
 * so are a `for` loop's variables and a `catch`'s exception. A parameter is
 * always local.
 *
 * `@reference` is every name written, `@import` each import and `@package`
 * the package: the worker leaves out a reference that is a definition's own
 * name.
 */
export const KOTLIN_TAGS = String.raw`
(class_declaration
  (type_identifier) @name
  [(class_body) (enum_class_body)]? @body) @definition.class

(object_declaration
  (type_identifier) @name
  (class_body)? @body) @definition.object

(companion_object
  (type_identifier)? @name
  (class_body)? @body) @definition.object

(function_declaration
  (simple_identifier) @name
  (function_body)? @body) @definition.function

(property_declaration
  (variable_declaration (simple_identifier) @name)
  ["=" (property_delegate) (getter) (setter)]? @body) @definition.property

(type_alias
  (type_identifier) @name) @definition.type_alias

(secondary_constructor
  "{"? @body) @definition.constructor

(enum_entry
  (simple_identifier) @name
  (class_body)? @body) @definition.enum_entry

(class_parameter
  (simple_identifier) @name) @definition.class_parameter

(parameter
  (simple_identifier) @name) @definition.parameter

(lambda_parameters
  (variable_declaration (simple_identifier) @name) @definition.parameter)

(lambda_parameters
  (multi_variable_declaration
    (variable_declaration (simple_identifier) @name) @definition.parameter))

(for_statement
  (variable_declaration (simple_identifier) @name) @definition.parameter)

(for_statement
  (multi_variable_declaration
    (variable_declaration (simple_identifier) @name) @definition.parameter))

(catch_block
  (simple_identifier) @name @definition.parameter)

(simple_identifier) @reference
(type_identifier) @reference

(import_header (identifier) @import (wildcard_import)? @import.wildcard)

(package_header (identifier) @package)
`;
