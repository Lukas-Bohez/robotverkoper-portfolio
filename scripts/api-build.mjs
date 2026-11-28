// The seller API runs from its compiled `dist`: `nest start` compiles the whole project first and takes
// one to two minutes on a laptop, longer than the demo launcher waits before it gives up. So the demo
// starts `node dist/main.js` (npm run start:prod) and this script builds dist once — and again when a
// source file changed since the last build.
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const lukas = join(dirname(fileURLToPath(import.meta.url)), '..')
const api = join(lukas, 'seller-api')
const built = join(api, 'dist', 'main.js')

function newest(directory) {
  let latest = 0
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) latest = Math.max(latest, newest(path))
    else latest = Math.max(latest, statSync(path).mtimeMs)
  }
  return latest
}

function stale() {
  if (!existsSync(built)) return true
  const since = statSync(built).mtimeMs
  for (const file of ['package.json', 'tsconfig.json', 'nest-cli.json']) {
    const path = join(api, file)
    if (existsSync(path) && statSync(path).mtimeMs > since) return true
  }
  return newest(join(api, 'src')) > since
}

// Returns true when it built, false when the build was already up to date.
export function ensureApiBuild() {
  if (!stale()) return false
  console.log('[api] seller-api bouwen (een halve minuut, daarna start hij in een paar seconden)…')
  const result = spawnSync('npm', ['run', 'build'], { cwd: api, stdio: 'inherit', shell: true })
  if (result.status !== 0 || !existsSync(built)) {
    console.error('[api] bouwen mislukt: de verkopers-API kan niet starten (zie de fout hierboven).')
    process.exit(result.status || 1)
  }
  return true
}
