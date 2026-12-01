/**
 * Bundle the browser plugin into the DSH client-module factory shape.
 * The host serves `lib/client.js` and the page executes it as a classic script.
 * React stays external: the Web shell already seeds it in the module table.
 */

import { build } from 'esbuild'

const id = '@trench-xinxin/dsh-tool-lens'

await build({
  entryPoints: ['src/client/index.ts'],
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: 'es2022',
  jsx: 'automatic',
  outfile: 'lib/client.js',
  external: ['react', 'react/jsx-runtime', 'react/jsx-dev-runtime'],
  banner: {
    js: `window.__ModuleLoader__.load({ id: ${JSON.stringify(id)}, factory: (require) => {\nvar module = { exports: {} }; var exports = module.exports;`,
  },
  footer: {
    js: 'return module.exports; } });',
  },
  legalComments: 'none',
  logLevel: 'info',
})
