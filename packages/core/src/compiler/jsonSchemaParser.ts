import * as fs from 'node:fs';
import * as path from 'node:path';
import * as yaml from 'js-yaml';
import {
  ArrayTypeNode,
  ConstTypeNode,
  DefinitionNode,
  EnumTypeNode,
  ModelNode,
  ObjectTypeNode,
  PrimitiveKind,
  PrimitiveTypeNode,
  PropertyMetadata,
  PropertyNode,
  ScalarValue,
  SchemaGraph,
  TypeNode,
} from '../ir';
import { FieldDefinition, SchemaDefinition } from '../types';
import { SchemaValidationError, UnsupportedKeywordError } from './errors';
import { extractPropertyMetadata, extractRootMetadata } from './metadata';
import {
  LoadedDocument,
  RefResolutionContext,
  resolveRefNode,
} from './refResolver';

export type RawJsonSchema = Record<string, unknown>;

export interface CompileOptions {
  /** Base directory for resolving relative local $ref files (set automatically by compileSchemaFile). */
  baseDir?: string;
  /** Fallback model name when schema lacks `title` and `x-schema-cast.model`. */
  fallbackName?: string;
}

const UNSUPPORTED_KEYWORDS = [
  'allOf',
  'oneOf',
  'anyOf',
  'not',
  'if',
  'then',
  'else',
  'patternProperties',
  'dependentSchemas',
  'dependentRequired',
  'prefixItems',
  'contains',
  'unevaluatedProperties',
  'unevaluatedItems',
  'propertyNames',
  'multipleOf',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'dependencies',
] as const;

const PRIMITIVE_TYPES = new Set<PrimitiveKind>([
  'string',
  'number',
  'integer',
  'boolean',
  'null',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isScalar(value: unknown): value is ScalarValue {
  return (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  );
}

function checkUnsupportedKeywords(node: RawJsonSchema, pointer: string): void {
  for (const kw of UNSUPPORTED_KEYWORDS) {
    if (kw in node) {
      throw new UnsupportedKeywordError(kw, `${pointer}/${kw}`);
    }
  }
}

export function compileJsonSchema(
  schema: RawJsonSchema,
  options: CompileOptions = {}
): SchemaGraph {
  if (!isPlainObject(schema)) {
    throw new SchemaValidationError('Schema must be a JSON object', [], '#');
  }

  checkUnsupportedKeywords(schema, '#');

  const docId = options.baseDir
    ? path.join(options.baseDir, `${options.fallbackName || 'root'}.schema.json`)
    : '#root';

  const rootDoc: LoadedDocument = {
    schema,
    baseDir: options.baseDir,
    docId,
  };

  const definitions: Record<string, DefinitionNode> = {};
  const ctx: RefResolutionContext = {
    rootDoc,
    definitions,
    activeStack: new Set<string>(),
    docCache: new Map<string, LoadedDocument>(),
    parseNode: (node, ptr, doc, c) => parseSchemaNode(node, ptr, doc, c),
  };
  if (options.baseDir) {
    ctx.docCache.set(docId, rootDoc);
  }

  const rootType = parseSchemaNode(schema, '#', rootDoc, ctx);

  if (rootType.kind !== 'object') {
    throw new SchemaValidationError(
      'Root schema must be an object schema with "type": "object" or "properties"',
      [{ path: '#', message: 'Root schema must define an object model' }],
      '#'
    );
  }

  const rootMetadata = extractRootMetadata(schema['x-schema-cast'], '#');

  const modelName =
    rootMetadata?.model ||
    (typeof schema.title === 'string' && schema.title.trim()) ||
    options.fallbackName ||
    'UnnamedModel';

  const root: ModelNode = {
    name: modelName,
    ...(typeof schema.title === 'string' ? { title: schema.title } : {}),
    ...(typeof schema.description === 'string' ? { description: schema.description } : {}),
    ...(typeof schema.$id === 'string' ? { schemaId: schema.$id } : {}),
    properties: rootType.properties,
    required: rootType.required,
    additionalProperties: rootType.additionalProperties,
    ...(rootMetadata ? { metadata: rootMetadata } : {}),
  };

  return {
    version: '2020-12',
    root,
    definitions,
  };
}

export function parseSchemaNode(
  node: RawJsonSchema,
  pointer: string,
  doc?: LoadedDocument,
  ctx?: RefResolutionContext
): TypeNode {
  if (!isPlainObject(node)) {
    throw new SchemaValidationError('Schema node must be an object', [], pointer);
  }

  checkUnsupportedKeywords(node, pointer);

  if (typeof node.$ref === 'string') {
    const activeDoc: LoadedDocument = doc ?? { schema: node, docId: '#root' };
    const activeCtx: RefResolutionContext = ctx ?? {
      rootDoc: activeDoc,
      definitions: {},
      activeStack: new Set<string>(),
      docCache: new Map<string, LoadedDocument>(),
      parseNode: (n, ptr, d, c) => parseSchemaNode(n, ptr, d, c),
    };
    return resolveRefNode(node, node.$ref, pointer, activeDoc, activeCtx);
  }

  const baseMeta: { title?: string; description?: string; default?: unknown } = {};
  if (typeof node.title === 'string') baseMeta.title = node.title;
  if (typeof node.description === 'string') baseMeta.description = node.description;
  if ('default' in node) baseMeta.default = node.default;

  if ('const' in node) {
    if (!isScalar(node.const)) {
      throw new SchemaValidationError(
        'Keyword "const" only supports scalar values (string, number, boolean, null)',
        [],
        `${pointer}/const`
      );
    }
    const constNode: ConstTypeNode = {
      kind: 'const',
      value: node.const,
      ...baseMeta,
    };
    return constNode;
  }

  if ('enum' in node) {
    if (!Array.isArray(node.enum) || node.enum.length === 0) {
      throw new SchemaValidationError(
        'Keyword "enum" must be a non-empty array',
        [],
        `${pointer}/enum`
      );
    }
    for (let i = 0; i < node.enum.length; i++) {
      if (!isScalar(node.enum[i])) {
        throw new SchemaValidationError(
          'Keyword "enum" only supports scalar values',
          [],
          `${pointer}/enum/${i}`
        );
      }
    }
    const enumNode: EnumTypeNode = {
      kind: 'enum',
      values: node.enum as ScalarValue[],
      ...baseMeta,
    };
    if (typeof node.type === 'string' && PRIMITIVE_TYPES.has(node.type as PrimitiveKind)) {
      enumNode.primitive = node.type as PrimitiveKind;
    }
    return enumNode;
  }

  if (Array.isArray(node.type)) {
    throw new UnsupportedKeywordError('type (array union)', `${pointer}/type`);
  }

  const explicitType = typeof node.type === 'string' ? node.type : undefined;
  const inferredType =
    explicitType ??
    (isPlainObject(node.properties)
      ? 'object'
      : 'items' in node
        ? 'array'
        : undefined);

  if (!inferredType) {
    throw new SchemaValidationError(
      'Schema node must specify a valid "type", "enum", "const", or "$ref"',
      [],
      pointer
    );
  }

  if (inferredType === 'object') {
    return parseObjectNode(node, pointer, baseMeta, doc, ctx);
  }

  if (inferredType === 'array') {
    return parseArrayNode(node, pointer, baseMeta, doc, ctx);
  }

  if (PRIMITIVE_TYPES.has(inferredType as PrimitiveKind)) {
    return parsePrimitiveNode(node, inferredType as PrimitiveKind, pointer, baseMeta);
  }

  throw new SchemaValidationError(
    `Unknown JSON Schema type "${inferredType}"`,
    [],
    `${pointer}/type`
  );
}

function parseObjectNode(
  node: RawJsonSchema,
  pointer: string,
  baseMeta: { title?: string; description?: string; default?: unknown },
  doc?: LoadedDocument,
  ctx?: RefResolutionContext
): ObjectTypeNode {
  const requiredSet = new Set<string>();
  const requiredList: string[] = [];

  if ('required' in node) {
    if (!Array.isArray(node.required) || !node.required.every((r) => typeof r === 'string')) {
      throw new SchemaValidationError(
        'Keyword "required" must be an array of strings',
        [],
        `${pointer}/required`
      );
    }
    for (const req of node.required) {
      if (!requiredSet.has(req)) {
        requiredSet.add(req);
        requiredList.push(req);
      }
    }
  }

  const properties: Record<string, PropertyNode> = {};
  if ('properties' in node) {
    if (!isPlainObject(node.properties)) {
      throw new SchemaValidationError(
        'Keyword "properties" must be an object',
        [],
        `${pointer}/properties`
      );
    }
    for (const [propName, propSchema] of Object.entries(node.properties)) {
      const propPointer = `${pointer}/properties/${escapeJsonPointer(propName)}`;
      if (!isPlainObject(propSchema)) {
        throw new SchemaValidationError(
          `Property "${propName}" schema must be an object`,
          [],
          propPointer
        );
      }
      const propType = parseSchemaNode(propSchema, propPointer, doc, ctx);
      const propMetadata = extractPropertyMetadata(propSchema['x-schema-cast'], propPointer);
      const propNode: PropertyNode = {
        name: propName,
        required: requiredSet.has(propName),
        type: propType,
        ...(typeof propSchema.description === 'string'
          ? { description: propSchema.description }
          : {}),
        ...('default' in propSchema ? { default: propSchema.default } : {}),
        ...(propMetadata ? { metadata: propMetadata } : {}),
      };
      properties[propName] = propNode;
    }
  }

  let additionalProperties: boolean | TypeNode = true;
  if ('additionalProperties' in node) {
    if (typeof node.additionalProperties === 'boolean') {
      additionalProperties = node.additionalProperties;
    } else if (isPlainObject(node.additionalProperties)) {
      additionalProperties = parseSchemaNode(
        node.additionalProperties,
        `${pointer}/additionalProperties`,
        doc,
        ctx
      );
    } else {
      throw new SchemaValidationError(
        'Keyword "additionalProperties" must be a boolean or schema object',
        [],
        `${pointer}/additionalProperties`
      );
    }
  }

  return {
    kind: 'object',
    properties,
    required: requiredList,
    additionalProperties,
    ...baseMeta,
  };
}

function parseArrayNode(
  node: RawJsonSchema,
  pointer: string,
  baseMeta: { title?: string; description?: string; default?: unknown },
  doc?: LoadedDocument,
  ctx?: RefResolutionContext
): ArrayTypeNode {
  if (!('items' in node) || !isPlainObject(node.items)) {
    throw new SchemaValidationError(
      'Array schema must define an "items" schema object',
      [],
      `${pointer}/items`
    );
  }

  const items = parseSchemaNode(node.items, `${pointer}/items`, doc, ctx);
  const arrNode: ArrayTypeNode = {
    kind: 'array',
    items,
    ...baseMeta,
  };

  if (typeof node.minItems === 'number') arrNode.minItems = node.minItems;
  if (typeof node.maxItems === 'number') arrNode.maxItems = node.maxItems;

  return arrNode;
}

function parsePrimitiveNode(
  node: RawJsonSchema,
  primitive: PrimitiveKind,
  _pointer: string,
  baseMeta: { title?: string; description?: string; default?: unknown }
): PrimitiveTypeNode {
  const primNode: PrimitiveTypeNode = {
    kind: 'primitive',
    primitive,
    ...baseMeta,
  };

  if (primitive === 'string') {
    if (typeof node.minLength === 'number') primNode.minLength = node.minLength;
    if (typeof node.maxLength === 'number') primNode.maxLength = node.maxLength;
    if (typeof node.pattern === 'string') primNode.pattern = node.pattern;
    if (typeof node.format === 'string') primNode.format = node.format;
  } else if (primitive === 'number' || primitive === 'integer') {
    if (typeof node.minimum === 'number') primNode.minimum = node.minimum;
    if (typeof node.maximum === 'number') primNode.maximum = node.maximum;
  }

  return primNode;
}

export function escapeJsonPointer(segment: string): string {
  return segment.replace(/~/g, '~0').replace(/\//g, '~1');
}

export function compileSchemaString(
  content: string,
  format: 'json' | 'yaml',
  options: CompileOptions = {}
): SchemaGraph {
  const parsed = format === 'json' ? JSON.parse(content) : yaml.load(content);

  if (isPlainObject(parsed) && typeof parsed.name === 'string' && Array.isArray(parsed.fields)) {
    return legacySchemaToGraph(parsed as unknown as SchemaDefinition);
  }

  return compileJsonSchema(parsed as RawJsonSchema, options);
}

export function compileSchemaFile(filePath: string): SchemaGraph {
  const resolved = path.resolve(filePath);
  const ext = path.extname(resolved).toLowerCase();
  const format = ext === '.yaml' || ext === '.yml' ? 'yaml' : 'json';
  const content = fs.readFileSync(resolved, 'utf-8');
  const fallbackName = path
    .basename(resolved)
    .replace(/\.schema\.(json|yaml|yml)$/i, '')
    .replace(/\.(json|yaml|yml)$/i, '');

  return compileSchemaString(content, format, {
    baseDir: path.dirname(resolved),
    fallbackName,
  });
}

/**
 * Converts a legacy `{ name, fields }` SchemaDefinition into a normalized SchemaGraph.
 */
export function legacySchemaToGraph(legacy: SchemaDefinition): SchemaGraph {
  const properties: Record<string, PropertyNode> = {};
  const required: string[] = [];

  for (const field of legacy.fields) {
    const metadata: PropertyMetadata = {};
    if (field.primary) metadata.primaryKey = true;
    if (field.unique) metadata.unique = true;

    if (field.required) {
      required.push(field.name);
    }

    properties[field.name] = {
      name: field.name,
      required: Boolean(field.required),
      type: legacyFieldToTypeNode(field),
      ...('default' in field && field.default !== undefined ? { default: field.default } : {}),
      ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
    };
  }

  return {
    version: '2020-12',
    root: {
      name: legacy.name,
      title: legacy.name,
      properties,
      required,
      additionalProperties: true,
    },
    definitions: {},
  };
}

function legacyFieldToTypeNode(field: Omit<FieldDefinition, 'name'>): TypeNode {
  switch (field.type) {
    case 'string':
      return { kind: 'primitive', primitive: 'string' };
    case 'uuid':
      return { kind: 'primitive', primitive: 'string', format: 'uuid' };
    case 'email':
      return { kind: 'primitive', primitive: 'string', format: 'email' };
    case 'url':
      return { kind: 'primitive', primitive: 'string', format: 'uri' };
    case 'date':
      return { kind: 'primitive', primitive: 'string', format: 'date-time' };
    case 'number':
      return { kind: 'primitive', primitive: 'number' };
    case 'boolean':
      return { kind: 'primitive', primitive: 'boolean' };
    case 'enum':
      return {
        kind: 'enum',
        primitive: 'string',
        values: (field as Extract<FieldDefinition, { type: 'enum' }>).values,
      };
    case 'object': {
      const objField = field as Extract<FieldDefinition, { type: 'object' }>;
      const properties: Record<string, PropertyNode> = {};
      const required: string[] = [];
      for (const child of objField.fields) {
        if (child.required) required.push(child.name);
        properties[child.name] = {
          name: child.name,
          required: Boolean(child.required),
          type: legacyFieldToTypeNode(child),
        };
      }
      return {
        kind: 'object',
        properties,
        required,
        additionalProperties: true,
      };
    }
    case 'array': {
      const arrField = field as Extract<FieldDefinition, { type: 'array' }>;
      return {
        kind: 'array',
        items: legacyFieldToTypeNode(arrField.items),
      };
    }
  }
}
