# Schema Cast GitHub Action

Official composite GitHub Action for [Schema Cast](https://github.com/Omnikon-Org/schema-cast). Automatically generates **TypeScript**, **Zod**, **Mongoose**, and **PostgreSQL DDL** from JSON Schema Draft 2020-12 files inside GitHub Actions workflows.

## What It Does

1. Sets up Node.js (`actions/setup-node`, default `20`).
2. Installs the published `schema-cast` CLI (`2.0.1` by default) into an isolated `$RUNNER_TEMP/schema-cast-cli` prefix without modifying your repository's `package.json`.
3. Validates `schema-path`, `output-path`, and `targets`.
4. Runs `schema-cast generate` (with `--all` automatically when `schema-path` is a directory).
5. Exposes `generated-files` and `schema-cast-version` outputs for downstream steps (e.g., `actions/upload-artifact` or type-checking).

## Inputs

| Input | Required | Default | Description |
|---|---|---|---|
| `schema-path` | **Yes** | — | Path to a `.schema.json`/`.schema.yaml` file or a directory of schema files. |
| `output-path` | No | `generated` | Directory where generated files will be written. |
| `targets` | No | `all` | `all`, or comma-separated list of `ts`, `zod`, `mongoose`, `postgres` (aliases `typescript`, `postgresql`, `pg`, `sql` also supported). |
| `node-version` | No | `20` | Node.js version to set up (must be `>=20`). |
| `schema-cast-version` | No | `2.0.1` | Version of the `schema-cast` npm package to install. |

## Outputs

| Output | Description |
|---|---|
| `generated-files` | Output directory containing generated files. |
| `schema-cast-version` | Installed `schema-cast` CLI version. |

## Usage Examples

### Generate All Four Targets

See [`examples/github-actions/schema-cast.yml`](../../../examples/github-actions/schema-cast.yml):

```yaml
permissions:
  contents: read

jobs:
  generate:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683 # v4.2.2

      - name: Run Schema Cast
        id: schemacast
        uses: Omnikon-Org/schema-cast/.github/actions/schema-cast@main
        with:
          schema-path: ./schemas
          output-path: ./generated
          targets: all

      - uses: actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02 # v4.6.2
        with:
          name: schema-cast-generated
          path: ${{ steps.schemacast.outputs.generated-files }}
```

### Generate TypeScript and Zod Only

See [`examples/github-actions/schema-cast-ts-zod.yml`](../../../examples/github-actions/schema-cast-ts-zod.yml):

```yaml
      - name: Run Schema Cast (TypeScript & Zod)
        uses: Omnikon-Org/schema-cast/.github/actions/schema-cast@main
        with:
          schema-path: ./example.schema.json
          output-path: ./generated
          targets: ts,zod
```

## Error Behavior & Troubleshooting

The Action fails with a non-zero exit code and `::error::` annotation when:
- `schema-path` is missing or does not exist.
- `output-path` exists as a regular file instead of a directory.
- `targets` contains an unsupported target name.
- `npm install` of `schema-cast` fails (check `node-version >= 20` and npm registry connectivity).
- Input JSON Schema fails Draft 2020-12 validation, uses unsupported keywords (`oneOf`, `allOf`, etc.), or has an unresolvable `$ref`.

## Local Development & Testing

The Action's execution script (`run.sh`) is tested locally by `packages/cli/tests/github-action.test.ts` (9 integration tests covering single files, directories, selected targets, spaces in paths, invalid schemas, missing paths, invalid targets, `GITHUB_OUTPUT`, and missing CLI binaries):

```bash
npm run build --workspace=schema-cast
npm test --workspace=schema-cast
```
