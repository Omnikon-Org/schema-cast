# Generators & `x-schema-cast` Reference

All four generators consume the normalized `SchemaGraph` IR (`packages/core/src/ir.ts`).

---

## 1. `x-schema-cast` Metadata

### Root Metadata (`x-schema-cast` at schema root)

| Key | Type | Description |
|---|---|---|
| `model` | `string` | Explicit model name (overrides `title`) |
| `tableName` | `string` | PostgreSQL table name / Mongoose collection name |
| `timestamps` | `boolean` | Enables `createdAt`/`updatedAt` (`created_at`/`updated_at`) |
| `softDelete` | `boolean` | Adds `deletedAt` (`deleted_at`) if not already defined |
| `indexes` | `{ fields: string[], unique?: boolean, name?: string }[]` | Secondary/compound indexes |

### Property Metadata (`x-schema-cast` on a property)

| Key | Type | Description |
|---|---|---|
| `primaryKey` | `boolean` | Marks the field as primary key |
| `unique` | `boolean` | Enforces unique constraint |
| `dbType` | `string` | Explicit database type override |
| `relationship` | `'one-to-one' \| 'one-to-many' \| 'many-to-one' \| 'many-to-many'` | Relationship kind |
| `cascadeDelete` | `boolean` | Emits `ON DELETE CASCADE` in PostgreSQL; documented in Mongoose comment |
| `ownership` | `boolean` | Preserved in IR and generator comments |

Unknown keys or invalid types inside `x-schema-cast` throw `MetadataValidationError`.

---

## 2. TypeScript Generator (`generateTypeScript`)

- Emits `export interface` for object models/definitions and `export type` for non-object definitions.
- Sanitizes type names (`sanitizeTypeName`) and avoids TypeScript reserved keywords (`Record` -> `RecordModel`).
- Quotes non-identifier property keys (e.g., `"first-name": string;`).
- Emits JSDoc comments for `description`, `@default`, and `@x-schema-cast` metadata.
- Emits `[key: string]: T;` when `additionalProperties` is a schema object, or `[key: string]: unknown;` on empty objects when `additionalProperties: true`.

---

## 3. Zod Generator (`generateZod`)

- Maps `integer` -> `z.number().int()`, `number` -> `z.number()`, `string` -> `z.string()`, `boolean` -> `z.boolean()`, `null` -> `z.null()`.
- Applies formats (`.uuid()`, `.email()`, `.url()`, `.datetime()`, `.date()`, `.ip()`) and constraints (`.min()`, `.max()`, `.regex()`).
- Chains `.default(...)` without `.optional()`, or `.optional()` when not required and no default is present.
- Maps `additionalProperties: false` -> `.strict()` and schema `additionalProperties` -> `.catchall(...)`.
- Topologically orders `$defs` and emits `z.lazy(() => ...)` with explicit `z.ZodType<...>` annotations for circular references.

---

## 4. Mongoose Generator (`generateMongoose`)

- **Primary Key Semantics:** Does **not** skip a property named `id` or silently replace a string UUID primary key with `ObjectId`. When `id` is `type: "string", format: "uuid", primaryKey: true`, it emits `id: { type: String, required: true, unique: true }`. If `_id` is explicitly declared, duplicate `unique: true` is omitted. If no custom primary key is declared, MongoDB's default `_id: ObjectId` applies.
- **Metadata:** Emits `{ collection, timestamps: true, strict: true }` options, `deletedAt: { type: Date, default: null }` for `softDelete` (without duplicating if `deletedAt` exists), and `Schema.index(...)` calls.
- **Relationships:**
  - `many-to-one` / `one-to-one` with `$ref`: `{ type: Schema.Types.ObjectId, ref: '<TargetModel>' }`.
  - `one-to-many` / `many-to-many` with array `$ref`: `{ type: [{ type: Schema.Types.ObjectId, ref: '<TargetModel>' }] }`.
  - `dbType: 'ObjectId'`: `Schema.Types.ObjectId`.
  - `cascadeDelete: true`: Documented in a comment (not emitted as destructive middleware).

---

## 5. PostgreSQL Generator (`generatePostgres`)

- **Type Mappings:**
  - `string` -> `VARCHAR` (or `VARCHAR(N)` if `maxLength` is set)
  - `string` (`format: "uuid"`) -> `UUID`
  - `string` (`format: "date-time"`) -> `TIMESTAMPTZ` (preserves RFC 3339 timezone offsets)
  - `string` (`format: "date"`) -> `DATE`
  - `integer` -> `INTEGER`; `number` -> `DOUBLE PRECISION`; `boolean` -> `BOOLEAN`; `null` -> `TEXT`
  - `object` -> `JSONB`; `array` of scalars -> `<TYPE>[]`; `array` of objects -> `JSONB`
- **UUID Primary Key Semantics:** Emits `id UUID PRIMARY KEY` **without** inventing `DEFAULT gen_random_uuid()`. Explicit JSON Schema `default` values are preserved. Automatic `DEFAULT gen_random_uuid()` is only emitted when opted in programmatically via `generatePostgres(graph, { generateUuidDefaults: true })`.
- **Timestamps & Soft Delete:** `timestamps: true` adds `created_at TIMESTAMPTZ DEFAULT NOW()` and `updated_at TIMESTAMPTZ DEFAULT NOW()` (skipping if already defined). `softDelete: true` adds `deleted_at TIMESTAMPTZ`.
- **Relationships:**
  - `many-to-one` / `one-to-one`: Emits `<col> <target_pk_type> [NOT NULL] [UNIQUE] REFERENCES <target_table>(<target_pk>) [ON DELETE CASCADE]`. Requires the target model to define a `primaryKey`.
  - `many-to-many`: Emits a deterministic join table `<root_table>_<target_table>` with composite `PRIMARY KEY` and `ON DELETE CASCADE` foreign keys.
  - `one-to-many`: Emits a SQL comment noting the foreign key lives on the child table.
- **SQL Safety:** Quotes reserved PostgreSQL keywords and special identifiers (`quoteIdentifier`), escapes single-quoted strings (`escapeSqlString`), and validates `x-schema-cast.dbType` against a strict type allowlist (`SAFE_DB_TYPE_RE`).
