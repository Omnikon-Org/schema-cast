# Getting Started with Schema Cast

This guide walks you through setting up the Schema Cast monorepo, running tests, and generating TypeScript, Zod, Mongoose, and PostgreSQL outputs from a JSON Schema file.

## 1. Prerequisites

- **Node.js** 20+ (`node -v`)
- **npm** 10+ (`npm -v`)

## 2. Clone, Install, and Build

```bash
git clone https://github.com/Omnikon-Org/schema-cast.git
cd schema-cast
npm install
npm run build
```

This builds:
- `@schema-cast/core` (`packages/core/dist/`)
- `@schema-cast/cli` (`packages/cli/dist/`)

## 3. Run Tests & Type Checks

```bash
# Run all core and CLI tests
npm test

# Typecheck core and CLI packages
npx tsc --noEmit -p packages/core/tsconfig.json
npx tsc --noEmit -p packages/cli/tsconfig.json
```

## 4. Generate Your First Outputs

Run the CLI against the included `example.schema.json`:

```bash
node packages/cli/dist/cli.js generate -i example.schema.json -o ./generated
```

You will get:
- `generated/example.types.ts` (TypeScript interfaces)
- `generated/example.zod.ts` (Zod runtime validators)
- `generated/example.model.ts` (Mongoose `Schema`)
- `generated/example.sql` (PostgreSQL `CREATE TABLE` DDL)

To generate only TypeScript and Zod:

```bash
node packages/cli/dist/cli.js generate -i example.schema.json -o ./generated --targets ts,zod
```

To generate only Mongoose and PostgreSQL:

```bash
node packages/cli/dist/cli.js generate -i example.schema.json -o ./generated --targets mongoose,postgres
```

## 5. Programmatic Usage (`@schema-cast/core`)

You can also invoke the compiler and generators directly in Node.js (both CommonJS and ESM are supported):

```ts
import {
  compileSchemaFile,
  generateTypeScript,
  generateZod,
  generateMongoose,
  generatePostgres,
} from '@schema-cast/core';

const graph = compileSchemaFile('./schemas/post.schema.json');

const tsCode = generateTypeScript(graph);
const zodCode = generateZod(graph);
const mongooseCode = generateMongoose(graph);
const sqlCode = generatePostgres(graph);
```
