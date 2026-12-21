import Ajv2020 from 'ajv/dist/2020.js';
import { SchemaValidationError, ValidationIssue } from './errors';

const ajv2020 = new Ajv2020({
  strict: false,
  allErrors: true,
  validateFormats: false,
});

export interface SchemaDocumentValidationResult {
  valid: boolean;
  issues: ValidationIssue[];
}

/**
 * Validates a JSON Schema Draft 2020-12 document against the Draft 2020-12 meta-schema.
 * Note: This validates the schema document structure itself, not runtime data payloads.
 */
export function validateJsonSchemaDocument(schema: unknown): SchemaDocumentValidationResult {
  if (typeof schema !== 'object' || schema === null || Array.isArray(schema)) {
    return {
      valid: false,
      issues: [{ path: '#', message: 'Schema document must be a JSON object' }],
    };
  }

  const valid = ajv2020.validateSchema(schema);
  if (valid === true) {
    return { valid: true, issues: [] };
  }

  const issues: ValidationIssue[] = (ajv2020.errors ?? []).map((err) => ({
    path: err.instancePath ? `#${err.instancePath}` : '#',
    message: err.message ?? 'Invalid JSON Schema keyword',
    keyword: err.keyword,
  }));

  return { valid: false, issues };
}

export function assertValidJsonSchemaDocument(schema: unknown, contextPath: string = '#'): void {
  const result = validateJsonSchemaDocument(schema);
  if (!result.valid) {
    throw new SchemaValidationError(
      'Invalid JSON Schema Draft 2020-12 document',
      result.issues,
      contextPath
    );
  }
}
