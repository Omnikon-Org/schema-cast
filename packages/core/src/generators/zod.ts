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
import { sanitizeTypeName } from './typescript';

function isSchemaGraph(input: SchemaGraph | SchemaDefinition): input is SchemaGraph {
  return 'version' in input && 'root' in input;
}

function formatPropertyKey(key: string): string {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(key) ? key : JSON.stringify(key);
}

interface DefNames {
  typeName: string;
  schemaName: string;
}

function buildDefinitionNames(graph: SchemaGraph, rootBaseName: string): Map<string, DefNames> {
  const used = new Set<string>([rootBaseName]);
  const map = new Map<string, DefNames>();

  for (const [key, def] of Object.entries(graph.definitions)) {
    const base = sanitizeTypeName(def.name || key);
    let candidate = base;
    let counter = 2;
    while (used.has(candidate)) {
      candidate = `${base}${counter++}`;
    }
    used.add(candidate);
    map.set(key, {
      typeName: candidate,
      schemaName: `${candidate}Schema`,
    });
  }

  return map;
}

function collectRefs(node: TypeNode, out: Set<string>): void {
  switch (node.kind) {
    case 'ref':
      out.add(node.target);
      return;
    case 'array':
      collectRefs(node.items, out);
      return;
    case 'object':
      for (const prop of Object.values(node.properties)) {
        collectRefs(prop.type, out);
      }
      if (typeof node.additionalProperties === 'object') {
        collectRefs(node.additionalProperties, out);
      }
      return;
    default:
      return;
  }
}

function orderDefinitions(definitions: Record<string, DefinitionNode>): DefinitionNode[] {
  const entries = Object.values(definitions);
  const visited = new Set<string>();
  const ordered: DefinitionNode[] = [];

  function visit(def: DefinitionNode) {
    if (visited.has(def.key)) return;
    visited.add(def.key);
    const deps = new Set<string>();
    collectRefs(def.type, deps);
    for (const depKey of deps) {
      const dep = definitions[depKey];
      if (dep && !dep.circular) {
        visit(dep);
      }
    }
    ordered.push(def);
  }

  for (const def of entries) {
    visit(def);
  }

  return ordered;
}

export function generateZod(input: SchemaGraph | SchemaDefinition): string {
  const graph = isSchemaGraph(input) ? input : legacySchemaToGraph(input);
  const rootBaseName = sanitizeTypeName(graph.root.name);
  const rootSchemaName = `${rootBaseName}Schema`;
  const defNames = buildDefinitionNames(graph, rootBaseName);

  const lines: string[] = ["import { z } from 'zod';", ''];
  const orderedDefs = orderDefinitions(graph.definitions);

  for (const def of orderedDefs) {
    const names = defNames.get(def.key)!;
    if (def.circular) {
      lines.push(renderCircularTypeAlias(def.type, names.typeName, defNames));
      const expr = renderTypeNode(def.type, '', defNames);
      lines.push(`export const ${names.schemaName}: z.ZodType<${names.typeName}> = ${expr};`);
    } else {
      const expr = renderTypeNode(def.type, '', defNames);
      lines.push(`export const ${names.schemaName} = ${expr};`);
    }
    lines.push('');
  }

  const rootObj: ObjectTypeNode = {
    kind: 'object',
    properties: graph.root.properties,
    required: graph.root.required,
    additionalProperties: graph.root.additionalProperties,
  };
  const rootExpr = renderObjectNode(rootObj, '', defNames);
  lines.push(`export const ${rootSchemaName} = ${rootExpr};`);
  lines.push('');

  return lines.join('\n');
}

function renderProperty(
  prop: PropertyNode,
  indent: string,
  defNames: Map<string, DefNames>
): string {
  let chain = renderTypeNode(prop.type, indent, defNames);

  const defaultVal =
    prop.default !== undefined
      ? prop.default
      : prop.type.default !== undefined
        ? prop.type.default
        : undefined;

  if (defaultVal !== undefined) {
    chain += `.default(${JSON.stringify(defaultVal)})`;
  } else if (!prop.required) {
    chain += '.optional()';
  }

  return `${indent}${formatPropertyKey(prop.name)}: ${chain},`;
}

function renderTypeNode(
  node: TypeNode,
  indent: string,
  defNames: Map<string, DefNames>
): string {
  switch (node.kind) {
    case 'primitive':
      return renderPrimitiveNode(node);
    case 'const':
      return `z.literal(${JSON.stringify(node.value)})`;
    case 'enum': {
      const allStrings = node.values.every((v) => typeof v === 'string');
      if (allStrings) {
        const vals = node.values.map((v) => JSON.stringify(v)).join(', ');
        return `z.enum([${vals}])`;
      }
      if (node.values.length === 1) {
        return `z.literal(${JSON.stringify(node.values[0])})`;
      }
      const literals = node.values.map((v) => `z.literal(${JSON.stringify(v)})`).join(', ');
      return `z.union([${literals}])`;
    }
    case 'array': {
      const itemExpr = renderTypeNode(node.items, indent, defNames);
      let chain = `z.array(${itemExpr})`;
      if (node.minItems !== undefined) chain += `.min(${node.minItems})`;
      if (node.maxItems !== undefined) chain += `.max(${node.maxItems})`;
      return chain;
    }
    case 'object':
      return renderObjectNode(node, indent, defNames);
    case 'ref': {
      const names = defNames.get(node.target);
      const targetSchema = names ? names.schemaName : `${sanitizeTypeName(node.target)}Schema`;
      return node.circular ? `z.lazy(() => ${targetSchema})` : targetSchema;
    }
  }
}

function renderPrimitiveNode(node: Extract<TypeNode, { kind: 'primitive' }>): string {
  switch (node.primitive) {
    case 'string': {
      let chain = 'z.string()';
      if (node.format) {
        switch (node.format) {
          case 'email':
            chain += '.email()';
            break;
          case 'uuid':
            chain += '.uuid()';
            break;
          case 'uri':
          case 'url':
            chain += '.url()';
            break;
          case 'date-time':
            chain += '.datetime()';
            break;
          case 'date':
            chain += '.date()';
            break;
          case 'ipv4':
            chain += ".ip({ version: 'v4' })";
            break;
          case 'ipv6':
            chain += ".ip({ version: 'v6' })";
            break;
          case 'ip':
            chain += '.ip()';
            break;
        }
      }
      if (node.minLength !== undefined) chain += `.min(${node.minLength})`;
      if (node.maxLength !== undefined) chain += `.max(${node.maxLength})`;
      if (node.pattern !== undefined) {
        chain += `.regex(new RegExp(${JSON.stringify(node.pattern)}))`;
      }
      return chain;
    }
    case 'number': {
      let chain = 'z.number()';
      if (node.minimum !== undefined) chain += `.min(${node.minimum})`;
      if (node.maximum !== undefined) chain += `.max(${node.maximum})`;
      return chain;
    }
    case 'integer': {
      let chain = 'z.number().int()';
      if (node.minimum !== undefined) chain += `.min(${node.minimum})`;
      if (node.maximum !== undefined) chain += `.max(${node.maximum})`;
      return chain;
    }
    case 'boolean':
      return 'z.boolean()';
    case 'null':
      return 'z.null()';
  }
}

function renderObjectNode(
  node: ObjectTypeNode,
  indent: string,
  defNames: Map<string, DefNames>
): string {
  const nextIndent = `${indent}  `;
  const lines: string[] = ['z.object({'];
  for (const prop of Object.values(node.properties)) {
    lines.push(renderProperty(prop, nextIndent, defNames));
  }
  lines.push(`${indent}})`);

  let result = lines.join('\n');
  if (node.additionalProperties === false) {
    result += '.strict()';
  } else if (typeof node.additionalProperties === 'object') {
    const catchallExpr = renderTypeNode(node.additionalProperties, indent, defNames);
    result += `.catchall(${catchallExpr})`;
  }
  return result;
}

function renderCircularTypeAlias(
  node: TypeNode,
  typeName: string,
  defNames: Map<string, DefNames>
): string {
  if (node.kind === 'object') {
    const lines: string[] = [`type ${typeName} = {`];
    for (const prop of Object.values(node.properties)) {
      const opt = prop.required || prop.default !== undefined ? '' : '?';
      lines.push(`  ${formatPropertyKey(prop.name)}${opt}: ${renderTsType(prop.type, defNames)};`);
    }
    lines.push('};');
    return lines.join('\n');
  }
  return `type ${typeName} = ${renderTsType(node, defNames)};`;
}

function renderTsType(node: TypeNode, defNames: Map<string, DefNames>): string {
  switch (node.kind) {
    case 'primitive':
      if (node.primitive === 'integer' || node.primitive === 'number') return 'number';
      if (node.primitive === 'boolean') return 'boolean';
      if (node.primitive === 'null') return 'null';
      return 'string';
    case 'const':
      return JSON.stringify(node.value);
    case 'enum':
      return node.values.map((v) => JSON.stringify(v)).join(' | ');
    case 'ref':
      return defNames.get(node.target)?.typeName ?? sanitizeTypeName(node.target);
    case 'array':
      return `Array<${renderTsType(node.items, defNames)}>`;
    case 'object': {
      const entries = Object.values(node.properties)
        .map((p) => {
          const opt = p.required || p.default !== undefined ? '' : '?';
          return `${formatPropertyKey(p.name)}${opt}: ${renderTsType(p.type, defNames)}`;
        })
        .join('; ');
      return `{ ${entries} }`;
    }
  }
}
