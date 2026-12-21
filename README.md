<div align="center">

# schema-cast

**Compile standard JSON Schema (Draft 2020-12) into TypeScript interfaces, Zod validators, Mongoose schemas, and PostgreSQL DDL.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square)](https://opensource.org/licenses/MIT)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-blue?style=flat-square)](https://www.typescriptlang.org/)
[![Node](https://img.shields.io/badge/Node.js-20%2B-green?style=flat-square)](https://nodejs.org/)

Built by [Omnikon](https://github.com/Omnikon-Org).

</div>

---

## What Is Schema Cast?

Schema Cast is an offline-first schema compiler and CLI that treats **JSON Schema Draft 2020-12** as a single source of truth. By placing persistence and ORM hints inside the standard-compatible `x-schema-cast` extension object, you can generate synchronized backend and frontend artifacts without inventing or learning a proprietary schema DSL.

## The Problem It Solves

Full-stack TypeScript projects frequently duplicate data models across:
- TypeScript interfaces (`*.types.ts`)
- Runtime request validators (`*.zod.ts`)
- Document database models (`*.model.ts`)
- Relational SQL DDL (`*.sql`)

When one layer changes, the others drift out of sync. Schema Cast compiles a single `.schema.json` (or `.schema.yaml`) file into a normalized **SchemaGraph** Intermediate Representation (IR) and emits all four targets deterministically.

## Why Use Schema Cast?

- **Standard JSON Schema Draft 2020-12:** Validated with AJV against the official meta-schema; works with VS Code autocomplete, Spectral, and OpenAPI tooling.
- **No Lock-In (`x-schema-cast`):** Persistence metadata (`primaryKey`, `unique`, `tableName`, `timestamps`, `softDelete`, `indexes`, `relationship`, `cascadeDelete`, `dbType`) lives inside `x-schema-cast`, which standard validators safely ignore.
- **Local-First & Offline:** `schema-cast generate` and `schema-cast watch` run completely offline with zero network calls or account requirements.
- **Safe Code & SQL Generation:** Escapes identifiers, quotes reserved TypeScript/PostgreSQL keywords, validates custom `dbType` values, and preserves primary-key semantics without inventing defaults.

## Supported Generators

| Target | CLI Flag | Output File | Description |
|---|---|---|---|
| **TypeScript** | `ts` | `<name>.types.ts` | Interfaces, type aliases, JSDoc metadata, `$ref` types |
| **Zod** | `zod` | `<name>.zod.ts` | Runtime `z.object(...)` validators, constraints, formats, `z.lazy` cycles |
| **Mongoose** | `mongoose` | `<name>.model.ts` | Mongoose `Schema` definitions, `ObjectId` refs, indexes, timestamps |
| **PostgreSQL** | `postgres` | `<name>.sql` | `CREATE TABLE`, `PRIMARY KEY`, `FOREIGN KEY`, `CHECK`, `CREATE INDEX` |

---

## Installation

### From npm (when published)

```bash
npm install -D schema-cast
# or run directly
npx schema-cast --help
```

### From Source (Monorepo)

Requires **Node.js 20+** and **npm**:

```bash
git clone https://github.com/Omnikon-Org/schema-cast.git
cd schema-cast
npm install
npm run build
```

---

## Quick Start (< 5 Minutes)

### 1. Define a Schema (`example.schema.json`)

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://example.com/user.schema.json",
  "title": "User",
  "type": "object",
  "x-schema-cast": {
    "tableName": "users",
    "timestamps": true
  },
  "properties": {
    "id": {
      "type": "string",
      "format": "uuid",
      "x-schema-cast": { "primaryKey": true }
    },
    "email": {
      "type": "string",
      "format": "email",
      "x-schema-cast": { "unique": true }
    },
    "age": {
      "type": "number"
    },
    "role": {
      "type": "string",
      "enum": ["admin", "user", "guest"],
      "default": "user"
    },
    "createdAt": {
      "type": "string",
      "format": "date-time"
    },
    "profile": {
      "type": "object",
      "properties": {
        "bio": { "type": "string" },
        "avatar": { "type": "string" }
      }
    }
  },
  "required": ["id", "email", "createdAt"],
  "additionalProperties": false
}
```

### 2. Generate Code

```bash
node packages/cli/dist/cli.js generate -i example.schema.json -o ./generated
```

This writes four files into `./generated/`:
- `example.types.ts`
- `example.zod.ts`
- `example.model.ts`
- `example.sql`

### 3. Inspect the Generated Outputs

**`example.types.ts`:**
```ts
/** @x-schema-cast tableName=users, timestamps */
export interface User {
  /** @x-schema-cast primaryKey */
  id: string;
  /** @x-schema-cast unique */
  email: string;
  age?: number;
  /** @default "user" */
  role?: "admin" | "user" | "guest";
  createdAt: string;
  profile?: {
    bio?: string;
    avatar?: string;
  };
}
```

**`example.zod.ts`:**
```ts
import { z } from 'zod';

export const UserSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  age: z.number().optional(),
  role: z.enum(["admin", "user", "guest"]).default("user"),
  createdAt: z.string().datetime(),
  profile: z.object({
    bio: z.string().optional(),
    avatar: z.string().optional(),
  }).optional(),
}).strict();
```

**`example.model.ts`:**
```ts
import { Schema } from 'mongoose';

export const UserSchema = new Schema({
  // primaryKey | format: uuid
  id: { type: String, required: true, unique: true },
  // format: email
  email: { type: String, required: true, unique: true },
  age: { type: Number },
  role: { type: String, default: 'user', enum: ['admin', 'user', 'guest'] },
  createdAt: { type: Date, required: true },
  profile: {
    bio: { type: String },
    avatar: { type: String },
  },
}, { collection: 'users', timestamps: true, strict: true });
```

**`example.sql`:**
```sql
CREATE TABLE users (
  id UUID PRIMARY KEY,
  email VARCHAR NOT NULL UNIQUE,
  age DOUBLE PRECISION,
  role VARCHAR CHECK (role IN ('admin', 'user', 'guest')) DEFAULT 'user',
  created_at TIMESTAMPTZ NOT NULL,
  profile JSONB,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
```

---

## CLI Usage Examples

```bash
# Generate all 4 targets for a single file
schema-cast generate -i schemas/post.schema.json -o ./generated

# Generate only TypeScript and Zod
schema-cast generate -i example.schema.json -o ./generated --targets ts,zod

# Generate all *.schema.json / *.schema.yaml files in a directory
schema-cast generate -i ./schemas -o ./generated --all

# Watch a directory for schema changes
schema-cast watch -i ./schemas -o ./generated --targets ts,zod,postgres
```

---

## GitHub Actions Integration

Schema Cast provides an official composite GitHub Action at [`.github/actions/schema-cast`](.github/actions/schema-cast/README.md) to generate TypeScript, Zod, Mongoose, and PostgreSQL outputs in CI:

```yaml
- uses: Omnikon-Org/schema-cast/.github/actions/schema-cast@main
  with:
    schema-path: ./schemas
    output-path: ./generated
    targets: all
```

See [`.github/actions/schema-cast/README.md`](.github/actions/schema-cast/README.md) and [`examples/github-actions/`](examples/github-actions/) for full inputs, outputs, and workflow examples.

---

## Documentation

- [Getting Started & Monorepo Onboarding](docs/GETTING_STARTED.md)
- [CLI Reference](docs/CLI.md)
- [Supported JSON Schema & `$ref` Guide](docs/SUPPORTED_JSON_SCHEMA.md)
- [Generators & `x-schema-cast` Reference](docs/GENERATORS.md)
- [Practical Examples](docs/EXAMPLES.md)
- [Current Limitations](docs/LIMITATIONS.md)
- [Graph IR Design](docs/GRAPH_IR.md)

---

## Current Limitations

- **JSON Schema composition keywords:** `allOf`, `oneOf`, `anyOf`, `not`, `if`/`then`/`else`, `patternProperties`, and array-union `type: [...]` are explicitly rejected with `UnsupportedKeywordError`.
- **Remote `$ref`s:** HTTP/HTTPS `$ref` URLs are not fetched; only local JSON pointers (`#/$defs/...`, `#/definitions/...`) and relative file `$ref`s (`./user.schema.json`) are supported.
- **Unimplemented targets:** Prisma, TypeORM, OpenAPI, and diff-based SQL migrations (`ALTER TABLE`) are not implemented.

See [docs/LIMITATIONS.md](docs/LIMITATIONS.md) for the complete list.

---

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](CONTRIBUTING.md) for setup, testing, and PR guidelines.

## License

MIT © [Omnikon](https://github.com/Omnikon-Org)
