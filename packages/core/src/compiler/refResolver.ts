import * as fs from 'node:fs';
import * as path from 'node:path';
import * as yaml from 'js-yaml';
import { DefinitionNode, ReferenceTypeNode, TypeNode } from '../ir';
import { RefResolutionError } from './errors';
import { extractRootMetadata } from './metadata';
import { assertValidJsonSchemaDocument } from './validator';

export type RawJsonSchema = Record<string, unknown>;

export interface LoadedDocument {
  schema: RawJsonSchema;
  baseDir?: string;
  docId: string;
}

export interface RefResolutionContext {
  rootDoc: LoadedDocument;
  definitions: Record<string, DefinitionNode>;
  activeStack: Set<string>;
  docCache: Map<string, LoadedDocument>;
  parseNode: (
    node: RawJsonSchema,
    pointer: string,
    doc: LoadedDocument,
    ctx: RefResolutionContext
  ) => TypeNode;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function unescapeJsonPointer(segment: string): string {
  const decoded = segment.includes('%') ? decodeURIComponent(segment) : segment;
  return decoded.replace(/~1/g, '/').replace(/~0/g, '~');
}

export function resolveJsonPointer(
  root: RawJsonSchema,
  pointer: string,
  refString: string,
  callSitePath: string
): RawJsonSchema {
  if (pointer === '' || pointer === '#') {
    return root;
  }

  const normalized = pointer.startsWith('#') ? pointer.slice(1) : pointer;
  if (!normalized.startsWith('/')) {
    throw new RefResolutionError(
      refString,
      `Invalid JSON pointer "${pointer}" (must start with "#/")`,
      callSitePath
    );
  }

  const segments = normalized.slice(1).split('/').map(unescapeJsonPointer);
  let current: unknown = root;

  for (const seg of segments) {
    if (Array.isArray(current)) {
      const idx = Number(seg);
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) {
        throw new RefResolutionError(
          refString,
          `Array index "${seg}" out of bounds in pointer "${pointer}"`,
          callSitePath
        );
      }
      current = current[idx];
    } else if (isPlainObject(current)) {
      if (!(seg in current)) {
        throw new RefResolutionError(
          refString,
          `Pointer segment "${seg}" not found in "${pointer}"`,
          callSitePath
        );
      }
      current = current[seg];
    } else {
      throw new RefResolutionError(
        refString,
        `Cannot traverse into non-object at segment "${seg}"`,
        callSitePath
      );
    }
  }

  if (!isPlainObject(current)) {
    throw new RefResolutionError(
      refString,
      `Resolved target at "${pointer}" is not a schema object`,
      callSitePath
    );
  }

  return current;
}

function deriveDefinitionName(pointer: string, targetSchema: RawJsonSchema, doc: LoadedDocument): string {
  if (typeof targetSchema.title === 'string' && targetSchema.title.trim()) {
    return targetSchema.title.trim();
  }
  const normalized = pointer.startsWith('#') ? pointer.slice(1) : pointer;
  if (normalized && normalized !== '/') {
    const parts = normalized.split('/').filter(Boolean);
    const last = parts[parts.length - 1];
    if (last) {
      return unescapeJsonPointer(last);
    }
  }
  return path
    .basename(doc.docId)
    .replace(/\.schema\.(json|yaml|yml)$/i, '')
    .replace(/\.(json|yaml|yml)$/i, '');
}

function loadExternalFile(
  filePart: string,
  currentDoc: LoadedDocument,
  refString: string,
  callSitePath: string,
  ctx: RefResolutionContext
): LoadedDocument {
  if (!currentDoc.baseDir) {
    throw new RefResolutionError(
      refString,
      'Relative file $ref requires compiling from a file path (baseDir is not set)',
      callSitePath
    );
  }

  const resolvedPath = path.resolve(currentDoc.baseDir, filePart);
  const cached = ctx.docCache.get(resolvedPath);
  if (cached) {
    return cached;
  }

  if (!fs.existsSync(resolvedPath) || !fs.statSync(resolvedPath).isFile()) {
    throw new RefResolutionError(
      refString,
      `Referenced file not found: ${resolvedPath}`,
      callSitePath
    );
  }

  const ext = path.extname(resolvedPath).toLowerCase();
  const content = fs.readFileSync(resolvedPath, 'utf-8');
  let parsed: unknown;
  try {
    parsed = ext === '.yaml' || ext === '.yml' ? yaml.load(content) : JSON.parse(content);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new RefResolutionError(refString, `Failed to parse ${resolvedPath}: ${msg}`, callSitePath);
  }

  if (!isPlainObject(parsed)) {
    throw new RefResolutionError(
      refString,
      `Referenced file ${resolvedPath} must contain a JSON/YAML object`,
      callSitePath
    );
  }

  assertValidJsonSchemaDocument(parsed, callSitePath);

  const loaded: LoadedDocument = {
    schema: parsed,
    baseDir: path.dirname(resolvedPath),
    docId: resolvedPath,
  };
  ctx.docCache.set(resolvedPath, loaded);
  return loaded;
}

export function resolveRefNode(
  node: RawJsonSchema,
  refString: string,
  callSitePath: string,
  currentDoc: LoadedDocument,
  ctx: RefResolutionContext
): ReferenceTypeNode {
  if (typeof refString !== 'string' || refString.trim() === '') {
    throw new RefResolutionError(String(refString), '$ref must be a non-empty string', callSitePath);
  }

  if (/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(refString)) {
    throw new RefResolutionError(
      refString,
      'Remote/URI $ref targets are not supported yet; only local references (#/$defs/..., #/definitions/..., or relative files) are supported',
      callSitePath
    );
  }

  const hashIdx = refString.indexOf('#');
  const filePart = hashIdx === -1 ? refString : refString.slice(0, hashIdx);
  const pointerPart = hashIdx === -1 ? '#' : refString.slice(hashIdx) || '#';

  const targetDoc =
    filePart === ''
      ? currentDoc
      : loadExternalFile(filePart, currentDoc, refString, callSitePath, ctx);

  const canonicalKey =
    targetDoc.docId === ctx.rootDoc.docId
      ? pointerPart
      : `${targetDoc.docId}${pointerPart === '#' ? '' : pointerPart}`;

  const baseMeta: { title?: string; description?: string; default?: unknown } = {};
  if (typeof node.title === 'string') baseMeta.title = node.title;
  if (typeof node.description === 'string') baseMeta.description = node.description;
  if ('default' in node) baseMeta.default = node.default;

  if (ctx.activeStack.has(canonicalKey)) {
    if (ctx.definitions[canonicalKey]) {
      ctx.definitions[canonicalKey].circular = true;
    }
    return {
      kind: 'ref',
      target: canonicalKey,
      refPath: refString,
      circular: true,
      ...baseMeta,
    };
  }

  if (!ctx.definitions[canonicalKey]) {
    const targetSchema = resolveJsonPointer(targetDoc.schema, pointerPart, refString, callSitePath);
    const defName = deriveDefinitionName(pointerPart, targetSchema, targetDoc);

    const defMetadata = extractRootMetadata(targetSchema['x-schema-cast'], pointerPart);

    // Pre-register definition placeholder before recursing so cycles can mark it circular.
    const defNode: DefinitionNode = {
      key: canonicalKey,
      name: defName,
      pointer: pointerPart,
      type: { kind: 'primitive', primitive: 'null' },
      circular: false,
      ...(defMetadata ? { metadata: defMetadata } : {}),
    };
    ctx.definitions[canonicalKey] = defNode;

    ctx.activeStack.add(canonicalKey);
    try {
      defNode.type = ctx.parseNode(targetSchema, pointerPart, targetDoc, ctx);
    } finally {
      ctx.activeStack.delete(canonicalKey);
    }
  }

  return {
    kind: 'ref',
    target: canonicalKey,
    refPath: refString,
    circular: ctx.definitions[canonicalKey].circular,
    ...baseMeta,
  };
}
