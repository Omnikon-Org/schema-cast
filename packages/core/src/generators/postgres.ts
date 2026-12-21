import pluralize from 'pluralize';
import { legacySchemaToGraph } from '../compiler/jsonSchemaParser';
import {
  ArrayTypeNode,
  PrimitiveTypeNode,
  PropertyNode,
  ScalarValue,
  SchemaGraph,
  TypeNode,
} from '../ir';
import { SchemaDefinition } from '../types';

const PG_RESERVED_WORDS = new Set([
  'all', 'analyse', 'analyze', 'and', 'any', 'array', 'as', 'asc', 'asymmetric',
  'authorization', 'binary', 'both', 'case', 'cast', 'check', 'collate',
  'collation', 'column', 'concurrently', 'constraint', 'create', 'cross',
  'current_catalog', 'current_date', 'current_role', 'current_schema',
  'current_time', 'current_timestamp', 'current_user', 'default', 'deferrable',
  'desc', 'distinct', 'do', 'else', 'end', 'except', 'false', 'fetch', 'for',
  'foreign', 'freeze', 'from', 'full', 'grant', 'group', 'having', 'ilike',
  'in', 'initially', 'inner', 'intersect', 'into', 'is', 'isnull', 'join',
  'lateral', 'leading', 'left', 'like', 'limit', 'localtime', 'localtimestamp',
  'natural', 'not', 'notnull', 'null', 'offset', 'on', 'only', 'or', 'order',
  'outer', 'overlaps', 'placing', 'primary', 'references', 'returning', 'right',
  'select', 'session_user', 'similar', 'some', 'symmetric', 'table', 'tablesample',
  'then', 'to', 'trailing', 'true', 'union', 'unique', 'user', 'using',
  'variadic', 'verbose', 'when', 'where', 'window', 'with',
]);

const SAFE_DB_TYPE_RE =
  /^(VARCHAR|CHAR|CHARACTER VARYING|TEXT|UUID|INTEGER|INT|INT4|INT8|BIGINT|SMALLINT|SERIAL|BIGSERIAL|BOOLEAN|BOOL|TIMESTAMP|TIMESTAMPTZ|TIMESTAMP WITH TIME ZONE|TIMESTAMP WITHOUT TIME ZONE|DATE|TIME|JSON|JSONB|REAL|FLOAT4|FLOAT8|DOUBLE PRECISION|NUMERIC|DECIMAL|BYTEA|INET|CIDR)(\(\s*\d+(\s*,\s*\d+)?\s*\))?(\[\])?$/i;

function isSchemaGraph(input: SchemaGraph | SchemaDefinition): input is SchemaGraph {
  return 'version' in input && 'root' in input;
}

export function toSnakeCase(str: string): string {
  return str
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .replace(/[\s-]+/g, '_')
    .toLowerCase();
}

export function quoteIdentifier(ident: string): string {
  if (/^[a-z_][a-z0-9_]*$/.test(ident) && !PG_RESERVED_WORDS.has(ident)) {
    return ident;
  }
  return `"${ident.replace(/"/g, '""')}"`;
}

export function escapeSqlString(value: string): string {
  if (value.includes('\0')) {
    throw new Error('SQL string literal cannot contain NUL bytes');
  }
  return `'${value.replace(/'/g, "''")}'`;
}

export function validateDbType(dbType: string): string {
  const trimmed = dbType.trim();
  if (!SAFE_DB_TYPE_RE.test(trimmed)) {
    throw new Error(`Unsupported or unsafe PostgreSQL dbType: "${dbType}"`);
  }
  return trimmed.toUpperCase();
}

function formatSqlScalar(value: ScalarValue): string {
  if (typeof value === 'string') return escapeSqlString(value);
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (value === null) return 'NULL';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error(`Invalid non-finite numeric literal: ${value}`);
    }
    return String(value);
  }
  throw new Error(`Unsupported SQL scalar value: ${String(value)}`);
}

function formatSqlDefault(value: unknown, sqlType: string): string {
  if (typeof value === 'string') return escapeSqlString(value);
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error(`Invalid non-finite numeric default: ${value}`);
    }
    return String(value);
  }
  if (value === null) return 'NULL';
  if (sqlType === 'JSONB' || sqlType === 'JSON') {
    return `${escapeSqlString(JSON.stringify(value))}::jsonb`;
  }
  return escapeSqlString(JSON.stringify(value));
}

export function generatePostgres(input: SchemaGraph | SchemaDefinition): string {
  const graph = isSchemaGraph(input) ? input : legacySchemaToGraph(input);
  const rawTableName = pluralize(toSnakeCase(graph.root.name));
  const tableIdent = quoteIdentifier(rawTableName);

  const lines: string[] = [];
  lines.push(`CREATE TABLE ${tableIdent} (`);

  const fieldLines: string[] = [];
  for (const prop of Object.values(graph.root.properties)) {
    fieldLines.push(renderColumn(prop, '  ', graph));
  }

  lines.push(fieldLines.join(',\n'));
  lines.push(');');
  lines.push('');

  return lines.join('\n');
}

function renderColumn(prop: PropertyNode, indent: string, graph: SchemaGraph): string {
  const rawColName = toSnakeCase(prop.name);
  const colIdent = quoteIdentifier(rawColName);
  const resolvedType = resolveEmbeddedRef(prop.type, graph);
  const sqlType = getPostgresColumnType(prop, resolvedType, graph);

  const constraints: string[] = [];
  if (prop.metadata?.primaryKey) {
    constraints.push('PRIMARY KEY');
    if (
      resolvedType.kind === 'primitive' &&
      resolvedType.primitive === 'string' &&
      resolvedType.format === 'uuid'
    ) {
      constraints.push('DEFAULT gen_random_uuid()');
    }
  }
  if (prop.required && !prop.metadata?.primaryKey) {
    constraints.push('NOT NULL');
  }
  if (prop.metadata?.unique && !prop.metadata?.primaryKey) {
    constraints.push('UNIQUE');
  }

  if (resolvedType.kind === 'enum') {
    const vals = resolvedType.values.map(formatSqlScalar).join(', ');
    constraints.push(`CHECK (${colIdent} IN (${vals}))`);
  } else if (resolvedType.kind === 'const') {
    constraints.push(`CHECK (${colIdent} = ${formatSqlScalar(resolvedType.value)})`);
  }

  const defaultVal = prop.default !== undefined ? prop.default : resolvedType.default;
  if (defaultVal !== undefined && !prop.metadata?.primaryKey) {
    constraints.push(`DEFAULT ${formatSqlDefault(defaultVal, sqlType)}`);
  }

  const constraintStr = constraints.length > 0 ? ` ${constraints.join(' ')}` : '';
  return `${indent}${colIdent} ${sqlType}${constraintStr}`;
}

function resolveEmbeddedRef(node: TypeNode, graph: SchemaGraph): TypeNode {
  if (node.kind === 'ref' && !node.circular) {
    const def = graph.definitions[node.target];
    if (def) return def.type;
  }
  return node;
}

function getPostgresColumnType(prop: PropertyNode, node: TypeNode, graph: SchemaGraph): string {
  if (prop.metadata?.dbType) {
    return validateDbType(prop.metadata.dbType);
  }
  return typeNodeToSqlType(node, graph);
}

function typeNodeToSqlType(node: TypeNode, graph: SchemaGraph): string {
  switch (node.kind) {
    case 'primitive':
      return primitiveToSqlType(node);
    case 'enum':
      if (node.values.every((v) => typeof v === 'number' && Number.isInteger(v))) {
        return 'INTEGER';
      }
      if (node.values.every((v) => typeof v === 'number')) {
        return 'DOUBLE PRECISION';
      }
      if (node.values.every((v) => typeof v === 'boolean')) {
        return 'BOOLEAN';
      }
      return 'VARCHAR';
    case 'const':
      if (typeof node.value === 'number') {
        return Number.isInteger(node.value) ? 'INTEGER' : 'DOUBLE PRECISION';
      }
      if (typeof node.value === 'boolean') return 'BOOLEAN';
      return 'VARCHAR';
    case 'object':
      return 'JSONB';
    case 'array':
      return arrayToSqlType(node, graph);
    case 'ref':
      return 'JSONB';
  }
}

function primitiveToSqlType(node: PrimitiveTypeNode): string {
  switch (node.primitive) {
    case 'string':
      if (node.format === 'uuid') return 'UUID';
      if (node.format === 'date-time') return 'TIMESTAMP';
      if (node.format === 'date') return 'DATE';
      if (node.maxLength !== undefined && Number.isInteger(node.maxLength) && node.maxLength > 0) {
        return `VARCHAR(${node.maxLength})`;
      }
      return 'VARCHAR';
    case 'integer':
      return 'INTEGER';
    case 'number':
      return 'DOUBLE PRECISION';
    case 'boolean':
      return 'BOOLEAN';
    case 'null':
      return 'TEXT';
  }
}

function arrayToSqlType(node: ArrayTypeNode, graph: SchemaGraph): string {
  const item = resolveEmbeddedRef(node.items, graph);
  if (item.kind === 'object' || item.kind === 'array' || item.kind === 'ref') {
    return 'JSONB';
  }
  const base = typeNodeToSqlType(item, graph);
  return `${base}[]`;
}
