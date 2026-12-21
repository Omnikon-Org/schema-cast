# Schema Cast — Normalized Graph IR Design

The Schema Cast Graph IR (`packages/core/src/ir.ts`) is a generator-independent, normalized Intermediate Representation produced by compiling JSON Schema Draft 2020-12 documents (and optionally legacy `{ name, fields }` definitions).

## Design Goals

1. **Generator-Independent:** Contains no TypeScript, Zod, Mongoose, or PostgreSQL syntax. Generators read pure semantic nodes.
2. **Graph-Capable:** Supports local definitions (`#/$defs/*`, `#/definitions/*`), cross-file local references (when compiling from disk), repeated references, and circular references without infinite JS object cycles.
3. **Constraint-Preserving:** Retains JSON Schema validation constraints (`minLength`, `maxLength`, `pattern`, `minimum`, `maximum`, `minItems`, `maxItems`, `format`, `enum`, `const`, `default`, `additionalProperties`).
4. **Metadata-Aware:** Preserves `x-schema-cast` root and property metadata cleanly separated from structural types.

## Structure Overview

```
SchemaGraph
├── root: ModelNode
│   ├── name: string
│   ├── title?: string
│   ├── description?: string
│   ├── schemaId?: string
│   ├── properties: Record<string, PropertyNode>
│   ├── required: string[]
│   ├── additionalProperties: boolean | TypeNode
│   └── metadata?: RootMetadata
└── definitions: Record<string, DefinitionNode>
    └── [refKey]: { name, pointer, type: TypeNode, circular?: boolean }
```

### `TypeNode` Union
- `primitive`: `string | number | integer | boolean | null` + optional `format`, `default`, `description`, string/numeric constraints
- `object`: nested `properties`, `required`, `additionalProperties`, `metadata`
- `array`: `items: TypeNode`, `minItems`, `maxItems`
- `enum`: `values: Array<string | number | boolean | null>`, optional `valueType`
- `const`: `value: string | number | boolean | null`
- `ref`: `target: string` (normalized key in `SchemaGraph.definitions`), `refPath: string`, `circular: boolean`

### `x-schema-cast` Metadata
- **RootMetadata:** `model`, `tableName`, `timestamps`, `softDelete`, `indexes` (`{ fields, unique?, name? }[]`)
- **PropertyMetadata:** `primaryKey`, `unique`, `dbType`, `relationship` (`one-to-one | one-to-many | many-to-one | many-to-many`), `cascadeDelete`, `ownership`
