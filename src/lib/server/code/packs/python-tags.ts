/**
 * Python's tag query (DESIGN 8.7), diff delver's own. The grammar package's
 * own query finds classes, functions, module constants and calls; this one
 * finds attributes of classes and variables of functions too, those `:=`
 * assigns among them, every parameter, the names loops, comprehensions, `with` and `except` bind, and
 * every name written, not only those called.
 *
 * Each definition is captured as `@definition.<kind>`, its name as `@name`
 * and, as the start of its body, the `:` before it (`@body`), so a header is
 * `def total(items: list[Line]) -> int`, decorators and all (`python.ts`).
 * An assignment's header stops at its value (`@value`), so it is its name
 * and any type, as `MOST: int`. Whether a function is a method, and an
 * assignment a constant, a class's field or a function's variable, is the
 * pack's to say, by where it is.
 *
 * `@reference` is every name written and `@import` each import.
 */
export const PYTHON_TAGS = String.raw`
(class_definition
  name: (identifier) @name
  ":" @body) @definition.class

(function_definition
  name: (identifier) @name
  ":" @body) @definition.function

(expression_statement
  (assignment
    left: (identifier) @name
    "="? @value) @definition.variable)

(expression_statement
  (assignment
    left: (pattern_list
      (identifier) @name @definition.variable)))

(expression_statement
  (assignment
    left: (tuple_pattern
      (identifier) @name @definition.variable)))

(named_expression
  name: (identifier) @name
  ":=" @value) @definition.variable

(parameters
  (identifier) @name @definition.parameter)

(lambda_parameters
  (identifier) @name @definition.parameter)

(typed_parameter
  .
  (identifier) @name) @definition.parameter

(default_parameter
  name: (identifier) @name
  "=" @value) @definition.parameter

(typed_default_parameter
  name: (identifier) @name
  "=" @value) @definition.parameter

(list_splat_pattern
  (identifier) @name @definition.parameter)

(dictionary_splat_pattern
  (identifier) @name @definition.parameter)

(for_statement
  left: (identifier) @name @definition.binding)

(for_statement
  left: (pattern_list
    (identifier) @name @definition.binding))

(for_statement
  left: (tuple_pattern
    (identifier) @name @definition.binding))

(for_in_clause
  left: (identifier) @name @definition.binding)

(for_in_clause
  left: (pattern_list
    (identifier) @name @definition.binding))

(for_in_clause
  left: (tuple_pattern
    (identifier) @name @definition.binding))

(as_pattern_target
  (identifier) @name @definition.binding)

(identifier) @reference

(import_statement) @import
(import_from_statement) @import
`;
