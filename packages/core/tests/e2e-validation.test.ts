import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as ts from 'typescript';
import * as vm from 'node:vm';
import { z } from 'zod';
import mongoose, { Schema } from 'mongoose';
import {
  compileJsonSchema,
  compileSchemaFile,
  generateTypeScript,
  generateZod,
  generateMongoose,
  generatePostgres,
  SchemaValidationError,
  UnsupportedKeywordError,
  RefResolutionError,
} from '../src';

const REPO_ROOT = path.resolve(__dirname, '../../..');

function assertTypeScriptCompiles(code: string): void {
  const host = ts.createCompilerHost({
    strict: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
    noEmit: true,
    skipLibCheck: true,
  });
  const fileName = 'e2e.ts';
  const origGet = host.getSourceFile.bind(host);
  host.getSourceFile = (name, lv) =>
    name === fileName ? ts.createSourceFile(name, code, lv) : origGet(name, lv);
  const origExists = host.fileExists.bind(host);
  host.fileExists = (name) => name === fileName || origExists(name);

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
    host
  );
  const errors = ts
    .getPreEmitDiagnostics(program)
    .filter((d) => d.file?.fileName === fileName && d.category === ts.DiagnosticCategory.Error);
  if (errors.length > 0) {
    throw new Error(
      errors.map((d) => ts.flattenDiagnosticMessageText(d.messageText, '\n')).join('\n')
    );
  }
}

function evalZod(code: string): Record<string, z.ZodTypeAny> {
  const js = ts.transpileModule(code, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exportsObj: Record<string, any> = {};
  vm.runInNewContext(js, {
    exports: exportsObj,
    module: { exports: exportsObj },
    require: (id: string) => {
      if (id === 'zod') return { z };
      throw new Error(`Unexpected require: ${id}`);
    },
  });
  return exportsObj;
}

function evalMongoose(code: string): Record<string, mongoose.Schema> {
  const js = ts.transpileModule(code, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exportsObj: Record<string, any> = {};
  vm.runInNewContext(js, {
    exports: exportsObj,
    module: { exports: exportsObj },
    require: (id: string) => {
      if (id === 'mongoose') return { Schema };
      throw new Error(`Unexpected require: ${id}`);
    },
  });
  return exportsObj;
}

describe('Phase 4B: End-to-End Real-World Validation', () => {
  it('validates nested objects, arrays of objects, enums, constants, local $ref, and metadata across all 4 generators', () => {
    const graph = compileJsonSchema({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      title: 'Invoice',
      type: 'object',
      additionalProperties: false,
      'x-schema-cast': {
        tableName: 'invoices',
        timestamps: true,
        softDelete: true,
        indexes: [{ fields: ['invoiceNumber'], unique: true }],
      },
      $defs: {
        Address: {
          type: 'object',
          properties: {
            street: { type: 'string' },
            zip: { type: 'string' },
          },
          required: ['street'],
        },
      },
      properties: {
        id: { type: 'string', format: 'uuid', 'x-schema-cast': { primaryKey: true } },
        invoiceNumber: { type: 'string', minLength: 4 },
        currency: { const: 'USD' },
        status: { type: 'string', enum: ['draft', 'issued', 'paid'], default: 'draft' },
        billingAddress: { $ref: '#/$defs/Address' },
        lineItems: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            properties: {
              sku: { type: 'string' },
              qty: { type: 'integer', minimum: 1 },
            },
            required: ['sku', 'qty'],
          },
        },
      },
      required: ['id', 'invoiceNumber', 'currency', 'billingAddress', 'lineItems'],
    });

    // 1. TypeScript compiles
    const tsCode = generateTypeScript(graph);
    assertTypeScriptCompiles(tsCode);

    // 2. Zod executes against valid & invalid payloads
    const zodCode = generateZod(graph);
    assertTypeScriptCompiles(zodCode);
    const { InvoiceSchema } = evalZod(zodCode);
    const parsed = InvoiceSchema.parse({
      id: '550e8400-e29b-41d4-a716-446655440000',
      invoiceNumber: 'INV-1001',
      currency: 'USD',
      billingAddress: { street: '123 Main' },
      lineItems: [{ sku: 'A1', qty: 2 }],
    });
    expect(parsed.status).toBe('draft');
    expect(() =>
      InvoiceSchema.parse({
        id: 'bad',
        invoiceNumber: '1',
        currency: 'EUR',
        billingAddress: {},
        lineItems: [],
      })
    ).toThrow();

    // 3. Mongoose validates documents
    const mongooseCode = generateMongoose(graph);
    const { InvoiceSchema: MgInvoiceSchema } = evalMongoose(mongooseCode);
    const InvoiceModel =
      mongoose.models.E2EInvoice || mongoose.model('E2EInvoice', MgInvoiceSchema);
    const validDoc = new InvoiceModel({
      id: '550e8400-e29b-41d4-a716-446655440000',
      invoiceNumber: 'INV-1001',
      currency: 'USD',
      billingAddress: { street: '123 Main' },
      lineItems: [{ sku: 'A1', qty: 2 }],
    });
    expect(validDoc.validateSync()).toBeUndefined();

    // 4. PostgreSQL DDL is structurally complete
    const sql = generatePostgres(graph);
    expect(sql).toContain('CREATE TABLE invoices (');
    expect(sql).toContain('id UUID PRIMARY KEY,');
    expect(sql).toContain('line_items JSONB NOT NULL');
    expect(sql).toContain('CREATE UNIQUE INDEX idx_invoices_invoice_number ON invoices (invoice_number);');
  });

  it('handles circular references in TS and Zod, and rejects invalid refs, unsupported keywords, and invalid schemas', () => {
    const circGraph = compileJsonSchema({
      title: 'CategoryTree',
      type: 'object',
      $defs: {
        Cat: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            parent: { $ref: '#/$defs/Cat' },
          },
          required: ['name'],
        },
      },
      properties: { root: { $ref: '#/$defs/Cat' } },
      required: ['root'],
    });
    assertTypeScriptCompiles(generateTypeScript(circGraph));
    const zodMod = evalZod(generateZod(circGraph));
    expect(
      zodMod.CategoryTreeSchema.parse({ root: { name: 'Root', parent: { name: 'Sub' } } }).root
        .parent.name
    ).toBe('Sub');

    expect(() =>
      compileJsonSchema({
        title: 'BadRef',
        type: 'object',
        properties: { a: { $ref: '#/$defs/Nope' } },
      })
    ).toThrow(RefResolutionError);

    expect(() =>
      compileJsonSchema({
        title: 'BadKw',
        type: 'object',
        properties: { a: { anyOf: [{ type: 'string' }, { type: 'number' }] } },
      })
    ).toThrow(UnsupportedKeywordError);

    expect(() =>
      compileJsonSchema({
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'invalid-type',
      })
    ).toThrow(SchemaValidationError);
  });

  it('executes multi-file blog example DDL (users -> posts -> comments) in a real temporary PostgreSQL instance', () => {
    let hasPg = false;
    try {
      execFileSync('which', ['initdb', 'pg_ctl', 'psql'], { stdio: 'ignore' });
      hasPg = true;
    } catch {
      hasPg = false;
    }
    if (!hasPg) return;

    const blogDir = path.join(REPO_ROOT, 'examples/blog');
    const userSql = generatePostgres(compileSchemaFile(path.join(blogDir, 'user.schema.json')));
    const postSql = generatePostgres(compileSchemaFile(path.join(blogDir, 'post.schema.json')));
    const commentSql = generatePostgres(
      compileSchemaFile(path.join(blogDir, 'comment.schema.json'))
    );

    const tmpPg = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-e2e-pg-'));
    const dataDir = path.join(tmpPg, 'data');
    const sockDir = path.join(tmpPg, 'sock');
    fs.mkdirSync(sockDir);
    const port = String(54820 + Math.floor(Math.random() * 400));
    const sqlFile = path.join(tmpPg, 'blog.sql');
    fs.writeFileSync(sqlFile, `${userSql}\n${postSql}\n${commentSql}`);

    let started = false;
    try {
      execFileSync('initdb', ['-D', dataDir, '-U', 'postgres', '-A', 'trust'], { stdio: 'pipe' });
      execFileSync(
        'pg_ctl',
        ['-D', dataDir, '-l', path.join(tmpPg, 'pg.log'), '-o', `-k ${sockDir} -p ${port}`, 'start'],
        { stdio: 'pipe' }
      );
      started = true;
      const out = execFileSync(
        'psql',
        ['-h', sockDir, '-p', port, '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-f', sqlFile],
        { encoding: 'utf-8' }
      );
      expect(out.match(/CREATE TABLE/g)?.length).toBe(3);
    } finally {
      if (started) {
        try {
          execFileSync('pg_ctl', ['-D', dataDir, 'stop', '-m', 'immediate'], { stdio: 'pipe' });
        } catch {
          // ignore
        }
      }
      fs.rmSync(tmpPg, { recursive: true, force: true });
    }
  });
});
