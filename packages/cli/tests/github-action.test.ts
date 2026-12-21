import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as yaml from 'js-yaml';

const REPO_ROOT = path.resolve(__dirname, '../../..');
const ACTION_DIR = path.join(REPO_ROOT, '.github/actions/schema-cast');
const RUN_SCRIPT = path.join(ACTION_DIR, 'run.sh');
const CLI_BIN = path.resolve(__dirname, '../dist/cli.js');

function runActionScript(
  envOverrides: Record<string, string>,
  githubOutputPath?: string
): { stdout: string; stderr: string; exitCode: number } {
  try {
    const stdout = execFileSync('bash', [RUN_SCRIPT], {
      encoding: 'utf-8',
      stdio: 'pipe',
      env: {
        ...process.env,
        SCHEMA_CAST_BIN: CLI_BIN,
        ...(githubOutputPath ? { GITHUB_OUTPUT: githubOutputPath } : {}),
        ...envOverrides,
      },
    });
    return { stdout, stderr: '', exitCode: 0 };
  } catch (err: any) {
    return {
      stdout: err.stdout?.toString() || '',
      stderr: err.stderr?.toString() || '',
      exitCode: err.status ?? 1,
    };
  }
}

describe('Schema Cast GitHub Action', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-action-test-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('validates action.yml and workflow examples as valid YAML with expected inputs/outputs', () => {
    const actionYaml = yaml.load(
      fs.readFileSync(path.join(ACTION_DIR, 'action.yml'), 'utf-8')
    ) as any;
    expect(actionYaml.name).toBe('Schema Cast');
    expect(actionYaml.runs.using).toBe('composite');
    expect(actionYaml.inputs['schema-path'].required).toBe(true);
    expect(actionYaml.inputs['output-path'].default).toBe('generated');
    expect(actionYaml.inputs.targets.default).toBe('all');
    expect(actionYaml.outputs['generated-files']).toBeDefined();
    expect(actionYaml.outputs['schema-cast-version']).toBeDefined();

    const wfAll = yaml.load(
      fs.readFileSync(path.join(REPO_ROOT, 'examples/github-actions/schema-cast.yml'), 'utf-8')
    ) as any;
    expect(wfAll.permissions.contents).toBe('read');
    expect(wfAll.jobs.generate.steps.length).toBe(3);

    const wfTsZod = yaml.load(
      fs.readFileSync(
        path.join(REPO_ROOT, 'examples/github-actions/schema-cast-ts-zod.yml'),
        'utf-8'
      )
    ) as any;
    expect(wfTsZod.permissions.contents).toBe('read');
    expect(wfTsZod.jobs['generate-ts-zod'].steps[1].with.targets).toBe('ts,zod');
  });

  it('1 & 3 & 9: generates all 4 targets for a single JSON Schema and writes GITHUB_OUTPUT', () => {
    const outDir = path.join(tmpDir, 'out');
    const ghOutput = path.join(tmpDir, 'github_output.txt');

    const res = runActionScript(
      {
        INPUT_SCHEMA_PATH: path.join(REPO_ROOT, 'example.schema.json'),
        INPUT_OUTPUT_PATH: outDir,
        INPUT_TARGETS: 'all',
      },
      ghOutput
    );

    expect(res.exitCode).toBe(0);
    expect(fs.existsSync(path.join(outDir, 'example.types.ts'))).toBe(true);
    expect(fs.existsSync(path.join(outDir, 'example.zod.ts'))).toBe(true);
    expect(fs.existsSync(path.join(outDir, 'example.model.ts'))).toBe(true);
    expect(fs.existsSync(path.join(outDir, 'example.sql'))).toBe(true);

    const outputs = fs.readFileSync(ghOutput, 'utf-8');
    expect(outputs).toContain(`generated-files=${outDir}`);
    expect(outputs).toContain('schema-cast-version=2.0.1');
  });

  it('2: generates outputs for a directory containing multiple schemas', () => {
    const outDir = path.join(tmpDir, 'blog-out');
    const res = runActionScript({
      INPUT_SCHEMA_PATH: path.join(REPO_ROOT, 'examples/blog'),
      INPUT_OUTPUT_PATH: outDir,
      INPUT_TARGETS: 'all',
    });

    expect(res.exitCode).toBe(0);
    expect(fs.existsSync(path.join(outDir, 'user.types.ts'))).toBe(true);
    expect(fs.existsSync(path.join(outDir, 'post.sql'))).toBe(true);
    expect(fs.existsSync(path.join(outDir, 'comment.zod.ts'))).toBe(true);
  });

  it('4: generates only selected targets (ts,zod)', () => {
    const outDir = path.join(tmpDir, 'selected');
    const res = runActionScript({
      INPUT_SCHEMA_PATH: path.join(REPO_ROOT, 'example.schema.json'),
      INPUT_OUTPUT_PATH: outDir,
      INPUT_TARGETS: 'ts, zod',
    });

    expect(res.exitCode).toBe(0);
    expect(fs.existsSync(path.join(outDir, 'example.types.ts'))).toBe(true);
    expect(fs.existsSync(path.join(outDir, 'example.zod.ts'))).toBe(true);
    expect(fs.existsSync(path.join(outDir, 'example.model.ts'))).toBe(false);
    expect(fs.existsSync(path.join(outDir, 'example.sql'))).toBe(false);
  });

  it('5: fails with non-zero exit code on invalid JSON Schema', () => {
    const badSchema = path.join(tmpDir, 'bad.schema.json');
    fs.writeFileSync(
      badSchema,
      JSON.stringify({
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: { bad: { minLength: -1 } },
      })
    );

    const res = runActionScript({
      INPUT_SCHEMA_PATH: badSchema,
      INPUT_OUTPUT_PATH: path.join(tmpDir, 'out'),
      INPUT_TARGETS: 'all',
    });
    expect(res.exitCode).not.toBe(0);
    expect(res.stderr).toContain('Invalid JSON Schema Draft 2020-12 document');
  });

  it('6: fails cleanly when schema-path does not exist', () => {
    const res = runActionScript({
      INPUT_SCHEMA_PATH: path.join(tmpDir, 'missing.schema.json'),
      INPUT_OUTPUT_PATH: path.join(tmpDir, 'out'),
      INPUT_TARGETS: 'all',
    });
    expect(res.exitCode).toBe(1);
    expect(res.stderr).toContain('Schema path does not exist');
  });

  it('7: fails cleanly on invalid target', () => {
    const res = runActionScript({
      INPUT_SCHEMA_PATH: path.join(REPO_ROOT, 'example.schema.json'),
      INPUT_OUTPUT_PATH: path.join(tmpDir, 'out'),
      INPUT_TARGETS: 'ts,invalid_target',
    });
    expect(res.exitCode).toBe(1);
    expect(res.stderr).toContain("Invalid target 'invalid_target'");
  });

  it('8: handles schema-path and output-path containing spaces safely', () => {
    const spacedInDir = path.join(tmpDir, 'my schemas dir');
    const spacedOutDir = path.join(tmpDir, 'my output dir');
    fs.mkdirSync(spacedInDir);
    fs.copyFileSync(
      path.join(REPO_ROOT, 'example.schema.json'),
      path.join(spacedInDir, 'user profile.schema.json')
    );

    const res = runActionScript({
      INPUT_SCHEMA_PATH: path.join(spacedInDir, 'user profile.schema.json'),
      INPUT_OUTPUT_PATH: spacedOutDir,
      INPUT_TARGETS: 'ts,zod',
    });

    expect(res.exitCode).toBe(0);
    expect(fs.existsSync(path.join(spacedOutDir, 'user profile.types.ts'))).toBe(true);
    expect(fs.existsSync(path.join(spacedOutDir, 'user profile.zod.ts'))).toBe(true);
  });

  it('10: fails cleanly when CLI installation/binary is missing', () => {
    const res = runActionScript({
      SCHEMA_CAST_BIN: path.join(tmpDir, 'nonexistent-cli'),
      INPUT_SCHEMA_PATH: path.join(REPO_ROOT, 'example.schema.json'),
      INPUT_OUTPUT_PATH: path.join(tmpDir, 'out'),
      INPUT_TARGETS: 'all',
    });
    expect(res.exitCode).toBe(1);
    expect(res.stderr).toContain('CLI binary is not executable');
  });
});
