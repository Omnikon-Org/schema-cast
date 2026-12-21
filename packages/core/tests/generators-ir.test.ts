import { describe, it, expect } from 'vitest';
import * as ts from 'typescript';
import * as vm from 'node:vm';
import { z } from 'zod';
import {
  compileJsonSchema,
  generateTypeScript,
  generateZod,
  SchemaDefinition,
} from '../src';

function assertTypeScriptCompiles(code: string): void {
  const compilerHost = ts.createCompilerHost({
    strict: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
    noEmit: true,
    skipLibCheck: true,
  });

  const fileName = 'generated.ts';
  const origGetSourceFile = compilerHost.getSourceFile.bind(compilerHost);
  compilerHost.getSourceFile = (name, languageVersion) => {
    if (name === fileName) {
      return ts.createSourceFile(name, code, languageVersion);
    }
    return origGetSourceFile(name, languageVersion);
  };
  const origFileExists = compilerHost.fileExists.bind(compilerHost);
  compilerHost.fileExists = (name) => name === fileName || origFileExists(name);

  const program = ts.createProgram(
    [fileName],
    {
      strict: true,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      moduleResolution: ts.ModuleResolutionKind.Node10,
      noEmit: true,
      skipLibCheck: true,
    },
    compilerHost
  );

  const diagnostics = ts.getPreEmitDiagnostics(program);
  const errors = diagnostics.filter(
    (d) => d.file?.fileName === fileName && d.category === ts.DiagnosticCategory.Error
  );
  if (errors.length > 0) {
    const formatted = errors.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')).join('\n');
    throw new Error(`Generated TypeScript failed to compile:\n${formatted}\n\nCode:\n${code}`);
  }
}

function evaluateGeneratedZod(code: string): Record<string, z.ZodTypeAny> {
  const js = ts.transpileModule(code, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;

  const exportsObj: Record<string, any> = {};
  const sandbox = {
    exports: exportsObj,
    module: { exports: exportsObj },
    require: (id: string) => {
      if (id === 'zod') return { z };
      throw new Error(`Unexpected require: ${id}`);
    },
  };
  vm.runInNewContext(js, sandbox);
  return sandbox.module.exports;
}

describe('TypeScript & Zod Generators (Graph IR)', () => {
  it('generates compilable TypeScript and executable Zod for all primitives, constraints, formats, enums, const, and defaults', () => {
    const graph = compileJsonSchema({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      title: 'AccountProfile',
      description: 'User account profile',
      type: 'object',
      additionalProperties: false,
      'x-schema-cast': {
        tableName: 'account_profiles',
        timestamps: true,
      },
      properties: {
        id: { type: 'string', format: 'uuid', 'x-schema-cast': { primaryKey: true } },
        email: { type: 'string', format: 'email' },
        website: { type: 'string', format: 'uri' },
        handle: { type: 'string', minLength: 3, maxLength: 16, pattern: '^[a-z0-9_]+$' },
        age: { type: 'integer', minimum: 13, maximum: 120 },
        rating: { type: 'number', minimum: 0, maximum: 5, default: 5 },
        active: { type: 'boolean', default: true },
        empty: { type: 'null' },
        role: { type: 'string', enum: ['admin', 'member'], default: 'member' },
        priority: { enum: [1, 2, 3] },
        kind: { const: 'profile' },
        tags: { type: 'array', minItems: 1, maxItems: 3, items: { type: 'string' } },
        nested: {
          type: 'object',
          properties: {
            bio: { type: 'string' },
          },
          required: ['bio'],
        },
      },
      required: ['id', 'email', 'age', 'kind', 'tags'],
    });

    const tsCode = generateTypeScript(graph);
    assertTypeScriptCompiles(tsCode);
    expect(tsCode).toContain('export interface AccountProfile {');
    expect(tsCode).toContain('@x-schema-cast tableName=account_profiles, timestamps');
    expect(tsCode).toContain('kind: "profile";');
    expect(tsCode).toContain('priority?: 1 | 2 | 3;');
    expect(tsCode).toContain('empty?: null;');

    const zodCode = generateZod(graph);
    assertTypeScriptCompiles(zodCode);
    const mod = evaluateGeneratedZod(zodCode);
    const schema = mod.AccountProfileSchema;

    const valid = schema.parse({
      id: '550e8400-e29b-41d4-a716-446655440000',
      email: 'dev@omnikon.dev',
      website: 'https://omnikon.dev',
      handle: 'dev_01',
      age: 25,
      kind: 'profile',
      tags: ['ts'],
    });
    expect(valid.rating).toBe(5);
    expect(valid.active).toBe(true);
    expect(valid.role).toBe('member');

    expect(() =>
      schema.parse({
        id: 'not-a-uuid',
        email: 'bad-email',
        age: 12.5,
        kind: 'other',
        tags: [],
        extraField: true,
      })
    ).toThrow();
  });

  it('handles $ref and circular references in both TypeScript and Zod', () => {
    const graph = compileJsonSchema({
      title: 'TreeWrapper',
      type: 'object',
      $defs: {
        TreeNode: {
          type: 'object',
          properties: {
            label: { type: 'string' },
            next: { $ref: '#/$defs/TreeNode' },
          },
          required: ['label'],
        },
      },
      properties: {
        root: { $ref: '#/$defs/TreeNode' },
      },
      required: ['root'],
    });

    const tsCode = generateTypeScript(graph);
    assertTypeScriptCompiles(tsCode);
    expect(tsCode).toContain('export interface TreeNode {');
    expect(tsCode).toContain('next?: TreeNode;');

    const zodCode = generateZod(graph);
    assertTypeScriptCompiles(zodCode);
    const mod = evaluateGeneratedZod(zodCode);

    const parsed = mod.TreeWrapperSchema.parse({
      root: {
        label: 'A',
        next: {
          label: 'B',
        },
      },
    });
    expect(parsed.root.next.label).toBe('B');

    expect(() =>
      mod.TreeWrapperSchema.parse({
        root: {
          label: 'A',
          next: { label: 123 },
        },
      })
    ).toThrow();
  });

  it('sanitizes reserved TypeScript keywords and special property names safely', () => {
    const graph = compileJsonSchema({
      title: 'Record',
      type: 'object',
      properties: {
        'first-name': { type: 'string' },
        '123code': { type: 'integer' },
        default: { type: 'string', enum: ["a'b", 'c"d'] },
        interface: { type: 'boolean' },
      },
      required: ['first-name'],
    });

    const tsCode = generateTypeScript(graph);
    assertTypeScriptCompiles(tsCode);
    expect(tsCode).toContain('export interface RecordModel {');
    expect(tsCode).toContain('"first-name": string;');
    expect(tsCode).toContain('"123code"?: number;');
    expect(tsCode).toContain('default?: "a\'b" | "c\\"d";');

    const zodCode = generateZod(graph);
    assertTypeScriptCompiles(zodCode);
    const mod = evaluateGeneratedZod(zodCode);
    const parsed = mod.RecordModelSchema.parse({
      'first-name': 'Rishi',
      default: "a'b",
    });
    expect(parsed['first-name']).toBe('Rishi');
  });

  it('preserves legacy SchemaDefinition compatibility', () => {
    const legacy: SchemaDefinition = {
      name: 'LegacyNote',
      fields: [
        { name: 'id', type: 'uuid', required: true, primary: true },
        { name: 'tags', type: 'array', items: { type: 'string' } },
      ],
    };

    const tsCode = generateTypeScript(legacy);
    assertTypeScriptCompiles(tsCode);
    expect(tsCode).toContain('export interface LegacyNote {');
    expect(tsCode).toContain('tags?: string[];');

    const zodCode = generateZod(legacy);
    assertTypeScriptCompiles(zodCode);
    const mod = evaluateGeneratedZod(zodCode);
    const parsed = mod.LegacyNoteSchema.parse({
      id: '550e8400-e29b-41d4-a716-446655440000',
      tags: ['alpha'],
    });
    expect(parsed.tags).toEqual(['alpha']);
  });
});
