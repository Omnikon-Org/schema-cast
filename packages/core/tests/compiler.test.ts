import { describe, it, expect } from 'vitest';
import * as path from 'node:path';
import {
  compileJsonSchema,
  compileSchemaFile,
  compileSchemaString,
  validateJsonSchemaDocument,
  parseSchemaString,
  SchemaValidationError,
  UnsupportedKeywordError,
  RefResolutionError,
  MetadataValidationError,
  ObjectTypeNode,
  ArrayTypeNode,
  PrimitiveTypeNode,
  EnumTypeNode,
  ConstTypeNode,
  ReferenceTypeNode,
} from '../src';

const REPO_ROOT = path.resolve(__dirname, '../../..');

describe('JSON Schema Draft 2020-12 Compiler', () => {
  it('compiles all primitive types, formats, and constraints', () => {
    const graph = compileJsonSchema({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      title: 'AllPrimitives',
      type: 'object',
      properties: {
        username: {
          type: 'string',
          minLength: 3,
          maxLength: 32,
          pattern: '^[a-z0-9_]+$',
          description: 'Unique handle',
        },
        email: { type: 'string', format: 'email' },
        score: { type: 'number', minimum: 0, maximum: 100.5, default: 10.5 },
        retries: { type: 'integer', minimum: 0, maximum: 10 },
        active: { type: 'boolean', default: true },
        deletedMarker: { type: 'null' },
      },
      required: ['username', 'email'],
    });

    expect(graph.version).toBe('2020-12');
    expect(graph.root.name).toBe('AllPrimitives');
    expect(graph.root.required).toEqual(['username', 'email']);

    const username = graph.root.properties.username;
    expect(username.required).toBe(true);
    expect(username.description).toBe('Unique handle');
    expect(username.type).toMatchObject({
      kind: 'primitive',
      primitive: 'string',
      minLength: 3,
      maxLength: 32,
      pattern: '^[a-z0-9_]+$',
    });

    const email = graph.root.properties.email.type as PrimitiveTypeNode;
    expect(email).toMatchObject({ kind: 'primitive', primitive: 'string', format: 'email' });

    const score = graph.root.properties.score.type as PrimitiveTypeNode;
    expect(score).toMatchObject({
      kind: 'primitive',
      primitive: 'number',
      minimum: 0,
      maximum: 100.5,
      default: 10.5,
    });

    const retries = graph.root.properties.retries.type as PrimitiveTypeNode;
    expect(retries).toMatchObject({ kind: 'primitive', primitive: 'integer', minimum: 0, maximum: 10 });

    const active = graph.root.properties.active;
    expect(active.required).toBe(false);
    expect(active.default).toBe(true);
    expect(active.type).toMatchObject({ kind: 'primitive', primitive: 'boolean', default: true });

    const deletedMarker = graph.root.properties.deletedMarker.type as PrimitiveTypeNode;
    expect(deletedMarker).toMatchObject({ kind: 'primitive', primitive: 'null' });
  });

  it('compiles nested objects, arrays, nested arrays, and additionalProperties', () => {
    const graph = compileJsonSchema({
      title: 'Order',
      type: 'object',
      additionalProperties: false,
      properties: {
        shipping: {
          type: 'object',
          additionalProperties: { type: 'string' },
          properties: {
            city: { type: 'string' },
            zip: { type: 'string' },
          },
          required: ['city'],
        },
        tags: {
          type: 'array',
          minItems: 1,
          maxItems: 5,
          items: { type: 'string', minLength: 2 },
        },
        matrix: {
          type: 'array',
          items: {
            type: 'array',
            items: { type: 'integer' },
          },
        },
      },
      required: ['shipping'],
    });

    expect(graph.root.additionalProperties).toBe(false);

    const shipping = graph.root.properties.shipping.type as ObjectTypeNode;
    expect(shipping.kind).toBe('object');
    expect(shipping.required).toEqual(['city']);
    expect(shipping.properties.city.required).toBe(true);
    expect(shipping.properties.zip.required).toBe(false);
    expect(shipping.additionalProperties).toMatchObject({ kind: 'primitive', primitive: 'string' });

    const tags = graph.root.properties.tags.type as ArrayTypeNode;
    expect(tags.kind).toBe('array');
    expect(tags.minItems).toBe(1);
    expect(tags.maxItems).toBe(5);
    expect(tags.items).toMatchObject({ kind: 'primitive', primitive: 'string', minLength: 2 });

    const matrix = graph.root.properties.matrix.type as ArrayTypeNode;
    expect(matrix.items.kind).toBe('array');
    expect((matrix.items as ArrayTypeNode).items).toMatchObject({
      kind: 'primitive',
      primitive: 'integer',
    });
  });

  it('compiles enum, const, and defaults', () => {
    const graph = compileJsonSchema({
      title: 'Config',
      type: 'object',
      properties: {
        env: { type: 'string', enum: ['dev', 'staging', 'prod'], default: 'dev' },
        version: { const: 2 },
      },
    });

    const env = graph.root.properties.env.type as EnumTypeNode;
    expect(env).toMatchObject({
      kind: 'enum',
      primitive: 'string',
      values: ['dev', 'staging', 'prod'],
      default: 'dev',
    });

    const version = graph.root.properties.version.type as ConstTypeNode;
    expect(version).toMatchObject({ kind: 'const', value: 2 });
  });

  it('resolves local $defs, legacy definitions, nested pointers, and repeated refs', () => {
    const graph = compileJsonSchema({
      title: 'Account',
      type: 'object',
      $defs: {
        Address: {
          type: 'object',
          properties: {
            street: { type: 'string' },
            country: { type: 'string', default: 'IN' },
          },
          required: ['street'],
        },
      },
      definitions: {
        LegacyTag: {
          type: 'string',
          minLength: 2,
        },
      },
      properties: {
        billingAddress: { $ref: '#/$defs/Address', description: 'Billing' },
        shippingAddress: { $ref: '#/$defs/Address' },
        primaryStreet: { $ref: '#/$defs/Address/properties/street' },
        tag: { $ref: '#/definitions/LegacyTag' },
      },
    });

    const billing = graph.root.properties.billingAddress.type as ReferenceTypeNode;
    const shipping = graph.root.properties.shippingAddress.type as ReferenceTypeNode;
    expect(billing).toMatchObject({
      kind: 'ref',
      target: '#/$defs/Address',
      refPath: '#/$defs/Address',
      circular: false,
      description: 'Billing',
    });
    expect(shipping.target).toBe('#/$defs/Address');
    expect(graph.definitions['#/$defs/Address']).toBeDefined();
    expect(graph.definitions['#/$defs/Address'].type.kind).toBe('object');

    const street = graph.root.properties.primaryStreet.type as ReferenceTypeNode;
    expect(street.target).toBe('#/$defs/Address/properties/street');
    expect(graph.definitions[street.target].type).toMatchObject({
      kind: 'primitive',
      primitive: 'string',
    });

    const tag = graph.root.properties.tag.type as ReferenceTypeNode;
    expect(tag.target).toBe('#/definitions/LegacyTag');
    expect(graph.definitions['#/definitions/LegacyTag'].type).toMatchObject({
      kind: 'primitive',
      primitive: 'string',
      minLength: 2,
    });
  });

  it('detects direct and mutual circular references safely', () => {
    const graph = compileJsonSchema({
      title: 'Tree',
      type: 'object',
      $defs: {
        Node: {
          type: 'object',
          properties: {
            value: { type: 'string' },
            next: { $ref: '#/$defs/Node' },
          },
          required: ['value'],
        },
        A: {
          type: 'object',
          properties: {
            b: { $ref: '#/$defs/B' },
          },
        },
        B: {
          type: 'object',
          properties: {
            a: { $ref: '#/$defs/A' },
          },
        },
      },
      properties: {
        rootNode: { $ref: '#/$defs/Node' },
        start: { $ref: '#/$defs/A' },
      },
    });

    const nodeDef = graph.definitions['#/$defs/Node'];
    expect(nodeDef.circular).toBe(true);
    const nextProp = (nodeDef.type as ObjectTypeNode).properties.next.type as ReferenceTypeNode;
    expect(nextProp).toMatchObject({
      kind: 'ref',
      target: '#/$defs/Node',
      circular: true,
    });

    expect(graph.definitions['#/$defs/A'].circular).toBe(true);
    const bDef = graph.definitions['#/$defs/B'].type as ObjectTypeNode;
    expect((bDef.properties.a.type as ReferenceTypeNode).circular).toBe(true);
  });

  it('rejects unresolvable remote or missing $ref targets with RefResolutionError', () => {
    expect(() =>
      compileJsonSchema({
        title: 'BadRef',
        type: 'object',
        properties: {
          ext: { $ref: 'https://example.com/other.schema.json' },
        },
      })
    ).toThrow(RefResolutionError);

    expect(() =>
      compileJsonSchema({
        title: 'MissingPtr',
        type: 'object',
        properties: {
          missing: { $ref: '#/$defs/DoesNotExist' },
        },
      })
    ).toThrow(RefResolutionError);
  });

  it('extracts root and property x-schema-cast metadata and validates invalid metadata', () => {
    const graph = compileJsonSchema({
      title: 'User',
      type: 'object',
      'x-schema-cast': {
        model: 'AccountUser',
        tableName: 'account_users',
        timestamps: true,
        softDelete: true,
        indexes: [{ fields: ['email'], unique: true, name: 'idx_users_email' }],
      },
      properties: {
        id: {
          type: 'string',
          format: 'uuid',
          'x-schema-cast': { primaryKey: true, dbType: 'UUID' },
        },
        email: {
          type: 'string',
          format: 'email',
          'x-schema-cast': { unique: true, ownership: true },
        },
        orgId: {
          type: 'string',
          'x-schema-cast': { relationship: 'many-to-one', cascadeDelete: true },
        },
      },
      required: ['id', 'email'],
    });

    expect(graph.root.name).toBe('AccountUser');
    expect(graph.root.metadata).toEqual({
      model: 'AccountUser',
      tableName: 'account_users',
      timestamps: true,
      softDelete: true,
      indexes: [{ fields: ['email'], unique: true, name: 'idx_users_email' }],
    });
    expect(graph.root.properties.id.metadata).toEqual({
      primaryKey: true,
      dbType: 'UUID',
    });
    expect(graph.root.properties.email.metadata).toEqual({
      unique: true,
      ownership: true,
    });
    expect(graph.root.properties.orgId.metadata).toEqual({
      relationship: 'many-to-one',
      cascadeDelete: true,
    });

    expect(() =>
      compileJsonSchema({
        title: 'InvalidMeta',
        type: 'object',
        properties: {
          rel: {
            type: 'string',
            'x-schema-cast': { relationship: 'invalid-rel' },
          },
        },
      })
    ).toThrow(MetadataValidationError);
  });

  it('validates schema documents with AJV and rejects unsupported keywords explicitly', () => {
    const res = validateJsonSchemaDocument({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'not-a-valid-type',
      properties: {
        name: { minLength: -3 },
      },
    });
    expect(res.valid).toBe(false);
    expect(res.issues.length).toBeGreaterThan(0);

    expect(() =>
      compileJsonSchema({
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: {
          bad: { minLength: -1 },
        },
      })
    ).toThrow(SchemaValidationError);

    expect(() =>
      compileJsonSchema({
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: {
          unionField: {
            oneOf: [{ type: 'string' }, { type: 'number' }],
          },
        },
      })
    ).toThrow(UnsupportedKeywordError);
  });

  it('compiles the repository fixtures: example.schema.json, user.schema.json, and post.schema.json', () => {
    const exampleGraph = compileSchemaFile(path.join(REPO_ROOT, 'example.schema.json'));
    expect(exampleGraph.root.name).toBe('User');
    expect(exampleGraph.root.metadata).toEqual({ tableName: 'users', timestamps: true });
    expect(exampleGraph.root.additionalProperties).toBe(false);
    expect(exampleGraph.root.properties.id.metadata).toEqual({ primaryKey: true });
    expect(exampleGraph.root.properties.role.type).toMatchObject({
      kind: 'enum',
      values: ['admin', 'user', 'guest'],
      default: 'user',
    });

    const userGraph = compileSchemaFile(path.join(REPO_ROOT, 'schemas/user.schema.json'));
    expect(userGraph.root.name).toBe('User');
    expect(userGraph.root.required).toEqual(['id', 'email']);

    const postGraph = compileSchemaFile(path.join(REPO_ROOT, 'schemas/post.schema.json'));
    expect(postGraph.root.name).toBe('Post');
    expect(postGraph.root.properties.title.type).toMatchObject({
      kind: 'primitive',
      primitive: 'string',
      maxLength: 200,
    });
    expect(postGraph.root.properties.authorId.type).toMatchObject({
      kind: 'ref',
      refPath: './user.schema.json',
      circular: false,
    });
    expect(postGraph.root.properties.authorId.metadata).toEqual({
      relationship: 'many-to-one',
      cascadeDelete: true,
    });
    expect(Object.keys(postGraph.definitions).length).toBe(1);
  });

  it('preserves legacy { name, fields } compatibility', () => {
    const legacyJson = JSON.stringify({
      name: 'LegacyItem',
      fields: [
        { name: 'id', type: 'uuid', required: true, primary: true },
        { name: 'status', type: 'enum', values: ['open', 'closed'], default: 'open' },
      ],
    });

    const legacyParsed = parseSchemaString(legacyJson, 'json');
    expect(legacyParsed.name).toBe('LegacyItem');

    const graph = compileSchemaString(legacyJson, 'json');
    expect(graph.root.name).toBe('LegacyItem');
    expect(graph.root.required).toEqual(['id']);
    expect(graph.root.properties.id.metadata).toEqual({ primaryKey: true });
    expect(graph.root.properties.status.type).toMatchObject({
      kind: 'enum',
      values: ['open', 'closed'],
    });
  });
});
