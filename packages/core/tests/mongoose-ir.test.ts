import { describe, it, expect } from 'vitest';
import * as ts from 'typescript';
import * as vm from 'node:vm';
import * as path from 'node:path';
import mongoose, { Schema } from 'mongoose';
import {
  compileJsonSchema,
  compileSchemaFile,
  generateMongoose,
  SchemaDefinition,
} from '../src';

const REPO_ROOT = path.resolve(__dirname, '../../..');

function evaluateGeneratedMongoose(code: string): Record<string, mongoose.Schema> {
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
      if (id === 'mongoose') return { Schema };
      throw new Error(`Unexpected require: ${id}`);
    },
  };
  vm.runInNewContext(js, sandbox);
  return sandbox.module.exports;
}

describe('Mongoose Generator (Graph IR)', () => {
  it('generates executable Mongoose Schema for primitives, constraints, enums, defaults, unique, and primaryKey', () => {
    const graph = compileJsonSchema({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      title: 'Member',
      type: 'object',
      additionalProperties: false,
      'x-schema-cast': {
        tableName: 'members',
        timestamps: true,
        softDelete: true,
        indexes: [{ fields: ['email', 'status'], unique: true, name: 'idx_member_email_status' }],
      },
      properties: {
        id: { type: 'string', format: 'uuid', 'x-schema-cast': { primaryKey: true } },
        email: { type: 'string', format: 'email', 'x-schema-cast': { unique: true } },
        code: { type: 'string', minLength: 3, maxLength: 10, 'x-schema-cast': { primaryKey: true } },
        age: { type: 'integer', minimum: 18, maximum: 120 },
        status: { type: 'string', enum: ['active', 'suspended'], default: 'active' },
        joinedAt: { type: 'string', format: 'date-time' },
        verified: { type: 'boolean', default: false },
        tags: { type: 'array', items: { type: 'string' }, default: [] },
        profile: {
          type: 'object',
          properties: {
            bio: { type: 'string' },
          },
        },
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              sku: { type: 'string' },
            },
            required: ['sku'],
          },
        },
      },
      required: ['id', 'email', 'code'],
    });

    const code = generateMongoose(graph);
    expect(code).toContain('id: { type: String, required: true, unique: true },');
    expect(code).toContain('  // primaryKey\n  code:');
    expect(code).toContain("collection: 'members'");
    expect(code).toContain('timestamps: true');
    expect(code).toContain('deletedAt: { type: Date, default: null }');
    expect(code).toContain("MemberSchema.index({ email: 1, status: 1 }, { unique: true, name: 'idx_member_email_status' });");

    const mod = evaluateGeneratedMongoose(code);
    const schema = mod.MemberSchema;
    expect(schema).toBeInstanceOf(Schema);
    expect(schema.path('id')?.instance).toBe('String');
    expect(schema.path('id')?.isRequired).toBe(true);
    expect(schema.path('email')).toBeDefined();
    expect(schema.path('deletedAt')).toBeDefined();
    expect(schema.path('joinedAt')?.instance).toBe('Date');
    expect(schema.options.collection).toBe('members');
    expect(schema.options.timestamps).toBe(true);
    expect(schema.indexes().some(([fields]) => fields.email === 1 && fields.status === 1)).toBe(true);

    const Model =
      mongoose.models.MemberTest || mongoose.model('MemberTest', schema);

    const validDoc = new Model({
      id: '550e8400-e29b-41d4-a716-446655440000',
      email: 'a@b.com',
      code: 'USR001',
      age: 25,
    });
    expect(validDoc.validateSync()).toBeUndefined();
    expect((validDoc as any).id).toBe('550e8400-e29b-41d4-a716-446655440000');
    expect((validDoc as any).status).toBe('active');
    expect((validDoc as any).verified).toBe(false);

    const invalidDoc = new Model({
      email: 'a@b.com',
      code: 'X', // minLength 3 violated
      age: 10, // min 18 violated
      status: 'unknown', // enum violated
    });
    const err = invalidDoc.validateSync();
    expect(err).toBeDefined();
    expect(err?.errors.id).toBeDefined();
    expect(err?.errors.code).toBeDefined();
    expect(err?.errors.age).toBeDefined();
    expect(err?.errors.status).toBeDefined();
  });

  it('generates ObjectId refs for relationships and handles dbType, ownership, and cascadeDelete safely', () => {
    const postGraph = compileSchemaFile(path.join(REPO_ROOT, 'schemas/post.schema.json'));
    const code = generateMongoose(postGraph);

    expect(code).toContain("authorId: { type: Schema.Types.ObjectId, ref: 'User', required: true }");
    expect(code).toContain('cascadeDelete: true');

    const relGraph = compileJsonSchema({
      title: 'Article',
      type: 'object',
      $defs: {
        Tag: {
          type: 'object',
          properties: { name: { type: 'string' } },
        },
      },
      properties: {
        externalId: { type: 'string', 'x-schema-cast': { dbType: 'ObjectId', ownership: true } },
        tags: {
          type: 'array',
          items: { $ref: '#/$defs/Tag' },
          'x-schema-cast': { relationship: 'many-to-many' },
        },
        unlinkedRel: {
          type: 'string',
          'x-schema-cast': { relationship: 'many-to-one' },
        },
      },
    });

    const relCode = generateMongoose(relGraph);
    expect(relCode).toContain('externalId: { type: Schema.Types.ObjectId }');
    expect(relCode).toContain("tags: { type: [{ type: Schema.Types.ObjectId, ref: 'Tag' }] }");
    expect(relCode).toContain('relationship: many-to-one (no $ref target model)');

    const mod = evaluateGeneratedMongoose(relCode);
    expect(mod.ArticleSchema.path('externalId')?.instance).toBe('ObjectId');

    const postMod = evaluateGeneratedMongoose(code);
    expect(postMod.PostSchema.path('authorId')?.instance).toBe('ObjectId');
    expect((postMod.PostSchema.path('authorId') as any)?.options?.ref).toBe('User');
  });

  it('handles default _id when no primaryKey is defined, explicit _id without duplicate unique, null types, and softDelete collisions', () => {
    const noPkGraph = compileJsonSchema({
      title: 'SimpleNote',
      type: 'object',
      'x-schema-cast': { softDelete: true },
      properties: {
        body: { type: 'string' },
        meta: { type: 'null' },
        deletedAt: { type: 'string', format: 'date-time' },
      },
      required: ['body'],
    });

    const noPkCode = generateMongoose(noPkGraph);
    // Should not emit duplicate deletedAt
    expect(noPkCode.match(/deletedAt:/g)?.length).toBe(1);

    const noPkMod = evaluateGeneratedMongoose(noPkCode);
    expect(noPkMod.SimpleNoteSchema.path('_id')?.instance).toBe('ObjectId');
    expect(noPkMod.SimpleNoteSchema.path('meta')?.instance).toBe('Mixed');
    expect(noPkMod.SimpleNoteSchema.path('deletedAt')?.instance).toBe('Date');

    const explicitIdGraph = compileJsonSchema({
      title: 'ExplicitMongoId',
      type: 'object',
      properties: {
        _id: { type: 'string', 'x-schema-cast': { primaryKey: true } },
        id: { type: 'string', format: 'uuid', 'x-schema-cast': { primaryKey: true } },
      },
      required: ['_id', 'id'],
    });

    const explicitCode = generateMongoose(explicitIdGraph);
    expect(explicitCode).toContain('_id: { type: String, required: true },');
    expect(explicitCode).toContain('id: { type: String, required: true, unique: true },');
    const explicitMod = evaluateGeneratedMongoose(explicitCode);
    expect(explicitMod.ExplicitMongoIdSchema.path('_id')?.instance).toBe('String');
    expect(explicitMod.ExplicitMongoIdSchema.path('id')?.instance).toBe('String');
  });

  it('safely escapes special property names, enum values, and string defaults', () => {
    const graph = compileJsonSchema({
      title: 'SpecialModel',
      type: 'object',
      properties: {
        'first-name': { type: 'string', default: "O'Reilly\\Tech" },
        quoteEnum: { type: 'string', enum: ["a'b", 'c"d'] },
      },
    });

    const code = generateMongoose(graph);
    const mod = evaluateGeneratedMongoose(code);
    expect(mod.SpecialModelSchema.path('first-name')).toBeDefined();

    const Special =
      mongoose.models.SpecialModelTest || mongoose.model('SpecialModelTest', mod.SpecialModelSchema);
    const doc = new Special({ quoteEnum: "a'b" });
    expect(doc.validateSync()).toBeUndefined();
    expect((doc as any)['first-name']).toBe("O'Reilly\\Tech");
  });

  it('preserves legacy SchemaDefinition compatibility', () => {
    const legacy: SchemaDefinition = {
      name: 'LegacyWidget',
      fields: [
        { name: 'id', type: 'uuid', required: true, primary: true },
        { name: 'title', type: 'string', required: true, unique: true },
      ],
    };

    const code = generateMongoose(legacy);
    expect(code).toContain('id: { type: String, required: true, unique: true },');
    expect(code).toContain('title: { type: String, required: true, unique: true },');
    const mod = evaluateGeneratedMongoose(code);
    expect(mod.LegacyWidgetSchema).toBeInstanceOf(Schema);
  });
});
