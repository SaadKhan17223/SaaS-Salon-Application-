import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Nest reads decorator metadata, which esbuild does not emit.
  plugins: [swc.vite({ module: { type: 'es6' }, jsc: { parser: { syntax: 'typescript', decorators: true }, transform: { legacyDecorator: true, decoratorMetadata: true } } })],
  test: { fileParallelism: false, testTimeout: 30_000, hookTimeout: 60_000, globalSetup: './test/global-setup.ts' },
});
