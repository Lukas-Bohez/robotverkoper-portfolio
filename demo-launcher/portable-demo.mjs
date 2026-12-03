import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { createReadStream } from 'node:fs'
import { mkdir, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { delimiter, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const root = join(import.meta.dirname, '..')
const pwa = join(root, 'seller-pwa', 'dist')
const windows = process.platform === 'win32'
if (windows) process.env.PATH = join(root, 'runtime') + delimiter + process.env.PATH
const userData = windows
  ? process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
  : join(homedir(), 'Library', 'Application Support')
const data = process.env.AFSD_DEMO_DATA || join(userData, 'Delivery Robot Demo')
const { MongoMemoryServer } = createRequire(join(root, 'seller-api', 'package.json'))('mongodb-memory-server-core')
const ports = { platform: 4100, api: 4200, pwa: 5174, hardware: 4310, mongo: 27028 }
const webUrl = `http://localhost:${ports.pwa}/`
const local = '127.0.0.1'
const children = new Set()
const stopping = new AbortController()
const stop = () => stopping.abort()
let mongo

// Keep the app shell and service-worker update headers consistent with the nginx demo.
const contentTypes = {
  '.css': 'text/css',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
}

const web = createServer((request, response) => {
  serve(request, response).catch(() => {
    if (response.headersSent) response.destroy()
    else response.writeHead(500).end()
  })
})

async function serve(request, response) {
  if (![`localhost:${ports.pwa}`, `${local}:${ports.pwa}`].includes(request.headers.host)) {
    return response.writeHead(403).end()
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return response.writeHead(405, { Allow: 'GET, HEAD' }).end()
  }
  let pathname
  try {
    pathname = decodeURIComponent(new URL(request.url, webUrl).pathname)
  } catch {
    return response.writeHead(400).end()
  }
  const file = extname(pathname) ? resolve(pwa, '.' + pathname) : join(pwa, 'index.html')
  const fromRoot = relative(pwa, file)
  if (isAbsolute(fromRoot) || fromRoot === '..' || fromRoot.startsWith('..' + sep) || pathname.includes('\0')) {
    return response.writeHead(404).end()
  }
  const info = await stat(file).catch(() => null)
  if (!info?.isFile()) return response.writeHead(404).end()

  response.writeHead(200, {
    'Content-Type': contentTypes[extname(file)] || 'application/octet-stream',
    'Content-Length': info.size,
    'Cache-Control': pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  })
  if (request.method === 'HEAD') return response.end()
  createReadStream(file).on('error', () => response.destroy()).pipe(response)
}

function listen(server, port) {
  return new Promise((accept, reject) => {
    const onError = (error) => reject(new Error(`Port ${port}: ${error.code || error.message}`))
    server.once('error', onError)
    server.listen(port, local, () => {
      server.removeListener('error', onError)
      accept()
    })
  })
}

async function waitFor(name, url) {
  const deadline = Date.now() + 90_000
  while (Date.now() < deadline) {
    stopping.signal.throwIfAborted()
    const signal = AbortSignal.any([stopping.signal, AbortSignal.timeout(2000)])
    const response = await fetch(url, { signal }).catch(() => null)
    if (response?.ok) return
    await delay(500, undefined, { signal: stopping.signal })
  }
  throw new Error(`${name}: ${url} did not respond`)
}

function start(name, executable, args, { cwd, env = {}, required = false } = {}) {
  const child = spawn(executable, args, {
    cwd,
    env: { ...process.env, ...env, BIND_HOST: local, NODE_ENV: 'development', NODE_OPTIONS: '' },
    stdio: ['ignore', 'inherit', 'inherit'],
    windowsHide: true,
  })
  children.add(child)
  child.once('error', (error) => {
    console.error(`${name}: ${error.message}`)
    if (required) stopping.abort(error)
  })
  child.once('close', (code) => {
    children.delete(child)
    if (required && !stopping.signal.aborted) stopping.abort(new Error(`${name} (exit ${code})`))
  })
  return child
}

async function run() {
  // Reserve the PWA port first. A second launcher must never start another database or touch its data.
  await listen(web, ports.pwa)
  for (const port of [ports.platform, ports.api, ports.mongo, ports.hardware]) {
    const probe = createServer()
    await listen(probe, port)
    await new Promise((accept) => probe.close(accept))
  }

  const dbPath = join(data, 'mongo')
  await mkdir(dbPath, { recursive: true })
  process.env.MONGOMS_DOWNLOAD_DIR ??= join(homedir(), '.cache', 'mongodb-binaries')
  console.log('MongoDB (first launch downloads the database engine if needed)')
  mongo = await MongoMemoryServer.create({
    instance: { ip: local, port: ports.mongo, dbPath, storageEngine: 'wiredTiger', launchTimeout: 60_000 },
  })
  stopping.signal.throwIfAborted()

  const platformUrl = `http://${local}:${ports.platform}`
  const apiUrl = `http://${local}:${ports.api}`
  const node = process.execPath
  start('Platform simulator', node, ['src/main.ts'], {
    cwd: join(root, 'platform-simulator'), required: true,
    env: { PORT: String(ports.platform), STATE_FILE: join(data, 'platform.json'), PLATFORM_TOKEN: 'dev-platform-token' },
  })
  await waitFor('Platform simulator', platformUrl + '/health')
  start('Seller API', node, ['dist/main.js'], {
    cwd: join(root, 'seller-api'), required: true,
    env: {
      PORT: String(ports.api), GRAPHQL_SCHEMA_FILE: 'memory', AUTH_MODE: 'dev', SEED_DEMO: 'true',
      FIREBASE_PROJECT_ID: '', MONGODB_URI: mongo.getUri('seller'), PLATFORM_URL: platformUrl,
      PLATFORM_TOKEN: 'dev-platform-token', ROBOT_API_URL: platformUrl + '/graphql',
      SELLER_ADMIN_EMAILS: 'docent@howest.be', WATCH_ROBOTS: 'true',
    },
  })
  start('ESP32 bridge', node, ['src/main.ts'], {
    cwd: join(root, 'hardware', 'bridge'), env: { HARDWARE_HTTP_PORT: String(ports.hardware) },
  })
  await waitFor('Seller API', apiUrl + '/health')
  await waitFor('Seller PWA', webUrl)

  if (!process.argv.includes('--no-open')) {
    const simulator = windows
      ? join(root, 'simulator', 'bot.exe')
      : join(root, 'simulator', 'Delivery robot.app', 'Contents', 'MacOS', 'Delivery robot')
    await once(start('Robot simulator', simulator, [], { cwd: dirname(simulator) }), 'spawn')
    spawn(windows ? 'explorer.exe' : '/usr/bin/open', [webUrl], { stdio: 'ignore' })
      .once('error', (error) => console.error(`Browser: ${error.message}. Open ${webUrl}`))
  }
  console.log(`DEMO_READY ${webUrl}`)
  await delay(2 ** 31 - 1, undefined, { signal: stopping.signal })
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, stop)
if (process.argv.includes('--launcher')) process.stdin.resume().once('end', stop)

try {
  await run()
} catch (error) {
  const failure = stopping.signal.aborted ? stopping.signal.reason : error
  if (failure?.name !== 'AbortError') {
    console.error(failure?.message || failure)
    process.exitCode = 1
  }
} finally {
  process.stdin.pause()
  web.close()
  web.closeAllConnections()
  for (const child of children) {
    if (!child.pid || child.exitCode !== null) continue
    if (windows) spawnSync('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true })
    else child.kill()
  }
  await mongo?.stop({ doCleanup: false })
}
