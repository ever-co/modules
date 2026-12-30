import { readFile, writeFile } from 'node:fs/promises'
import { build as bundle } from 'esbuild'
import { build as site } from 'vite'
import solid from '@solidjs/vite-plugin'

const worker = await bundle({
  metafile: true,
  entryPoints: ['src/worker.ts'],
  outfile: 'dist/index.js',
  format: 'esm',
  platform: 'browser',
  target: 'es2023',
  bundle: true,
  minify: true,
  charset: 'ascii',
  legalComments: 'inline'
})
await site({
  configFile: false,
  plugins: [solid()],
  publicDir: false,
  build: {
    target: 'es2023',
    outDir: 'public',
    license: { fileName: 'licenses.md' },
    emptyOutDir: false,
    rolldownOptions: { output: { entryFileNames: 'app.js', assetFileNames: '[name][extname]' } }
  }
})

// Keep redistribution notices with the built files and check for a changed dependency.
const packages = new Set()
for (const path of Object.keys(worker.metafile.inputs)) {
  const dep = path.split('node_modules/').at(-1)
  if (dep === path) continue
  const name = dep.split('/').slice(0, dep.startsWith('@') ? 2 : 1).join('/')
  const root = path.slice(0, path.length - dep.length) + name
  packages.add(root)
}
const notices = []
for (const path of [...packages].sort()) {
  const manifest = JSON.parse(await readFile(path + '/package.json', 'utf8'))
  const files = manifest.name.startsWith('@ever-co/') ? ['dist/LICENSE', 'dist/NOTICE'] : ['LICENSE']
  notices.push('## ' + manifest.name + ' ' + manifest.version)
  for (const file of files) notices.push((await readFile(path + '/' + file, 'utf8')).trim())
}
await writeFile('public/worker-licenses.md', notices.join('\n\n') + '\n')
