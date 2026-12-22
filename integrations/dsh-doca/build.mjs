import { readFileSync } from 'node:fs'
import { build } from 'esbuild'

// DSH loads the client as a single CJS file registered via the module loader.
// Everything NOT listed in `external` is inlined — a require() the browser
// module table cannot answer is a loud runtime throw. The seed table is the
// DSH web shell's PLATFORM_MODULES; assert against it when targeting a new
// DSH release (packages/client/web/src/platform.ts).
const SEED_EXTERNALS = [
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  '@deepseek-ai/cordis',
  'zod',
  '@tanstack/react-virtual',
  '@deepseek-ai/dsh-client-store',
  '@deepseek-ai/dsh-client-ui-slots',
  '@deepseek-ai/dsh-client-ui-primitives',
  '@deepseek-ai/dsh-client-ui-dockkit',
]

const pkg = JSON.parse(readFileSync('./package.json', 'utf8'))
const declared = pkg.dsh?.client?.external ?? []
const external = [...SEED_EXTERNALS, ...declared]
const id = pkg.name

await build({
  entryPoints: ['client/index.ts'],
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: 'es2024',
  jsx: 'automatic',
  outfile: 'lib/client.js',
  sourcemap: true,
  minify: false,
  legalComments: 'none',
  external,
  define: {
    'process.env.NODE_ENV': '"production"',
    'process.env': '{}',
  },
  banner: {
    js: `window.__ModuleLoader__.load({ id: ${JSON.stringify(id)}, factory: (require) => {
var module = { exports: {} }; var exports = module.exports;`,
  },
  footer: {
    js: `
return module.exports; } });`,
  },
})
