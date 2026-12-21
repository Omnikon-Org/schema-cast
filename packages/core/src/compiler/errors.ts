export class SchemaCastError extends Error {
  public readonly path: string;

  constructor(message: string, path: string = '#') {
    super(path && path !== '#' ? `${message} (at ${path})` : message);
    this.name = new.target.name;
    this.path = path;
  }
}

export interface ValidationIssue {
  path: string;
  message: string;
  keyword?: string;
}

export class SchemaValidationError extends SchemaCastError {
  public readonly issues: ValidationIssue[];

  constructor(message: string, issues: ValidationIssue[] = [], path: string = '#') {
    const details =
      issues.length > 0
        ? `: ${issues.map((i) => `${i.path || '#'} ${i.message}`).join('; ')}`
        : '';
    super(`${message}${details}`, path);
    this.issues = issues;
  }
}

export class UnsupportedKeywordError extends SchemaCastError {
  public readonly keyword: string;

  constructor(keyword: string, path: string = '#') {
    super(`Unsupported JSON Schema keyword "${keyword}"`, path);
    this.keyword = keyword;
  }
}

export class RefResolutionError extends SchemaCastError {
  public readonly ref: string;

  constructor(ref: string, reason: string, path: string = '#') {
    super(`Failed to resolve $ref "${ref}": ${reason}`, path);
    this.ref = ref;
  }
}

export class MetadataValidationError extends SchemaCastError {
  constructor(message: string, path: string = '#') {
    super(`Invalid x-schema-cast metadata: ${message}`, path);
  }
}
