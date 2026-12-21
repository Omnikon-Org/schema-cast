# Contributing to Schema Cast

Thank you for your interest in contributing to Schema Cast!

## Prerequisites

- **Node.js** 20 or higher (tested on Node 20, 22, and 26)
- **npm** 10+

## Getting Started

```bash
git clone https://github.com/Omnikon-Org/schema-cast.git
cd schema-cast
npm install
npm run build
```

## Running Tests & Type Checks

```bash
# Run all workspace tests (core + cli)
npm test

# Typecheck core and cli
npx tsc --noEmit -p packages/core/tsconfig.json
npx tsc --noEmit -p packages/cli/tsconfig.json
```

If you have PostgreSQL (`initdb`, `pg_ctl`, `psql`) installed locally, the PostgreSQL integration suite in `packages/core/tests/postgres-ir.test.ts` will also spin up a temporary local PostgreSQL cluster to execute generated DDL.

## Schema File Conventions

- Use **JSON Schema Draft 2020-12** (`*.schema.json` or `*.schema.yaml`).
- Place Schema Cast persistence metadata inside `x-schema-cast`.
- Follow the structure shown in `example.schema.json` and `schemas/`.

## Code Style

- Use strict TypeScript (`"strict": true`).
- Do not introduce unnecessary runtime dependencies.
- Add tests for every bug fix or generator behavior change.

## Pull Request Process

1. Open an issue first for large features or architectural changes.
2. Keep commits focused and descriptive.
3. Ensure `npm run build` and `npm test` pass before opening your PR.
