export type PrimitiveKind = 'string' | 'number' | 'integer' | 'boolean' | 'null';

export type ScalarValue = string | number | boolean | null;

export type RelationshipKind =
  | 'one-to-one'
  | 'one-to-many'
  | 'many-to-one'
  | 'many-to-many';

export interface IndexMetadata {
  fields: string[];
  unique?: boolean;
  name?: string;
}

export interface RootMetadata {
  model?: string;
  tableName?: string;
  timestamps?: boolean;
  softDelete?: boolean;
  indexes?: IndexMetadata[];
}

export interface PropertyMetadata {
  primaryKey?: boolean;
  unique?: boolean;
  dbType?: string;
  relationship?: RelationshipKind;
  cascadeDelete?: boolean;
  ownership?: boolean;
}

export interface BaseTypeNode {
  kind: string;
  title?: string;
  description?: string;
  default?: unknown;
}

export interface StringConstraints {
  minLength?: number;
  maxLength?: number;
  pattern?: string;
  format?: string;
}

export interface NumberConstraints {
  minimum?: number;
  maximum?: number;
}

export interface PrimitiveTypeNode extends BaseTypeNode, StringConstraints, NumberConstraints {
  kind: 'primitive';
  primitive: PrimitiveKind;
}

export interface EnumTypeNode extends BaseTypeNode {
  kind: 'enum';
  values: ScalarValue[];
  primitive?: PrimitiveKind;
}

export interface ConstTypeNode extends BaseTypeNode {
  kind: 'const';
  value: ScalarValue;
}

export interface ArrayTypeNode extends BaseTypeNode {
  kind: 'array';
  items: TypeNode;
  minItems?: number;
  maxItems?: number;
}

export interface ObjectTypeNode extends BaseTypeNode {
  kind: 'object';
  properties: Record<string, PropertyNode>;
  required: string[];
  additionalProperties: boolean | TypeNode;
  metadata?: RootMetadata;
}

export interface ReferenceTypeNode extends BaseTypeNode {
  kind: 'ref';
  /** Normalized definition key inside SchemaGraph.definitions */
  target: string;
  /** Original JSON pointer or relative $ref string */
  refPath: string;
  /** True when this reference closes a cycle back to an ancestor */
  circular: boolean;
}

export type TypeNode =
  | PrimitiveTypeNode
  | EnumTypeNode
  | ConstTypeNode
  | ArrayTypeNode
  | ObjectTypeNode
  | ReferenceTypeNode;

export interface PropertyNode {
  name: string;
  required: boolean;
  type: TypeNode;
  description?: string;
  default?: unknown;
  metadata?: PropertyMetadata;
}

export interface ModelNode {
  name: string;
  title?: string;
  description?: string;
  schemaId?: string;
  properties: Record<string, PropertyNode>;
  required: string[];
  additionalProperties: boolean | TypeNode;
  metadata?: RootMetadata;
}

export interface DefinitionNode {
  key: string;
  name: string;
  pointer: string;
  type: TypeNode;
  circular: boolean;
  metadata?: RootMetadata;
}

export interface SchemaGraph {
  version: '2020-12';
  root: ModelNode;
  definitions: Record<string, DefinitionNode>;
}
