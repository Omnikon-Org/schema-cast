import { legacySchemaToGraph } from '../compiler/jsonSchemaParser';
import {
  ArrayTypeNode,
  ObjectTypeNode,
  PrimitiveTypeNode,
  PropertyNode,
  ScalarValue,
  SchemaGraph,
  TypeNode,
} from '../ir';
import { SchemaDefinition } from '../types';
import { sanitizeTypeName } from './typescript';

function isSchemaGraph(input: SchemaGraph | SchemaDefinition): input is SchemaGraph {
  return 'version' in input && 'root' in input;
}

export function toSingleQuotedJsString(value: string): string {
  const escaped = value
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  return `'${escaped}'`;
}

function formatJsScalar(value: ScalarValue): string {
  if (typeof value === 'string') return toSingleQuotedJsString(value);
  return String(value);
}

function formatPropertyKey(key: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? key : toSingleQuotedJsString(key);
}

export function generateMongoose(input: SchemaGraph | SchemaDefinition): string {
  const graph = isSchemaGraph(input) ? input : legacySchemaToGraph(input);
  const rootName = sanitizeTypeName(graph.root.name);
  const schemaVar = `${rootName}Schema`;

  const lines: string[] = ["import { Schema } from 'mongoose';", ''];
  if (graph.root.description) {
    lines.push(`/** ${graph.root.description} */`);
  }
  lines.push(`export const ${schemaVar} = new Schema({`);

  for (const prop of Object.values(graph.root.properties)) {
    // Skip 'id' if it is marked as primaryKey, as MongoDB uses '_id' by default.
    if (prop.metadata?.primaryKey && prop.name === 'id') {
      continue;
    }
    lines.push(renderProperty(prop, '  ', graph));
  }

  lines.push('});');
  lines.push('');
  return lines.join('\n');
}

function renderProperty(prop: PropertyNode, indent: string, graph: SchemaGraph): string {
  const key = formatPropertyKey(prop.name);
  const comments: string[] = [];
  if (prop.description) comments.push(prop.description);
  if (prop.metadata?.primaryKey) comments.push('primaryKey');
  const commentPrefix = comments.length > 0 ? `${indent}// ${comments.join(' | ')}\n` : '';

  const typeNode = resolveEmbeddedRef(prop.type, graph);

  if (typeNode.kind === 'object') {
    const entries = Object.values(typeNode.properties);
    if (entries.length === 0) {
      return `${commentPrefix}${indent}${key}: { type: Schema.Types.Mixed },`;
    }
    const nextIndent = `${indent}  `;
    const inner = entries.map((child) => renderProperty(child, nextIndent, graph)).join('\n');
    return `${commentPrefix}${indent}${key}: {\n${inner}\n${indent}},`;
  }

  if (typeNode.kind === 'array') {
    return `${commentPrefix}${renderArrayProperty(prop, typeNode, key, indent, graph)}`;
  }

  const opts = buildScalarOptions(prop, typeNode, graph);
  return `${commentPrefix}${indent}${key}: { ${opts.join(', ')} },`;
}

function resolveEmbeddedRef(node: TypeNode, graph: SchemaGraph): TypeNode {
  if (node.kind === 'ref' && !node.circular) {
    const def = graph.definitions[node.target];
    if (def) return def.type;
  }
  return node;
}

function renderArrayProperty(
  prop: PropertyNode,
  arrNode: ArrayTypeNode,
  key: string,
  indent: string,
  graph: SchemaGraph
): string {
  const itemNode = resolveEmbeddedRef(arrNode.items, graph);

  if (itemNode.kind === 'object' && Object.keys(itemNode.properties).length > 0) {
    const nextIndent = `${indent}    `;
    const inner = Object.values(itemNode.properties)
      .map((child) => renderProperty(child, nextIndent, graph))
      .join('\n');
    const extras: string[] = [];
    if (prop.required) extras.push(`${indent}  required: true,`);
    if (prop.metadata?.unique) extras.push(`${indent}  unique: true,`);
    const extraBlock = extras.length > 0 ? `\n${extras.join('\n')}` : '';
    return `${indent}${key}: {\n${indent}  type: [{\n${inner}\n${indent}  }],${extraBlock}\n${indent}},`;
  }

  const itemTypeStr = getMongooseArrayItemType(itemNode, graph);
  const opts: string[] = [`type: [${itemTypeStr}]`];
  if (prop.required) opts.push('required: true');
  if (prop.metadata?.unique) opts.push('unique: true');

  const defaultVal = prop.default !== undefined ? prop.default : arrNode.default;
  if (defaultVal !== undefined) {
    opts.push(`default: ${formatDefaultValue(defaultVal)}`);
  }

  return `${indent}${key}: { ${opts.join(', ')} },`;
}

function getMongooseArrayItemType(node: TypeNode, graph: SchemaGraph): string {
  const resolved = resolveEmbeddedRef(node, graph);
  switch (resolved.kind) {
    case 'primitive':
      return getPrimitiveMongooseType(resolved);
    case 'enum':
      return getEnumMongooseType(resolved.values);
    case 'const':
      return typeof resolved.value === 'string'
        ? 'String'
        : typeof resolved.value === 'number'
          ? 'Number'
          : typeof resolved.value === 'boolean'
            ? 'Boolean'
            : 'Schema.Types.Mixed';
    case 'array':
      return `[${getMongooseArrayItemType(resolved.items, graph)}]`;
    default:
      return 'Schema.Types.Mixed';
  }
}

function buildScalarOptions(
  prop: PropertyNode,
  node: TypeNode,
  _graph: SchemaGraph
): string[] {
  const opts: string[] = [];

  if (node.kind === 'primitive') {
    opts.push(`type: ${getPrimitiveMongooseType(node)}`);
  } else if (node.kind === 'enum') {
    opts.push(`type: ${getEnumMongooseType(node.values)}`);
  } else if (node.kind === 'const') {
    const t =
      typeof node.value === 'string'
        ? 'String'
        : typeof node.value === 'number'
          ? 'Number'
          : typeof node.value === 'boolean'
            ? 'Boolean'
            : 'Schema.Types.Mixed';
    opts.push(`type: ${t}`);
  } else {
    opts.push('type: Schema.Types.Mixed');
  }

  if (prop.required) opts.push('required: true');
  if (prop.metadata?.unique || prop.metadata?.primaryKey) opts.push('unique: true');

  const defaultVal = prop.default !== undefined ? prop.default : node.default;
  if (defaultVal !== undefined) {
    opts.push(`default: ${formatDefaultValue(defaultVal)}`);
  }

  if (node.kind === 'enum') {
    opts.push(`enum: [${node.values.map(formatJsScalar).join(', ')}]`);
  } else if (node.kind === 'const') {
    opts.push(`enum: [${formatJsScalar(node.value)}]`);
  } else if (node.kind === 'primitive') {
    if (node.primitive === 'string') {
      if (node.minLength !== undefined) opts.push(`minlength: ${node.minLength}`);
      if (node.maxLength !== undefined) opts.push(`maxlength: ${node.maxLength}`);
      if (node.pattern !== undefined) {
        opts.push(`match: new RegExp(${JSON.stringify(node.pattern)})`);
      }
    } else if (node.primitive === 'number' || node.primitive === 'integer') {
      if (node.minimum !== undefined) opts.push(`min: ${node.minimum}`);
      if (node.maximum !== undefined) opts.push(`max: ${node.maximum}`);
    }
  }

  return opts;
}

function getPrimitiveMongooseType(node: PrimitiveTypeNode): string {
  switch (node.primitive) {
    case 'string':
      if (node.format === 'date-time' || node.format === 'date') {
        return 'Date';
      }
      return 'String';
    case 'number':
    case 'integer':
      return 'Number';
    case 'boolean':
      return 'Boolean';
    case 'null':
      return 'Schema.Types.Mixed';
  }
}

function getEnumMongooseType(values: ScalarValue[]): string {
  if (values.every((v) => typeof v === 'string')) return 'String';
  if (values.every((v) => typeof v === 'number')) return 'Number';
  if (values.every((v) => typeof v === 'boolean')) return 'Boolean';
  return 'Schema.Types.Mixed';
}

function formatDefaultValue(val: unknown): string {
  if (typeof val === 'string') return toSingleQuotedJsString(val);
  if (typeof val === 'number' || typeof val === 'boolean' || val === null) {
    return String(val);
  }
  return JSON.stringify(val);
}
