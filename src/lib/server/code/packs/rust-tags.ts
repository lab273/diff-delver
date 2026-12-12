/**
 * Rust's tag query (DESIGN 8.7), diff delver's own. The grammar package's
 * own query finds items but not `impl` blocks, so a method there has no
 * container, and takes only calls for uses. This one finds `impl` blocks,
 * which hold their methods, and constants, statics, fields, enum variants
 * and locals too, and takes every name written for a use, a macro's and an
 * enum variant's, as `Some` in `Some(x)`, among them.
 *
 * Each definition is captured as `@definition.<kind>`, its name as `@name`
 * and the start of its body as `@body`, so its header is its text up to its
 * body, the attributes before it included (`rust.ts`), and an item's `;`
 * left off. A constant's, a static's and a variable's header stops at its
 * value, or at its `;` when it has none (`@value`). An `impl` block has no
 * name of its own: it is named after its type, and its trait, as
 * `Display for Line` (`rust.ts`), and it is never what a name is looked up
 * to. A name a pattern binds, in a parameter, a `let`, a loop, an `if let`
 * or a `match` arm, is a `binding`, a parameter or a variable by where the
 * pattern is.
 *
 * `@reference` is every name written and `@import` each `use`.
 */
export const RUST_TAGS = String.raw`
(struct_item
  name: (type_identifier) @name
  body: (field_declaration_list)? @body
  ";"? @body) @definition.struct

(union_item
  name: (type_identifier) @name
  body: (field_declaration_list) @body) @definition.struct

(enum_item
  name: (type_identifier) @name
  body: (enum_variant_list) @body) @definition.enum

(enum_variant
  name: (identifier) @name
  body: (field_declaration_list)? @body
  "="? @value) @definition.enum_entry

(trait_item
  name: (type_identifier) @name
  body: (declaration_list) @body) @definition.trait

(impl_item
  body: (declaration_list) @body) @definition.impl

(function_item
  name: (identifier) @name
  body: (block) @body) @definition.function

(function_signature_item
  name: (identifier) @name
  ";" @body) @definition.function

(const_item
  name: (identifier) @name
  "="? @value
  ";"? @value) @definition.constant

(static_item
  name: (identifier) @name
  "="? @value
  ";"? @value) @definition.static

(type_item
  name: (type_identifier) @name
  ";" @body) @definition.type_alias

(associated_type
  name: (type_identifier) @name
  ";" @body) @definition.type_alias

(mod_item
  name: (identifier) @name
  body: (declaration_list)? @body
  ";"? @body) @definition.module

(macro_definition
  name: (identifier) @name
  ["{" "(" "["] @body) @definition.macro

(field_declaration
  name: (field_identifier) @name) @definition.field

(let_declaration
  pattern: (identifier) @name
  "="? @value
  ";"? @value) @definition.variable

(parameter
  pattern: (identifier) @name) @definition.parameter

(closure_parameters
  (identifier) @name @definition.parameter)

(tuple_pattern (identifier) @name @definition.binding)
(tuple_struct_pattern (identifier) @name @definition.binding)
(slice_pattern (identifier) @name @definition.binding)
(field_pattern name: (shorthand_field_identifier) @name @definition.binding)
(field_pattern pattern: (identifier) @name @definition.binding)
(ref_pattern (identifier) @name @definition.binding)
(mut_pattern (identifier) @name @definition.binding)
(captured_pattern (identifier) @name @definition.binding)
(or_pattern (identifier) @name @definition.binding)
(for_expression pattern: (identifier) @name @definition.binding)
(let_condition pattern: (identifier) @name @definition.binding)
(match_pattern (identifier) @name @definition.binding)

(identifier) @reference
(type_identifier) @reference
(field_identifier) @reference
(shorthand_field_identifier) @reference

(use_declaration
  argument: (_) @import)
`;
