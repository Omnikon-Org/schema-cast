#!/usr/bin/env node
import { Command } from 'commander';
import { parseTargetsOption, processSchemaFile, processDirectory } from './orchestrator';
import { watchSchemas } from './watcher';
import { loginCommand } from './commands/login';
import { syncCommand } from './commands/sync';
import * as fs from 'fs';
import * as path from 'path';

const program = new Command();

program
  .name('schema-cast')
  .description('Generate TypeScript, Zod, Mongoose, and PostgreSQL from single schema definition.')
  .version('1.0.0');

program
  .command('login')
  .description('Login to schema-cast cloud')
  .action(async () => {
    await loginCommand();
  });

program
  .command('sync')
  .description('Sync local schemas to cloud dashboard')
  .option('-i, --input <path>', 'Input directory containing schemas')
  .action(async (options) => {
    if (!options.input) {
      console.error('Error: --input <path> is required');
      process.exit(1);
    }
    const inputPath = path.resolve(process.cwd(), options.input);
    if (!fs.existsSync(inputPath) || !fs.statSync(inputPath).isDirectory()) {
      console.error(`Error: --input must be a valid directory`);
      process.exit(1);
    }
    await syncCommand(inputPath);
  });

program
  .command('generate')
  .description('Generate code from schema files')
  .option('-i, --input <path>', 'Input schema file or directory')
  .option('-o, --out <path>', 'Output directory (defaults to input directory)')
  .option('-a, --all', 'Process all schema files in the input directory')
  .option('-t, --targets <targets>', 'Comma-separated targets (ts, zod, mongoose, postgres)')
  .action((options) => {
    if (!options.input) {
      console.error('Error: --input <path> is required');
      process.exit(1);
    }

    const inputPath = path.resolve(process.cwd(), options.input);
    const outDir = options.out ? path.resolve(process.cwd(), options.out) : undefined;

    if (!fs.existsSync(inputPath)) {
      console.error(`Error: Path does not exist - ${inputPath}`);
      process.exit(1);
    }

    try {
      const targets = parseTargetsOption(options.targets);
      const stat = fs.statSync(inputPath);
      if (options.all || stat.isDirectory()) {
        if (!stat.isDirectory()) {
          console.error(`Error: --input must be a directory when using --all`);
          process.exit(1);
        }
        processDirectory(inputPath, outDir, targets);
      } else {
        processSchemaFile(inputPath, outDir, targets);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`Error generating code: ${message}`);
      process.exit(1);
    }
  });

program
  .command('watch')
  .description('Watch for schema file changes and regenerate automatically')
  .option('-i, --input <path>', 'Input directory to watch')
  .option('-o, --out <path>', 'Output directory (defaults to input directory)')
  .option('-t, --targets <targets>', 'Comma-separated targets (ts, zod, mongoose, postgres)')
  .action((options) => {
    if (!options.input) {
      console.error('Error: --input <path> is required');
      process.exit(1);
    }
    const inputPath = path.resolve(process.cwd(), options.input);
    const outDir = options.out ? path.resolve(process.cwd(), options.out) : undefined;

    if (!fs.existsSync(inputPath) || !fs.statSync(inputPath).isDirectory()) {
      console.error(`Error: --input must be a valid directory for watching`);
      process.exit(1);
    }

    try {
      const targets = parseTargetsOption(options.targets);
      watchSchemas(inputPath, outDir, targets);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error(`Error starting watch: ${message}`);
      process.exit(1);
    }
  });

program.parse(process.argv);
