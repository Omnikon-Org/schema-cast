# CLI Reference

The Schema Cast CLI (`schema-cast`, implemented in `packages/cli/src/cli.ts`) runs locally and offline for code generation and file watching.

## Global Options

```text
Usage: schema-cast [options] [command]

Options:
  -V, --version       output the version number
  -h, --help          display help for command
```

---

## `schema-cast generate`

Compile one or more `.schema.json` / `.schema.yaml` / `.schema.yml` files into generated code.

```text
Usage: schema-cast generate [options]

Options:
  -i, --input <path>       Input schema file or directory
  -o, --out <path>         Output directory (defaults to input directory)
  -a, --all                Process all schema files in the input directory
  -t, --targets <targets>  Comma-separated targets (ts, zod, mongoose, postgres)
  -h, --help               display help for command
```

### Target Aliases

| Flag Value | Normalized Target | Output Filename |
|---|---|---|
| `ts`, `typescript` | `ts` | `<baseName>.types.ts` |
| `zod` | `zod` | `<baseName>.zod.ts` |
| `mongoose` | `mongoose` | `<baseName>.model.ts` |
| `postgres`, `postgresql`, `pg`, `sql` | `postgres` | `<baseName>.sql` |

If `-t` / `--targets` is omitted, all four targets (`ts,zod,mongoose,postgres`) are generated.

### Examples

```bash
# Single file, all targets, output to ./generated
schema-cast generate -i schemas/user.schema.json -o ./generated

# Single file, TypeScript and Zod only
schema-cast generate -i schemas/user.schema.json -o ./generated -t ts,zod

# Recursive directory scan for *.schema.json / *.schema.yaml / *.schema.yml
schema-cast generate -i ./schemas -o ./generated --all
```

### Exit Codes

- `0`: Generation succeeded.
- `1`: Missing `--input`, non-existent path, invalid `--targets` value, invalid JSON Schema document, unresolvable `$ref`, invalid `x-schema-cast` metadata, or generator error.

---

## `schema-cast watch`

Watch a directory for `.schema.json`, `.schema.yaml`, and `.schema.yml` changes and regenerate automatically on add/change (including initial scan).

```text
Usage: schema-cast watch [options]

Options:
  -i, --input <path>       Input directory to watch
  -o, --out <path>         Output directory (defaults to input directory)
  -t, --targets <targets>  Comma-separated targets (ts, zod, mongoose, postgres)
  -h, --help               display help for command
```

```bash
schema-cast watch -i ./schemas -o ./generated --targets ts,zod,postgres
```

---

## Cloud Commands (`login`, `sync`)

The CLI also defines `schema-cast login` and `schema-cast sync -i <path>` for the experimental Omnikon Cloud dashboard. Local `generate` and `watch` commands do **not** call or require these commands and make zero network requests.
