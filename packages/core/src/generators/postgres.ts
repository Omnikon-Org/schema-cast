import pluralize from 'pluralize';
import { legacySchemaToGraph } from '../compiler/jsonSchemaParser';
import {
  ArrayTypeNode,
  DefinitionNode,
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

interface ResolvedTargetPk {
  modelName: string;
  tableName: string;
  colName: string;
  sqlType: string;
}

function resolveDefinitionPk(
  def: DefinitionNode,
  propName: string,
  graph: SchemaGraph
): ResolvedTargetPk {
  const modelName = def.metadata?.model || def.name;
  const tableName = def.metadata?.tableName || pluralize(toSnakeCase(modelName));
  if (def.type.kind !== 'object') {
    throw new Error(
      `Cannot generate FOREIGN KEY for "${propName}": referenced target "${modelName}" is not an object model`
    );
  }
  const pkProp = Object.values(def.type.properties).find((p) => p.metadata?.primaryKey);
  if (!pkProp) {
    throw new Error(
      `Cannot generate FOREIGN KEY for "${propName}": referenced model "${modelName}" has no primaryKey`
    );
  }
  const resolvedPkType = resolveEmbeddedRef(pkProp.type, graph);
  const sqlType = getPostgresColumnType(pkProp, resolvedPkType, graph);
  return {
    modelName,
    tableName,
    colName: toSnakeCase(pkProp.name),
    sqlType,
  };
}

function resolveRootPk(graph: SchemaGraph, rawTableName: string): ResolvedTargetPk {
  const pkProp = Object.values(graph.root.properties).find((p) => p.metadata?.primaryKey);
  if (!pkProp) {
    throw new Error(
      `Cannot generate join table for "${graph.root.name}": root model has no primaryKey`
    );
  }
  const resolvedPkType = resolveEmbeddedRef(pkProp.type, graph);
  const sqlType = getPostgresColumnType(pkProp, resolvedPkType, graph);
  return {
    modelName: graph.root.name,
    tableName: rawTableName,
    colName: toSnakeCase(pkProp.name),
    sqlType,
  };
}

export interface PostgresGeneratorOptions {
  /** Explicitly opt in to emitting DEFAULT gen_random_uuid() on UUID primary keys. Defaults to false. */
  generateUuidDefaults?: boolean;
}

export function generatePostgres(
  input: SchemaGraph | SchemaDefinition,
  options: PostgresGeneratorOptions = {}
): string {
  const graph = isSchemaGraph(input) ? input : legacySchemaToGraph(input);
  const rawTableName = graph.root.metadata?.tableName || pluralize(toSnakeCase(graph.root.name));
  const tableIdent = quoteIdentifier(rawTableName);

  const fieldLines: string[] = [];
  const postTableStatements: string[] = [];
  const preTableComments: string[] = [];
  const emittedCols = new Set<string>();

  for (const prop of Object.values(graph.root.properties)) {
    const rel = prop.metadata?.relationship;

    if (rel === 'many-to-many') {
      if (prop.type.kind !== 'array' || prop.type.items.kind !== 'ref') {
        throw new Error(
          `Relationship "many-to-many" on "${prop.name}" requires an array of $ref items`
        );
      }
      const def = graph.definitions[prop.type.items.target];
      if (!def) {
        throw new Error(
          `Cannot resolve target definition "${prop.type.items.target}" for many-to-many "${prop.name}"`
        );
      }
      const rootPk = resolveRootPk(graph, rawTableName);
      const targetPk = resolveDefinitionPk(def, prop.name, graph);
      const joinTable = `${rawTableName}_${targetPk.tableName}`;
      const rootFkCol = `${toSnakeCase(rootPk.modelName)}_${rootPk.colName}`;
      const targetFkCol =
        `${toSnakeCase(targetPk.modelName)}_${targetPk.colName}` === rootFkCol
          ? `target_${targetPk.colName}`
          : `${toSnakeCase(targetPk.modelName)}_${targetPk.colName}`;

      postTableStatements.push(
        [
          `CREATE TABLE ${quoteIdentifier(joinTable)} (`,
          `  ${quoteIdentifier(rootFkCol)} ${rootPk.sqlType} NOT NULL REFERENCES ${quoteIdentifier(rootPk.tableName)}(${quoteIdentifier(rootPk.colName)}) ON DELETE CASCADE,`,
          `  ${quoteIdentifier(targetFkCol)} ${targetPk.sqlType} NOT NULL REFERENCES ${quoteIdentifier(targetPk.tableName)}(${quoteIdentifier(targetPk.colName)}) ON DELETE CASCADE,`,
          `  PRIMARY KEY (${quoteIdentifier(rootFkCol)}, ${quoteIdentifier(targetFkCol)})`,
          ');',
        ].join('\n')
      );
      continue;
    }

    if (rel === 'one-to-many') {
      if (prop.type.kind === 'array' && prop.type.items.kind === 'ref') {
        const def = graph.definitions[prop.type.items.target];
        const targetTable =
          def?.metadata?.tableName ||
          (def ? pluralize(toSnakeCase(def.metadata?.model || def.name)) : prop.type.items.target);
        preTableComments.push(
          `-- one-to-many relationship "${prop.name}" is represented by foreign key on target table "${targetTable}"`
        );
      } else {
        preTableComments.push(
          `-- one-to-many relationship "${prop.name}" is represented by foreign key on child table`
        );
      }
      continue;
    }

    const colName = toSnakeCase(prop.name);
    emittedCols.add(colName);
    fieldLines.push(renderColumn(prop, '  ', graph, options));
  }

  if (graph.root.metadata?.timestamps) {
    if (!emittedCols.has('created_at')) {
      emittedCols.add('created_at');
      fieldLines.push('  created_at TIMESTAMPTZ DEFAULT NOW()');
    }
    if (!emittedCols.has('updated_at')) {
      emittedCols.add('updated_at');
      fieldLines.push('  updated_at TIMESTAMPTZ DEFAULT NOW()');
    }
  }

  if (graph.root.metadata?.softDelete && !emittedCols.has('deleted_at')) {
    emittedCols.add('deleted_at');
    fieldLines.push('  deleted_at TIMESTAMPTZ');
  }

  const lines: string[] = [];
  if (preTableComments.length > 0) {
    lines.push(...preTableComments);
  }
  lines.push(`CREATE TABLE ${tableIdent} (`);
  lines.push(fieldLines.join(',\n'));
  lines.push(');');

  if (graph.root.metadata?.indexes && graph.root.metadata.indexes.length > 0) {
    const seenIndexes = new Set<string>();
    for (const idx of graph.root.metadata.indexes) {
      const cols = idx.fields.map((f) => toSnakeCase(f));
      const sig = `${idx.unique ? 'U' : 'N'}:${cols.join(',')}`;
      if (seenIndexes.has(sig)) continue;
      seenIndexes.add(sig);

      const idxName = idx.name || `idx_${rawTableName}_${cols.join('_')}`;
      const uniqueKw = idx.unique ? 'UNIQUE ' : '';
      const quotedCols = cols.map(quoteIdentifier).join(', ');
      postTableStatements.push(
        `CREATE ${uniqueKw}INDEX ${quoteIdentifier(idxName)} ON ${tableIdent} (${quotedCols});`
      );
    }
  }

  if (postTableStatements.length > 0) {
    lines.push('');
    lines.push(...postTableStatements);
  }

  lines.push('');
  return lines.join('\n');
}

function renderColumn(
  prop: PropertyNode,
  indent: string,
  graph: SchemaGraph,
  options: PostgresGeneratorOptions
): string {
  const rawColName = toSnakeCase(prop.name);
  const colIdent = quoteIdentifier(rawColName);
  const rel = prop.metadata?.relationship;

  if (rel === 'many-to-one' || rel === 'one-to-one') {
    if (prop.type.kind !== 'ref') {
      throw new Error(
        `Relationship "${rel}" on "${prop.name}" requires a $ref target`
      );
    }
    const def = graph.definitions[prop.type.target];
    if (!def) {
      throw new Error(
        `Cannot resolve target definition "${prop.type.target}" for relationship "${prop.name}"`
      );
    }
    const target = resolveDefinitionPk(def, prop.name, graph);
    const sqlType = prop.metadata?.dbType
      ? validateDbType(prop.metadata.dbType)
      : target.sqlType;

    const constraints: string[] = [];
    if (prop.metadata?.primaryKey) constraints.push('PRIMARY KEY');
    if (prop.required && !prop.metadata?.primaryKey) constraints.push('NOT NULL');
    if ((rel === 'one-to-one' || prop.metadata?.unique) && !prop.metadata?.primaryKey) {
      constraints.push('UNIQUE');
    }
    let refClause = `REFERENCES ${quoteIdentifier(target.tableName)}(${quoteIdentifier(target.colName)})`;
    if (prop.metadata?.cascadeDelete) {
      refClause += ' ON DELETE CASCADE';
    }
    constraints.push(refClause);
    return `${indent}${colIdent} ${sqlType} ${constraints.join(' ')}`;
  }

  const resolvedType = resolveEmbeddedRef(prop.type, graph);
  const sqlType = getPostgresColumnType(prop, resolvedType, graph);

  const constraints: string[] = [];
  if (prop.metadata?.primaryKey) {
    constraints.push('PRIMARY KEY');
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
  if (defaultVal !== undefined) {
    constraints.push(`DEFAULT ${formatSqlDefault(defaultVal, sqlType)}`);
  } else if (
    options.generateUuidDefaults &&
    prop.metadata?.primaryKey &&
    resolvedType.kind === 'primitive' &&
    resolvedType.primitive === 'string' &&
    resolvedType.format === 'uuid'
  ) {
    constraints.push('DEFAULT gen_random_uuid()');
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
      if (node.format === 'date-time') return 'TIMESTAMPTZ';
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
