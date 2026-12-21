import * as fs from 'node:fs';
import * as path from 'node:path';
import * as yaml from 'js-yaml';
import {
  compileJsonSchema,
  generateMongoose,
  generatePostgres,
  generateTypeScript,
  generateZod,
  legacySchemaToGraph,
  RawJsonSchema,
  SchemaDefinition,
  SchemaGraph,
} from '@schema-cast/core';

export type GeneratorTarget = 'ts' | 'zod' | 'mongoose' | 'postgres';

const TARGET_ALIASES: Record<string, GeneratorTarget> = {
  ts: 'ts',
  typescript: 'ts',
  zod: 'zod',
  mongoose: 'mongoose',
  postgres: 'postgres',
  postgresql: 'postgres',
  pg: 'postgres',
  sql: 'postgres',
};

export function parseTargetsOption(raw?: string): GeneratorTarget[] | undefined {
  if (!raw) return undefined;
  const parts = raw
    .split(',')
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);

  if (parts.length === 0) {
    throw new Error('--targets must specify at least one target (ts, zod, mongoose, postgres)');
  }

  const resolved: GeneratorTarget[] = [];
  for (const part of parts) {
    const mapped = TARGET_ALIASES[part];
    if (!mapped) {
      throw new Error(
        `Unknown generator target "${part}". Supported targets: ts, zod, mongoose, postgres`
      );
    }
    if (!resolved.includes(mapped)) {
      resolved.push(mapped);
    }
  }
  return resolved;
}

function isLegacySchema(parsed: unknown): parsed is SchemaDefinition {
  return (
    typeof parsed === 'object' &&
    parsed !== null &&
    !Array.isArray(parsed) &&
    typeof (parsed as any).name === 'string' &&
    Array.isArray((parsed as any).fields)
  );
}

export function processSchemaFile(
  filePath: string,
  outDir: string | undefined,
  targets?: GeneratorTarget[]
) {
  const resolvedPath = path.resolve(filePath);
  const ext = path.extname(resolvedPath).toLowerCase();
  const content = fs.readFileSync(resolvedPath, 'utf-8');
  const parsed = ext === '.yaml' || ext === '.yml' ? yaml.load(content) : JSON.parse(content);

  const baseName = path
    .basename(resolvedPath)
    .replace(/\.schema\.(json|yaml|yml)$/i, '')
    .replace(/\.(json|yaml|yml)$/i, '');

  const dir = outDir || path.dirname(resolvedPath);
  if (fs.existsSync(dir)) {
    if (!fs.statSync(dir).isDirectory()) {
      throw new Error(`Output path is not a directory: ${dir}`);
    }
  } else {
    fs.mkdirSync(dir, { recursive: true });
  }

  let graph: SchemaGraph;
  let legacy: SchemaDefinition | undefined;

  if (isLegacySchema(parsed)) {
    legacy = parsed;
    graph = legacySchemaToGraph(parsed);
  } else {
    graph = compileJsonSchema(parsed as RawJsonSchema, {
      baseDir: path.dirname(resolvedPath),
      fallbackName: baseName,
    });
  }

  const selectedTargets: GeneratorTarget[] = targets ?? ['ts', 'zod', 'mongoose', 'postgres'];

  if (selectedTargets.includes('ts')) {
    fs.writeFileSync(path.join(dir, `${baseName}.types.ts`), generateTypeScript(graph));
  }
  if (selectedTargets.includes('zod')) {
    fs.writeFileSync(path.join(dir, `${baseName}.zod.ts`), generateZod(graph));
  }
  if (selectedTargets.includes('mongoose')) {
    fs.writeFileSync(path.join(dir, `${baseName}.model.ts`), generateMongoose(graph));
  }
  if (selectedTargets.includes('postgres')) {
    fs.writeFileSync(path.join(dir, `${baseName}.sql`), generatePostgres(graph));
  }

  console.log(`Generated outputs for ${baseName} in ${dir}`);
}

export function processDirectory(
  dirPath: string,
  outDir: string | undefined,
  targets?: GeneratorTarget[]
): number {
  let count = 0;
  const files = fs.readdirSync(dirPath);
  for (const file of files) {
    const fullPath = path.join(dirPath, file);
    const stat = fs.statSync(fullPath);
    if (stat.isDirectory()) {
      count += processDirectory(fullPath, outDir, targets);
    } else if (
      file.endsWith('.schema.json') ||
      file.endsWith('.schema.yaml') ||
      file.endsWith('.schema.yml')
    ) {
      processSchemaFile(fullPath, outDir, targets);
      count++;
    }
  }
  if (count === 0) {
    console.warn(`Warning: No *.schema.json, *.schema.yaml, or *.schema.yml files found in ${dirPath}`);
  }
  return count;
}
