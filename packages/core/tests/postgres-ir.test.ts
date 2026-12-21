import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  compileJsonSchema,
  compileSchemaFile,
  generatePostgres,
  SchemaDefinition,
} from '../src';

const REPO_ROOT = path.resolve(__dirname, '../../..');

describe('PostgreSQL Generator (Graph IR)', () => {
  it('generates columns for all primitives, formats, constraints, enums, constants, defaults, objects, and arrays', () => {
    const graph = compileJsonSchema({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      title: 'AccountRecord',
      type: 'object',
      'x-schema-cast': {
        tableName: 'accounts',
        timestamps: true,
        softDelete: true,
        indexes: [
          { fields: ['email'], unique: true, name: 'idx_accounts_email' },
          { fields: ['role', 'isActive'] },
          { fields: ['email'], unique: true }, // duplicate signature should be deduplicated
        ],
      },
      properties: {
        id: { type: 'string', format: 'uuid', 'x-schema-cast': { primaryKey: true } },
        email: { type: 'string', format: 'email', maxLength: 255, 'x-schema-cast': { unique: true } },
        bio: { type: 'string' },
        age: { type: 'integer', default: 18 },
        balance: { type: 'number', default: 0.5 },
        isActive: { type: 'boolean', default: true },
        bornOn: { type: 'string', format: 'date' },
        lastSeenAt: { type: 'string', format: 'date-time' },
        nullableNote: { type: 'null' },
        role: { type: 'string', enum: ['admin', 'user'], default: 'user' },
        kind: { const: 'account' },
        tags: { type: 'array', items: { type: 'string' } },
        settings: {
          type: 'object',
          properties: { theme: { type: 'string' } },
        },
        customCol: { type: 'string', 'x-schema-cast': { dbType: 'TEXT' } },
      },
      required: ['id', 'email', 'kind'],
    });

    const sql = generatePostgres(graph);
    expect(sql).toContain('CREATE TABLE accounts (');
    expect(sql).toContain('id UUID PRIMARY KEY,');
    expect(sql).not.toContain('gen_random_uuid()');
    expect(sql).toContain('email VARCHAR(255) NOT NULL UNIQUE');
    expect(sql).toContain('bio VARCHAR');
    expect(sql).toContain('age INTEGER DEFAULT 18');
    expect(sql).toContain('balance DOUBLE PRECISION DEFAULT 0.5');
    expect(sql).toContain('is_active BOOLEAN DEFAULT TRUE');
    expect(sql).toContain('born_on DATE');
    expect(sql).toContain('last_seen_at TIMESTAMPTZ');
    expect(sql).toContain('nullable_note TEXT');
    expect(sql).toContain("role VARCHAR CHECK (role IN ('admin', 'user')) DEFAULT 'user'");
    expect(sql).toContain("kind VARCHAR NOT NULL CHECK (kind = 'account')");
    expect(sql).toContain('tags VARCHAR[]');
    expect(sql).toContain('settings JSONB');
    expect(sql).toContain('custom_col TEXT');
    expect(sql).toContain('created_at TIMESTAMPTZ DEFAULT NOW()');
    expect(sql).toContain('updated_at TIMESTAMPTZ DEFAULT NOW()');
    expect(sql).toContain('deleted_at TIMESTAMPTZ');
    expect(sql).toContain('CREATE UNIQUE INDEX idx_accounts_email ON accounts (email);');
    expect(sql).toContain('CREATE INDEX idx_accounts_role_is_active ON accounts (role, is_active);');
    // Deduplicated index
    expect(sql.match(/ON accounts \(email\)/g)?.length).toBe(1);
  });

  it('generates foreign keys for many-to-one, one-to-one, cascadeDelete, join tables for many-to-many, and comments for one-to-many', () => {
    const postGraph = compileSchemaFile(path.join(REPO_ROOT, 'schemas/post.schema.json'));
    const postSql = generatePostgres(postGraph);

    expect(postSql).toContain('CREATE TABLE posts (');
    expect(postSql).toContain('id UUID PRIMARY KEY,');
    expect(postSql).not.toContain('gen_random_uuid()');
    expect(postSql).toContain('title VARCHAR(200) NOT NULL');
    expect(postSql).toContain('author_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE');

    const m2mGraph = compileJsonSchema({
      title: 'Student',
      type: 'object',
      $defs: {
        Course: {
          type: 'object',
          'x-schema-cast': { tableName: 'courses' },
          properties: {
            id: { type: 'integer', 'x-schema-cast': { primaryKey: true } },
            name: { type: 'string' },
          },
          required: ['id'],
        },
        Locker: {
          type: 'object',
          properties: {
            id: { type: 'string', format: 'uuid', 'x-schema-cast': { primaryKey: true } },
          },
          required: ['id'],
        },
      },
      properties: {
        id: { type: 'string', format: 'uuid', 'x-schema-cast': { primaryKey: true } },
        lockerId: {
          $ref: '#/$defs/Locker',
          'x-schema-cast': { relationship: 'one-to-one' },
        },
        courses: {
          type: 'array',
          items: { $ref: '#/$defs/Course' },
          'x-schema-cast': { relationship: 'many-to-many' },
        },
        notes: {
          type: 'array',
          items: { $ref: '#/$defs/Locker' },
          'x-schema-cast': { relationship: 'one-to-many' },
        },
      },
      required: ['id'],
    });

    const m2mSql = generatePostgres(m2mGraph);
    expect(m2mSql).toContain('locker_id UUID UNIQUE REFERENCES lockers(id)');
    expect(m2mSql).toContain('CREATE TABLE students_courses (');
    expect(m2mSql).toContain('student_id UUID NOT NULL REFERENCES students(id) ON DELETE CASCADE');
    expect(m2mSql).toContain('course_id INTEGER NOT NULL REFERENCES courses(id) ON DELETE CASCADE');
    expect(m2mSql).toContain('PRIMARY KEY (student_id, course_id)');
    expect(m2mSql).toContain('-- one-to-many relationship "notes"');
  });

  it('throws clear errors for missing primaryKey on FK target or unsafe dbType', () => {
    const missingPkGraph = compileJsonSchema({
      title: 'Comment',
      type: 'object',
      $defs: {
        NoPk: { type: 'object', properties: { name: { type: 'string' } } },
      },
      properties: {
        targetId: { $ref: '#/$defs/NoPk', 'x-schema-cast': { relationship: 'many-to-one' } },
      },
    });
    expect(() => generatePostgres(missingPkGraph)).toThrow(/has no primaryKey/);

    const unsafeDbTypeGraph = compileJsonSchema({
      title: 'Evil',
      type: 'object',
      properties: {
        col: { type: 'string', 'x-schema-cast': { dbType: 'TEXT; DROP TABLE users;--' } },
      },
    });
    expect(() => generatePostgres(unsafeDbTypeGraph)).toThrow(/Unsupported or unsafe PostgreSQL dbType/);
  });

  it('safely quotes reserved keywords and special identifiers and escapes SQL strings', () => {
    const graph = compileJsonSchema({
      title: 'Order',
      type: 'object',
      properties: {
        user: { type: 'string', default: "O'Reilly; DROP TABLE users;--" },
        select: { type: 'string', enum: ["a'b", 'c"d'] },
        'first-name': { type: 'string' },
      },
      required: ['user'],
    });

    const sql = generatePostgres(graph);
    expect(sql).toContain('CREATE TABLE orders (');
    expect(sql).toContain('"user" VARCHAR NOT NULL DEFAULT \'O\'\'Reilly; DROP TABLE users;--\'');
    expect(sql).toContain('"select" VARCHAR CHECK ("select" IN (\'a\'\'b\', \'c"d\'))');
    expect(sql).toContain('first_name VARCHAR');
  });

  it('preserves legacy SchemaDefinition compatibility', () => {
    const legacy: SchemaDefinition = {
      name: 'UserProfile',
      fields: [
        { name: 'id', type: 'uuid', required: true, primary: true },
        { name: 'displayName', type: 'string', required: true },
      ],
    };
    const sql = generatePostgres(legacy);
    expect(sql).toContain('CREATE TABLE user_profiles (');
    expect(sql).toContain('display_name VARCHAR NOT NULL');
  });

  it('does not invent UUID defaults on primary keys unless explicitly provided or opted in', () => {
    const graph = compileJsonSchema({
      title: 'Token',
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid', 'x-schema-cast': { primaryKey: true } },
      },
      required: ['id'],
    });

    const defaultSql = generatePostgres(graph);
    expect(defaultSql).toContain('id UUID PRIMARY KEY');
    expect(defaultSql).not.toContain('gen_random_uuid()');

    const optInSql = generatePostgres(graph, { generateUuidDefaults: true });
    expect(optInSql).toContain('id UUID PRIMARY KEY DEFAULT gen_random_uuid()');

    const explicitDefaultGraph = compileJsonSchema({
      title: 'FixedToken',
      type: 'object',
      properties: {
        id: {
          type: 'string',
          format: 'uuid',
          default: '00000000-0000-0000-0000-000000000000',
          'x-schema-cast': { primaryKey: true },
        },
      },
      required: ['id'],
    });
    const explicitSql = generatePostgres(explicitDefaultGraph);
    expect(explicitSql).toContain(
      "id UUID PRIMARY KEY DEFAULT '00000000-0000-0000-0000-000000000000'"
    );
  });

  it('executes generated DDL against a real temporary PostgreSQL instance when initdb/pg_ctl are available', () => {
    let hasPg = false;
    try {
      execFileSync('which', ['initdb', 'pg_ctl', 'psql'], { stdio: 'ignore' });
      hasPg = true;
    } catch {
      hasPg = false;
    }
    if (!hasPg) return;

    const tmpPgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'schema-cast-pg-'));
    const dataDir = path.join(tmpPgDir, 'data');
    const sockDir = path.join(tmpPgDir, 'sock');
    fs.mkdirSync(sockDir);
    const port = String(54320 + Math.floor(Math.random() * 500));

    const userSql = generatePostgres(compileSchemaFile(path.join(REPO_ROOT, 'schemas/user.schema.json')));
    const postSql = generatePostgres(compileSchemaFile(path.join(REPO_ROOT, 'schemas/post.schema.json')));
    const combinedSqlPath = path.join(tmpPgDir, 'schema.sql');
    fs.writeFileSync(combinedSqlPath, `${userSql}\n${postSql}`);

    let started = false;
    try {
      execFileSync('initdb', ['-D', dataDir, '-U', 'postgres', '-A', 'trust'], { stdio: 'pipe' });
      execFileSync(
        'pg_ctl',
        ['-D', dataDir, '-l', path.join(tmpPgDir, 'pg.log'), '-o', `-k ${sockDir} -p ${port}`, 'start'],
        { stdio: 'pipe' }
      );
      started = true;

      const out = execFileSync(
        'psql',
        ['-h', sockDir, '-p', port, '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-f', combinedSqlPath],
        { encoding: 'utf-8' }
      );
      expect(out).toContain('CREATE TABLE');
    } finally {
      if (started) {
        try {
          execFileSync('pg_ctl', ['-D', dataDir, 'stop', '-m', 'immediate'], { stdio: 'pipe' });
        } catch {
          // ignore cleanup errors
        }
      }
      fs.rmSync(tmpPgDir, { recursive: true, force: true });
    }
  });
});
