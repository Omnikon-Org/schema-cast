# Current Limitations

This document lists the known limitations of Schema Cast based on the actual implementation.

## JSON Schema Compiler Limitations

1. **Composition & Conditional Keywords Unsupported:** `allOf`, `oneOf`, `anyOf`, `not`, `if`, `then`, `else`, `dependentSchemas`, `dependentRequired`, `patternProperties`, `prefixItems`, `contains`, `unevaluatedProperties`, `unevaluatedItems`, `propertyNames`, `multipleOf`, `exclusiveMinimum`, `exclusiveMaximum`, and array-union `type: [...]` throw `UnsupportedKeywordError`.
2. **Remote `$ref`s Unsupported:** `http://` and `https://` `$ref` targets throw `RefResolutionError`. Only local JSON pointers and relative file `$ref`s are supported.
3. **Root Must Be an Object:** Top-level schemas must define an object model (`type: "object"` or `properties`).

## Generator Limitations

1. **Zod Formats:** Only `email`, `uuid`, `uri`/`url`, `date-time`, `date`, `ipv4`, `ipv6`, and `ip` map to dedicated Zod validators. Other `format` strings fall back to `z.string()`.
2. **Mongoose Circular References:** Circular `$ref`s without relationship metadata fall back to `Schema.Types.Mixed`, as Mongoose subdocuments do not support infinite inline recursion.
3. **Mongoose `cascadeDelete`:** Emitted as a code comment rather than generating Mongoose `pre('deleteOne')` middleware.
4. **PostgreSQL Composite Primary Keys:** Only single-column `primaryKey` is supported per model.
5. **PostgreSQL Multi-File Table Ordering:** Each `.schema.json` file generates its own `.sql` file; when executing multiple `.sql` files with foreign keys, parent tables (e.g., `users.sql`) must be executed before child tables (e.g., `posts.sql`).
6. **PostgreSQL Foreign Key Targets:** `many-to-one` and `one-to-one` relationships require the referenced `$ref` model to declare `x-schema-cast.primaryKey: true`.

## Unimplemented Features

- **Prisma**, **TypeORM**, and **OpenAPI v3** generators are not implemented.
- **Diff-based SQL migrations** (`schema-cast migrate` / `ALTER TABLE` plans) are not implemented.
- **Cloud Dashboard (`packages/cloud`):** Contains experimental scaffolding only; not required for local CLI usage.
