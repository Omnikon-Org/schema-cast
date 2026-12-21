import {
  IndexMetadata,
  PropertyMetadata,
  RelationshipKind,
  RootMetadata,
} from '../ir';
import { MetadataValidationError } from './errors';

const VALID_RELATIONSHIPS = new Set<RelationshipKind>([
  'one-to-one',
  'one-to-many',
  'many-to-one',
  'many-to-many',
]);

const ROOT_KEYS = new Set(['model', 'tableName', 'timestamps', 'softDelete', 'indexes']);
const PROPERTY_KEYS = new Set([
  'primaryKey',
  'unique',
  'dbType',
  'relationship',
  'cascadeDelete',
  'ownership',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function extractRootMetadata(
  raw: unknown,
  pointer: string
): RootMetadata | undefined {
  if (raw === undefined) return undefined;
  const metaPath = `${pointer}/x-schema-cast`;
  if (!isPlainObject(raw)) {
    throw new MetadataValidationError('Root x-schema-cast must be an object', metaPath);
  }

  for (const key of Object.keys(raw)) {
    if (!ROOT_KEYS.has(key)) {
      throw new MetadataValidationError(`Unknown root metadata key "${key}"`, `${metaPath}/${key}`);
    }
  }

  const out: RootMetadata = {};

  if ('model' in raw) {
    if (typeof raw.model !== 'string' || !raw.model.trim()) {
      throw new MetadataValidationError('"model" must be a non-empty string', `${metaPath}/model`);
    }
    out.model = raw.model.trim();
  }

  if ('tableName' in raw) {
    if (typeof raw.tableName !== 'string' || !raw.tableName.trim()) {
      throw new MetadataValidationError(
        '"tableName" must be a non-empty string',
        `${metaPath}/tableName`
      );
    }
    out.tableName = raw.tableName.trim();
  }

  if ('timestamps' in raw) {
    if (typeof raw.timestamps !== 'boolean') {
      throw new MetadataValidationError(
        '"timestamps" must be a boolean',
        `${metaPath}/timestamps`
      );
    }
    out.timestamps = raw.timestamps;
  }

  if ('softDelete' in raw) {
    if (typeof raw.softDelete !== 'boolean') {
      throw new MetadataValidationError(
        '"softDelete" must be a boolean',
        `${metaPath}/softDelete`
      );
    }
    out.softDelete = raw.softDelete;
  }

  if ('indexes' in raw) {
    if (!Array.isArray(raw.indexes)) {
      throw new MetadataValidationError('"indexes" must be an array', `${metaPath}/indexes`);
    }
    out.indexes = raw.indexes.map((item, i): IndexMetadata => {
      const idxPath = `${metaPath}/indexes/${i}`;
      if (!isPlainObject(item)) {
        throw new MetadataValidationError('Index entry must be an object', idxPath);
      }
      if (!Array.isArray(item.fields) || item.fields.length === 0 || !item.fields.every((f) => typeof f === 'string')) {
        throw new MetadataValidationError(
          'Index "fields" must be a non-empty array of strings',
          `${idxPath}/fields`
        );
      }
      const idx: IndexMetadata = { fields: item.fields };
      if ('unique' in item) {
        if (typeof item.unique !== 'boolean') {
          throw new MetadataValidationError('Index "unique" must be a boolean', `${idxPath}/unique`);
        }
        idx.unique = item.unique;
      }
      if ('name' in item) {
        if (typeof item.name !== 'string' || !item.name.trim()) {
          throw new MetadataValidationError('Index "name" must be a non-empty string', `${idxPath}/name`);
        }
        idx.name = item.name.trim();
      }
      return idx;
    });
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

export function extractPropertyMetadata(
  raw: unknown,
  pointer: string
): PropertyMetadata | undefined {
  if (raw === undefined) return undefined;
  const metaPath = `${pointer}/x-schema-cast`;
  if (!isPlainObject(raw)) {
    throw new MetadataValidationError('Property x-schema-cast must be an object', metaPath);
  }

  for (const key of Object.keys(raw)) {
    if (!PROPERTY_KEYS.has(key)) {
      throw new MetadataValidationError(
        `Unknown property metadata key "${key}"`,
        `${metaPath}/${key}`
      );
    }
  }

  const out: PropertyMetadata = {};

  if ('primaryKey' in raw) {
    if (typeof raw.primaryKey !== 'boolean') {
      throw new MetadataValidationError(
        '"primaryKey" must be a boolean',
        `${metaPath}/primaryKey`
      );
    }
    out.primaryKey = raw.primaryKey;
  }

  if ('unique' in raw) {
    if (typeof raw.unique !== 'boolean') {
      throw new MetadataValidationError('"unique" must be a boolean', `${metaPath}/unique`);
    }
    out.unique = raw.unique;
  }

  if ('dbType' in raw) {
    if (typeof raw.dbType !== 'string' || !raw.dbType.trim()) {
      throw new MetadataValidationError('"dbType" must be a non-empty string', `${metaPath}/dbType`);
    }
    out.dbType = raw.dbType.trim();
  }

  if ('relationship' in raw) {
    if (
      typeof raw.relationship !== 'string' ||
      !VALID_RELATIONSHIPS.has(raw.relationship as RelationshipKind)
    ) {
      throw new MetadataValidationError(
        `"relationship" must be one of: ${Array.from(VALID_RELATIONSHIPS).join(', ')}`,
        `${metaPath}/relationship`
      );
    }
    out.relationship = raw.relationship as RelationshipKind;
  }

  if ('cascadeDelete' in raw) {
    if (typeof raw.cascadeDelete !== 'boolean') {
      throw new MetadataValidationError(
        '"cascadeDelete" must be a boolean',
        `${metaPath}/cascadeDelete`
      );
    }
    out.cascadeDelete = raw.cascadeDelete;
  }

  if ('ownership' in raw) {
    if (typeof raw.ownership !== 'boolean') {
      throw new MetadataValidationError('"ownership" must be a boolean', `${metaPath}/ownership`);
    }
    out.ownership = raw.ownership;
  }

  return Object.keys(out).length > 0 ? out : undefined;
}
