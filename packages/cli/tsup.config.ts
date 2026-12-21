import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/cli.ts', 'src/index.ts'],
  format: ['cjs', 'esm'],
  dts: true,
  tsconfig: 'tsconfig.json',
  noExternal: ['schema-cast-core'],
  splitting: false,
  sourcemap: true,
  clean: true,
});
