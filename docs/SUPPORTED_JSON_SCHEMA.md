# Supported JSON Schema Draft 2020-12 & `$ref` Guide

Schema Cast validates every input schema document against the **JSON Schema Draft 2020-12** meta-schema using AJV (`ajv/dist/2020.js`) before compiling it into the `SchemaGraph` IR.

## Supported Keywords

| Category | Supported Keywords | Notes |
|---|---|---|
| **Document** | `$schema`, `$id`, `title`, `description` | `title` (or `x-schema-cast.model`, or filename) sets the root model name |
| **Types** | `string`, `number`, `integer`, `boolean`, `null`, `object`, `array` | Array-union types like `["string", "null"]` are rejected |
| **Object** | `properties`, `required`, `additionalProperties` | `additionalProperties` supports `boolean` or a schema object |
| **Array** | `items`, `minItems`, `maxItems` | `items` must be a schema object |
| **Values** | `enum`, `const`, `default` | `enum` and `const` support scalar values (`string`, `number`, `boolean`, `null`) |
| **String** | `format`, `minLength`, `maxLength`, `pattern` | See format table below |
| **Numeric** | `minimum`, `maximum` | Applies to `number` and `integer` |
| **References** | `$defs`, `definitions`, `$ref` | Local pointers and relative local files |
| **Extension** | `x-schema-cast` | Root and property persistence metadata |

## Supported Formats

- `uuid`
- `email`
- `uri` / `url`
- `date-time`
- `date`
- `ipv4`, `ipv6`, `ip` (Zod generator)

Other `format` strings are preserved in the Graph IR (`PrimitiveTypeNode.format`) without claiming runtime enforcement in Zod.

## Explicitly Unsupported Keywords

To avoid silently discarding semantics, the compiler throws `UnsupportedKeywordError` if any of these keywords appear:
- `allOf`, `oneOf`, `anyOf`, `not`
- `if`, `then`, `else`
- `patternProperties`, `dependentSchemas`, `dependentRequired`, `dependencies`
- `prefixItems`, `contains`, `unevaluatedProperties`, `unevaluatedItems`, `propertyNames`
- `multipleOf`, `exclusiveMinimum`, `exclusiveMaximum`
- Array-union `type: [...]`

## `$ref` Resolution

- **In-document pointers:** `#/$defs/Name`, `#/definitions/Name`, and nested pointers such as `#/$defs/Address/properties/street`.
- **Relative file `$ref`s:** `./user.schema.json` or `./common.schema.json#/$defs/Address` when compiling from a file path (`compileSchemaFile()` or CLI `generate`/`watch`). Referenced files are also validated with AJV.
- **Repeated references:** Reused via `SchemaGraph.definitions` without duplicating definitions.
- **Circular references:** Direct (`Node -> Node`) and mutual (`A -> B -> A`) cycles are detected via an active resolution stack and marked `circular: true` on `DefinitionNode` and `ReferenceTypeNode` without creating infinite JavaScript object cycles.
- **Remote `$ref`s:** `http://`, `https://`, and other URI schemes throw `RefResolutionError` explicitly.

## Legacy Compatibility

For backward compatibility, Schema Cast also accepts the legacy `{ name: string, fields: [...] }` JSON/YAML format via `legacySchemaToGraph()`.
