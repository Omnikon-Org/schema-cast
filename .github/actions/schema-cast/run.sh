#!/usr/bin/env bash
set -euo pipefail

SCHEMA_PATH="${INPUT_SCHEMA_PATH:-}"
OUTPUT_PATH="${INPUT_OUTPUT_PATH:-generated}"
TARGETS="${INPUT_TARGETS:-all}"
CLI_BIN="${SCHEMA_CAST_BIN:-}"

if [ -z "$SCHEMA_PATH" ]; then
  echo "::error::Input 'schema-path' is required." >&2
  exit 1
fi

if [ ! -e "$SCHEMA_PATH" ]; then
  echo "::error::Schema path does not exist: $SCHEMA_PATH" >&2
  exit 1
fi

if [ -e "$OUTPUT_PATH" ] && [ ! -d "$OUTPUT_PATH" ]; then
  echo "::error::Output path exists and is not a directory: $OUTPUT_PATH" >&2
  exit 1
fi

if ! mkdir -p "$OUTPUT_PATH"; then
  echo "::error::Failed to create output directory: $OUTPUT_PATH" >&2
  exit 1
fi

if [ -z "$CLI_BIN" ]; then
  echo "::error::SCHEMA_CAST_BIN is not set; CLI installation may have failed." >&2
  exit 1
fi

if [ ! -x "$CLI_BIN" ]; then
  echo "::error::Schema Cast CLI binary is not executable: $CLI_BIN" >&2
  exit 1
fi

TRIMMED_TARGETS="$(printf '%s' "$TARGETS" | tr -d '[:space:]')"
if [ -z "$TRIMMED_TARGETS" ]; then
  TRIMMED_TARGETS="all"
fi

ARGS=("generate" "-i" "$SCHEMA_PATH" "-o" "$OUTPUT_PATH")

if [ -d "$SCHEMA_PATH" ]; then
  ARGS+=("--all")
fi

if [ "$TRIMMED_TARGETS" != "all" ]; then
  IFS=',' read -r -a TARGET_LIST <<< "$TRIMMED_TARGETS"
  for t in "${TARGET_LIST[@]}"; do
    case "$t" in
      ts|typescript|zod|mongoose|postgres|postgresql|pg|sql)
        ;;
      *)
        echo "::error::Invalid target '$t'. Supported targets: all, ts, zod, mongoose, postgres." >&2
        exit 1
        ;;
    esac
  done
  ARGS+=("-t" "$TRIMMED_TARGETS")
fi

INSTALLED_VERSION="$("$CLI_BIN" --version)"

"$CLI_BIN" "${ARGS[@]}"

if [ -n "${GITHUB_OUTPUT:-}" ]; then
  {
    echo "generated-files=$OUTPUT_PATH"
    echo "schema-cast-version=$INSTALLED_VERSION"
  } >> "$GITHUB_OUTPUT"
fi
