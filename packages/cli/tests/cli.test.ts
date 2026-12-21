import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync, spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const CLI_BIN = path.resolve(__dirname, '../dist/cli.js');
const REPO_ROOT = path.resolve(__dirname, '../../..');

const SAMPLE_SCHEMA = {
  name: 'Invoice',
  fields: [
    { name: 'id', type: 'uuid', required: true, primary: true },
    { name: 'amount', type: 'number', required: true },
    { name: 'paid', type: 'boolean', default: false },
  ],
};

describe('Package & CLI Integration Tests', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'schema-cast-cli-test-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('resolves @schema-cast/core in both CJS and ESM', async () => {
    const cjsOut = execFileSync(
      process.execPath,
      ['-e', "const core = require('@schema-cast/core'); console.log(Object.keys(core).sort().join(','));"],
      { encoding: 'utf-8' }
    ).trim();
    expect(cjsOut).toContain('generateTypeScript');
    expect(cjsOut).toContain('parseSchemaFile');

    const esmOut = execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        "import * as core from '@schema-cast/core'; console.log(Object.keys(core).sort().join(','));",
      ],
      { encoding: 'utf-8' }
    ).trim();
    expect(esmOut).toBe(cjsOut);
  });

  it('displays CLI help and version', () => {
    const help = execFileSync(process.execPath, [CLI_BIN, '--help'], { encoding: 'utf-8' });
    expect(help).toContain('Usage: schema-cast');
    expect(help).toContain('generate [options]');
    expect(help).toContain('watch [options]');

    const version = execFileSync(process.execPath, [CLI_BIN, '--version'], { encoding: 'utf-8' }).trim();
    expect(version).toBe('1.0.0');
  });

  it('generates all 4 outputs offline without login warnings', () => {
    const schemaPath = path.join(tmpDir, 'invoice.schema.json');
    const outDir = path.join(tmpDir, 'out');
    fs.writeFileSync(schemaPath, JSON.stringify(SAMPLE_SCHEMA));

    const stdout = execFileSync(
      process.execPath,
      [CLI_BIN, 'generate', '-i', schemaPath, '-o', outDir],
      { encoding: 'utf-8' }
    );

    expect(stdout).toContain('Generated outputs for invoice');
    expect(stdout).not.toContain('not logged in');
    expect(fs.existsSync(path.join(outDir, 'invoice.types.ts'))).toBe(true);
    expect(fs.existsSync(path.join(outDir, 'invoice.zod.ts'))).toBe(true);
    expect(fs.existsSync(path.join(outDir, 'invoice.model.ts'))).toBe(true);
    expect(fs.existsSync(path.join(outDir, 'invoice.sql'))).toBe(true);

    const tsContent = fs.readFileSync(path.join(outDir, 'invoice.types.ts'), 'utf-8');
    expect(tsContent).toContain('export interface Invoice {');
  });

  it('generates outputs from YAML schemas in directory mode (--all)', () => {
    const schemasDir = path.join(tmpDir, 'schemas');
    const outDir = path.join(tmpDir, 'out');
    fs.mkdirSync(schemasDir);
    fs.writeFileSync(
      path.join(schemasDir, 'item.schema.yaml'),
      'name: Item\nfields:\n  - name: id\n    type: uuid\n    required: true\n    primary: true\n'
    );

    const stdout = execFileSync(
      process.execPath,
      [CLI_BIN, 'generate', '-i', schemasDir, '-o', outDir, '--all'],
      { encoding: 'utf-8' }
    );

    expect(stdout).toContain('Generated outputs for item');
    expect(fs.existsSync(path.join(outDir, 'item.sql'))).toBe(true);
  });

  it('exits with code 1 and meaningful error on invalid input', () => {
    let exitCode: number | null = null;
    let stderr = '';
    try {
      execFileSync(process.execPath, [CLI_BIN, 'generate', '-i', path.join(tmpDir, 'missing.schema.json')], {
        encoding: 'utf-8',
        stdio: 'pipe',
      });
    } catch (err: any) {
      exitCode = err.status;
      stderr = err.stderr?.toString() || '';
    }
    expect(exitCode).toBe(1);
    expect(stderr).toContain('Error: Path does not exist');
  });

  it('runs watch mode offline and regenerates on initial scan', async () => {
    const watchDir = path.join(tmpDir, 'watch');
    const outDir = path.join(tmpDir, 'watch-out');
    fs.mkdirSync(watchDir);
    fs.writeFileSync(path.join(watchDir, 'invoice.schema.json'), JSON.stringify(SAMPLE_SCHEMA));

    const child = spawn(process.execPath, [CLI_BIN, 'watch', '-i', watchDir, '-o', outDir], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stdout = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });

    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        child.kill('SIGTERM');
        reject(new Error(`Watch mode timed out. stdout=${stdout}`));
      }, 8000);

      const interval = setInterval(() => {
        if (fs.existsSync(path.join(outDir, 'invoice.types.ts'))) {
          clearInterval(interval);
          clearTimeout(timeout);
          child.kill('SIGTERM');
          resolve();
        }
      }, 100);
    });

    expect(stdout).toContain('Watching for schema changes');
    expect(stdout).not.toContain('not logged in');
  });

  it('compiles standard JSON Schema Draft 2020-12 (example.schema.json) to TS and Zod offline', () => {
    const outDir = path.join(tmpDir, 'json-schema-out');
    const stdout = execFileSync(
      process.execPath,
      [CLI_BIN, 'generate', '-i', path.join(REPO_ROOT, 'example.schema.json'), '-o', outDir],
      { encoding: 'utf-8' }
    );

    expect(stdout).toContain('Generated outputs for example');
    expect(stdout).not.toContain('not logged in');
    expect(fs.existsSync(path.join(outDir, 'example.types.ts'))).toBe(true);
    expect(fs.existsSync(path.join(outDir, 'example.zod.ts'))).toBe(true);
    expect(fs.existsSync(path.join(outDir, 'example.model.ts'))).toBe(true);
    expect(fs.existsSync(path.join(outDir, 'example.sql'))).toBe(true);

    const sqlCode = fs.readFileSync(path.join(outDir, 'example.sql'), 'utf-8');
    expect(sqlCode).toContain('CREATE TABLE users (');
    expect(sqlCode).toContain('id UUID PRIMARY KEY,');
    expect(sqlCode).not.toContain('gen_random_uuid()');

    const tsCode = fs.readFileSync(path.join(outDir, 'example.types.ts'), 'utf-8');
    expect(tsCode).toContain('export interface User {');
    expect(tsCode).toContain('role?: "admin" | "user" | "guest";');

    const zodCode = fs.readFileSync(path.join(outDir, 'example.zod.ts'), 'utf-8');
    expect(zodCode).toContain('export const UserSchema = z.object({');
    expect(zodCode).toContain('.strict()');
  });

  it('supports nested objects, arrays, local $defs, and selective --targets ts,zod', () => {
    const schemaPath = path.join(tmpDir, 'order.schema.json');
    const outDir = path.join(tmpDir, 'order-out');
    fs.writeFileSync(
      schemaPath,
      JSON.stringify({
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        title: 'Order',
        type: 'object',
        $defs: {
          LineItem: {
            type: 'object',
            properties: {
              sku: { type: 'string', minLength: 2 },
              qty: { type: 'integer', minimum: 1 },
            },
            required: ['sku', 'qty'],
          },
        },
        properties: {
          id: { type: 'string', format: 'uuid' },
          items: { type: 'array', minItems: 1, items: { $ref: '#/$defs/LineItem' } },
          shipping: {
            type: 'object',
            properties: { city: { type: 'string' } },
            required: ['city'],
          },
        },
        required: ['id', 'items'],
      })
    );

    execFileSync(
      process.execPath,
      [CLI_BIN, 'generate', '-i', schemaPath, '-o', outDir, '--targets', 'ts'],
      { encoding: 'utf-8' }
    );
    expect(fs.existsSync(path.join(outDir, 'order.types.ts'))).toBe(true);
    expect(fs.existsSync(path.join(outDir, 'order.zod.ts'))).toBe(false);

    execFileSync(
      process.execPath,
      [CLI_BIN, 'generate', '-i', schemaPath, '-o', outDir, '--targets', 'zod'],
      { encoding: 'utf-8' }
    );
    expect(fs.existsSync(path.join(outDir, 'order.zod.ts'))).toBe(true);

    const zodCode = fs.readFileSync(path.join(outDir, 'order.zod.ts'), 'utf-8');
    expect(zodCode).toContain('export const LineItemSchema = z.object({');
    expect(zodCode).toContain('export const OrderSchema = z.object({');
  });

  it('resolves relative file $ref in schemas/post.schema.json', () => {
    const outDir = path.join(tmpDir, 'rel-ref-out');
    execFileSync(
      process.execPath,
      [CLI_BIN, 'generate', '-i', path.join(REPO_ROOT, 'schemas/post.schema.json'), '-o', outDir],
      { encoding: 'utf-8' }
    );

    const tsCode = fs.readFileSync(path.join(outDir, 'post.types.ts'), 'utf-8');
    expect(tsCode).toContain('export interface User {');
    expect(tsCode).toContain('export interface Post {');
    expect(tsCode).toContain('authorId: User;');
  });

  it('exits with code 1 and clear message on invalid JSON Schema or unsupported target', () => {
    const badSchemaPath = path.join(tmpDir, 'bad.schema.json');
    fs.writeFileSync(
      badSchemaPath,
      JSON.stringify({
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: {
          name: { minLength: -5 },
        },
      })
    );

    let badExit: number | null = null;
    let badStderr = '';
    try {
      execFileSync(process.execPath, [CLI_BIN, 'generate', '-i', badSchemaPath], {
        encoding: 'utf-8',
        stdio: 'pipe',
      });
    } catch (err: any) {
      badExit = err.status;
      badStderr = err.stderr?.toString() || '';
    }
    expect(badExit).toBe(1);
    expect(badStderr).toContain('Invalid JSON Schema Draft 2020-12 document');

    const pgOutDir = path.join(tmpDir, 'pg-only');
    execFileSync(
      process.execPath,
      [CLI_BIN, 'generate', '-i', path.join(REPO_ROOT, 'example.schema.json'), '-o', pgOutDir, '-t', 'postgres'],
      { encoding: 'utf-8' }
    );
    expect(fs.existsSync(path.join(pgOutDir, 'example.sql'))).toBe(true);
    expect(fs.existsSync(path.join(pgOutDir, 'example.types.ts'))).toBe(false);

    let targetExit: number | null = null;
    let targetStderr = '';
    try {
      execFileSync(
        process.execPath,
        [CLI_BIN, 'generate', '-i', path.join(REPO_ROOT, 'example.schema.json'), '-t', 'invalid_target'],
        { encoding: 'utf-8', stdio: 'pipe' }
      );
    } catch (err: any) {
      targetExit = err.status;
      targetStderr = err.stderr?.toString() || '';
    }
    expect(targetExit).toBe(1);
    expect(targetStderr).toContain('Unknown generator target "invalid_target"');
  });
});
