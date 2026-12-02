import { cpSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const output = resolve(root, 'dist')
const files = [
  'index.html',
  'app.js',
  'style.css',
  'Budget.css',
  'manifest.webmanifest',
  'sw.js',
]

rmSync(output, { recursive: true, force: true })
mkdirSync(output, { recursive: true })

for (const file of files) {
  cpSync(resolve(root, file), resolve(output, file))
}

cpSync(resolve(root, 'icons'), resolve(output, 'icons'), { recursive: true })
console.log(`Built GitHub Pages site in ${output}`)
