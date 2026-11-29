import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  // The client surfaces are TSX with the automatic JSX runtime, as build.mjs compiles them.
  esbuild: { jsx: 'automatic' },
  resolve: {
    alias: {
      // The host provides its UI primitives at runtime; component tests get a plain-DOM stand-in.
      '@deepseek-ai/dsh-client-ui-primitives': fileURLToPath(new URL('./test/fixtures/dsh-primitives-stub.tsx', import.meta.url)),
    },
  },
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
  },
})
