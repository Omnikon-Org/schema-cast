import { legacySchemaToGraph } from '../compiler/jsonSchemaParser';
import {
  DefinitionNode,
  ModelNode,
  ObjectTypeNode,
  PropertyNode,
  SchemaGraph,
  TypeNode,
} from '../ir';
import { SchemaDefinition } from '../types';

const TS_RESERVED_WORDS = new Set([
  'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default',
  'delete', 'do', 'else', 'enum', 'export', 'extends', 'false', 'finally', 'for',
  'function', 'if', 'import', 'in', 'instanceof', 'new', 'null', 'return', 'super',
  'switch', 'this', 'throw', 'true', 'try', 'typeof', 'var', 'void', 'while',
  'with', 'as', 'implements', 'interface', 'let', 'package', 'private', 'protected',
  'public', 'static', 'yield', 'any', 'boolean', 'constructor', 'declare', 'get',
  'module', 'require', 'number', 'set', 'string', 'symbol', 'type', 'from', 'of',
  'unknown', 'never', 'object', 'bigint', 'undefined', 'Record', 'Array',
]);

function isSchemaGraph(input: SchemaGraph | SchemaDefinition): input is SchemaGraph {
  return 'version' in input && 'root' in input;
}

export function sanitizeTypeName(raw: string): string {
  const cleaned = raw
    .replace(/[^A-Za-z0-9_$]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');

  let name = cleaned || 'UnnamedModel';
  if (/^[0-9]/.test(name)) {
    name = `_${name}`;
  }
  if (TS_RESERVED_WORDS.has(name)) {
    name = `${name}Model`;
  }
  return name;
}

function formatPropertyKey(key: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? key : JSON.stringify(key);
}

function buildDefinitionNameMap(graph: SchemaGraph, rootTypeName: string): Map<string, string> {
  const used = new Set<string>([rootTypeName]);
  const map = new Map<string, string>();

  for (const [key, def] of Object.entries(graph.definitions)) {
    const base = sanitizeTypeName(def.name || key);
    let candidate = base;
    let counter = 2;
    while (used.has(candidate)) {
      candidate = `${base}${counter++}`;
    }
    used.add(candidate);
    map.set(key, candidate);
  }

  return map;
}

function formatJSDoc(lines: string[], indent: string): string[] {
  const filtered = lines.filter(Boolean);
  if (filtered.length === 0) return [];
  if (filtered.length === 1) {
    return [`${indent}/** ${filtered[0]} */`];
  }
  return [
    `${indent}/**`,
    ...filtered.map((line) => `${indent} * ${line}`),
    `${indent} */`,
  ];
}

function collectPropertyDocLines(prop: PropertyNode): string[] {
  const docs: string[] = [];
  if (prop.description) docs.push(prop.description);
  if (prop.default !== undefined) docs.push(`@default ${JSON.stringify(prop.default)}`);
  if (prop.metadata) {
    const tags: string[] = [];
    if (prop.metadata.primaryKey) tags.push('primaryKey');
    if (prop.metadata.unique) tags.push('unique');
    if (prop.metadata.dbType) tags.push(`dbType=${prop.metadata.dbType}`);
    if (prop.metadata.relationship) tags.push(`relationship=${prop.metadata.relationship}`);
    if (prop.metadata.cascadeDelete) tags.push('cascadeDelete');
    if (prop.metadata.ownership) tags.push('ownership');
    if (tags.length > 0) docs.push(`@x-schema-cast ${tags.join(', ')}`);
  }
  return docs;
}

function collectModelDocLines(model: ModelNode): string[] {
  const docs: string[] = [];
  if (model.description) docs.push(model.description);
  if (model.metadata) {
    const tags: string[] = [];
    if (model.metadata.tableName) tags.push(`tableName=${model.metadata.tableName}`);
    if (model.metadata.timestamps) tags.push('timestamps');
    if (model.metadata.softDelete) tags.push('softDelete');
    if (tags.length > 0) docs.push(`@x-schema-cast ${tags.join(', ')}`);
  }
  return docs;
}

export function generateTypeScript(input: SchemaGraph | SchemaDefinition): string {
  const graph = isSchemaGraph(input) ? input : legacySchemaToGraph(input);
  const rootTypeName = sanitizeTypeName(graph.root.name);
  const defNames = buildDefinitionNameMap(graph, rootTypeName);

  const sections: string[] = [];

  for (const [key, def] of Object.entries(graph.definitions)) {
    const typeName = defNames.get(key)!;
    sections.push(renderDefinition(def, typeName, defNames));
  }

  sections.push(renderRootModel(graph.root, rootTypeName, defNames));

  return `${sections.join('\n\n')}\n`;
}

function renderDefinition(
  def: DefinitionNode,
  typeName: string,
  defNames: Map<string, string>
): string {
  if (def.type.kind === 'object') {
    return renderInterface(typeName, def.type, defNames, def.type.description ? [def.type.description] : []);
  }
  const typeExpr = renderTypeNode(def.type, '', defNames);
  return `export type ${typeName} = ${typeExpr};`;
}

function renderRootModel(
  model: ModelNode,
  typeName: string,
  defNames: Map<string, string>
): string {
  const objNode: ObjectTypeNode = {
    kind: 'object',
    properties: model.properties,
    required: model.required,
    additionalProperties: model.additionalProperties,
    description: model.description,
    metadata: model.metadata,
  };
  return renderInterface(typeName, objNode, defNames, collectModelDocLines(model));
}

function renderInterface(
  typeName: string,
  obj: ObjectTypeNode,
  defNames: Map<string, string>,
  docLines: string[]
): string {
  const lines: string[] = [];
  lines.push(...formatJSDoc(docLines, ''));
  lines.push(`export interface ${typeName} {`);

  for (const prop of Object.values(obj.properties)) {
    lines.push(...renderProperty(prop, '  ', defNames));
  }

  if (obj.additionalProperties !== false) {
    if (obj.additionalProperties === true && Object.keys(obj.properties).length === 0) {
      lines.push(`  [key: string]: unknown;`);
    } else if (typeof obj.additionalProperties === 'object') {
      const valType = renderTypeNode(obj.additionalProperties, '  ', defNames);
      lines.push(`  [key: string]: ${valType};`);
    }
  }

  lines.push('}');
  return lines.join('\n');
}

function renderProperty(
  prop: PropertyNode,
  indent: string,
  defNames: Map<string, string>
): string[] {
  const docLines = formatJSDoc(collectPropertyDocLines(prop), indent);
  const optionalMark = prop.required ? '' : '?';
  const key = formatPropertyKey(prop.name);
  const typeStr = renderTypeNode(prop.type, indent, defNames);
  return [...docLines, `${indent}${key}${optionalMark}: ${typeStr};`];
}

function renderTypeNode(
  node: TypeNode,
  indent: string,
  defNames: Map<string, string>
): string {
  switch (node.kind) {
    case 'primitive':
      switch (node.primitive) {
        case 'string':
          return 'string';
        case 'number':
        case 'integer':
          return 'number';
        case 'boolean':
          return 'boolean';
        case 'null':
          return 'null';
      }
    case 'const':
      return JSON.stringify(node.value);
    case 'enum':
      return node.values.map((v) => JSON.stringify(v)).join(' | ');
    case 'ref':
      return defNames.get(node.target) ?? sanitizeTypeName(node.target);
    case 'array': {
      const itemType = renderTypeNode(node.items, indent, defNames);
      if (
        node.items.kind === 'object' ||
        node.items.kind === 'enum' ||
        node.items.kind === 'const'
      ) {
        return `Array<${itemType}>`;
      }
      return `${itemType}[]`;
    }
    case 'object': {
      const propEntries = Object.values(node.properties);
      if (propEntries.length === 0) {
        if (node.additionalProperties === false) return 'Record<string, never>';
        if (typeof node.additionalProperties === 'object') {
          const valType = renderTypeNode(node.additionalProperties, indent, defNames);
          return `Record<string, ${valType}>`;
        }
        return 'Record<string, unknown>';
      }
      const nextIndent = `${indent}  `;
      const lines: string[] = ['{'];
      for (const prop of propEntries) {
        lines.push(...renderProperty(prop, nextIndent, defNames));
      }
      if (typeof node.additionalProperties === 'object') {
        const valType = renderTypeNode(node.additionalProperties, nextIndent, defNames);
        lines.push(`${nextIndent}[key: string]: ${valType};`);
      }
      lines.push(`${indent}}`);
      return lines.join('\n');
    }
  }
}
