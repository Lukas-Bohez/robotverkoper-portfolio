// Starts the whole project:
//   mongodb            (27028) our own database (MongoDB, no Docker needed; the data lives in your home folder)
//   platform-simulator (4100)  plays the platform of the companies, with made-up data
//   seller-api         (4200)  our own API (NestJS + GraphQL + MongoDB), started from its compiled dist
//   seller-pwa         (5174)  the website for the sellers of the robots
//   hardware-brug      (4310)  the bridge to the ESP32 node (LED, buzzer, button); without an ESP32 it draws a virtual node.
//                              Optional: HARDWARE=off leaves it out. The robot simulator (Flutter) finds it by itself.
// With PLATFORM_URL set (a platform that speaks CONTRACT.md, plus PLATFORM_TOKEN) the simulator is not started and the
// seller API reads the companies of that platform instead. Stops everything when one of them stops or on Ctrl+C.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { connect } from 'node:net'
import { ensureApiBuild } from './api-build.mjs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const lukas = join(dirname(fileURLToPath(import.meta.url)), '..')
const PORTS = { mongo: 27028, simulator: 4100, api: 4200, pwa: 5174 }
/** The bridge to the ESP32 node (hardware/): optional, it never stops the rest */
const HARDWARE_PORT = 4310
const WITH_HARDWARE = (process.env.HARDWARE ?? 'on').toLowerCase() !== 'off'
/** A real platform can be plugged in; without it the platform simulator plays the platform */
const EXTERNAL_PLATFORM = process.env.PLATFORM_URL?.trim() || ''
/** Who is superadmin of the seller panel in the demo: the teacher's account and Lukas. A real deployment sets SELLER_ADMIN_EMAILS. */
const DEMO_ADMINS = 'docent@howest.be,lukas@example.com'

/** The VITE_* values of seller-pwa/.env (only to find out whether Firebase is set up) */
function readDotEnv(path) {
  if (!existsSync(path)) return {}
  const values = {}
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const match = /^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line)
    if (match && !line.trim().startsWith('#')) values[match[1]] = match[2].replace(/^["']|["']$/g, '')
  }
  return values
}

/**
 * A Mapbox token makes the robots follow Mapbox walking routes (else the free OpenStreetMap foot router is used).
 * It is read from MAPBOX_TOKEN, platform-simulator/.env or seller-pwa/.env.
 */
const mapboxToken =
  process.env.VITE_MAPBOX_TOKEN?.trim() ||
  process.env.MAPBOX_TOKEN?.trim() ||
  readDotEnv(join(lukas, 'platform-simulator', '.env')).MAPBOX_TOKEN ||
  readDotEnv(join(lukas, 'seller-pwa', '.env.local')).VITE_MAPBOX_TOKEN?.trim() ||
  readDotEnv(join(lukas, 'seller-pwa', '.env')).VITE_MAPBOX_TOKEN?.trim() ||
  ''

const pwaEnv = readDotEnv(join(lukas, 'seller-pwa', '.env'))
const apiEnv = readDotEnv(join(lukas, 'seller-api', '.env'))
const projectId = process.env.FIREBASE_PROJECT_ID || apiEnv.FIREBASE_PROJECT_ID || pwaEnv.VITE_FIREBASE_projectId || ''
const hasFirebase = Boolean(projectId && pwaEnv.VITE_FIREBASE_apiKey)
// Without Firebase values the demo still works: local "dev" logins, no internet needed
const authMode = process.env.AUTH_MODE || (hasFirebase ? 'firebase' : 'dev')

if (authMode === 'firebase' && !hasFirebase) {
  console.error('AUTH_MODE=firebase vraagt de Firebase-waarden in seller-pwa/.env (zie .env.example).')
  process.exit(1)
}

/** True when something already answers on the port (on IPv4 or IPv6, as `localhost` can be either) */
function portInUse(port) {
  const tryHost = (host) =>
    new Promise((resolve) => {
      const socket = connect({ port, host })
      socket.setTimeout(800)
      socket.once('connect', () => (socket.destroy(), resolve(true)))
      socket.once('timeout', () => (socket.destroy(), resolve(false)))
      socket.once('error', () => resolve(false))
    })
  return Promise.all([tryHost('127.0.0.1'), tryHost('::1')]).then((results) => results.some(Boolean))
}

for (const [name, port] of Object.entries(PORTS)) {
  if (name === 'simulator' && EXTERNAL_PLATFORM) continue
  if (await portInUse(port)) {
    console.error(`Poort ${port} (${name}) is al in gebruik. Stop dat programma en start opnieuw.`)
    process.exit(1)
  }
}

const hardwareFree = WITH_HARDWARE && !(await portInUse(HARDWARE_PORT))
if (WITH_HARDWARE && !hardwareFree) {
  console.log(`[lukas] De hardware-brug draait al op poort ${HARDWARE_PORT}: die wordt gebruikt.`)
}

const platformToken = process.env.PLATFORM_TOKEN || 'dev-platform-token'
const parts = [
  {
    name: 'mongodb',
    cwd: 'seller-api',
    args: ['run', 'db:memory'],
    env: { MONGO_PORT: String(PORTS.mongo) },
    waitForPort: PORTS.mongo,
  },
  ...(EXTERNAL_PLATFORM
    ? []
    : [
        {
          name: 'platform-simulator',
          cwd: 'platform-simulator',
          args: ['start'],
          env: { PORT: String(PORTS.simulator), PLATFORM_TOKEN: platformToken, MAPBOX_TOKEN: mapboxToken },
        },
      ]),
  {
    name: 'seller-api',
    cwd: 'seller-api',
    args: ['run', 'start:prod'],
    env: {
      PORT: String(PORTS.api),
      AUTH_MODE: authMode,
      FIREBASE_PROJECT_ID: projectId,
      MONGODB_URI: process.env.MONGODB_URI || `mongodb://127.0.0.1:${PORTS.mongo}/seller`,
      PLATFORM_URL: EXTERNAL_PLATFORM || `http://127.0.0.1:${PORTS.simulator}`,
      PLATFORM_TOKEN: platformToken,
      SEED_DEMO: process.env.SEED_DEMO ?? 'true',
      SELLER_ADMIN_EMAILS: process.env.SELLER_ADMIN_EMAILS || apiEnv.SELLER_ADMIN_EMAILS || DEMO_ADMINS,
    },
  },
  {
    name: 'seller-pwa',
    cwd: 'seller-pwa',
    args: ['run', 'dev'],
    env: { VITE_API_URL: `http://localhost:${PORTS.api}`, VITE_AUTH_MODE: authMode, VITE_MAPBOX_TOKEN: mapboxToken },
    // Vite and the API both read thousands of files at start; at the same time they slow each other
    // down badly (a cold API took two minutes instead of four seconds). So the website waits for the API.
    waitFor: { port: PORTS.api, seconds: 300 },
  },
  ...(hardwareFree
    ? [
        {
          name: 'hardware-brug',
          cwd: 'hardware/bridge',
          args: ['run', 'start', '--silent'],
          env: { HARDWARE_HTTP_PORT: String(HARDWARE_PORT) },
          // A missing ESP32 or a busy cable is no reason to stop the demo
          optional: true,
        },
      ]
    : []),
]

const children = []
let stopping = false

function killTree(child) {
  if (!child.pid || child.exitCode !== null) return
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
  else child.kill('SIGTERM')
}

function stopAll(code) {
  if (stopping) return
  stopping = true
  children.forEach(killTree)
  setTimeout(() => process.exit(code), 300)
}

function pipeLines(stream, prefix, target) {
  let rest = ''
  stream.setEncoding('utf8')
  stream.on('data', (chunk) => {
    const lines = (rest + chunk).split(/\r?\n/)
    rest = lines.pop() ?? ''
    for (const line of lines) if (line.trim()) target.write(`${prefix} ${line}\n`)
  })
}

console.log(`Demo: ${authMode === 'dev' ? 'lokale demo-logins (geen Firebase nodig)' : `Firebase-project ${projectId}`}`)

// The API starts from dist: make sure it is built and current, otherwise `node dist/main.js` fails
ensureApiBuild()

for (const part of parts) {
  if (stopping) break
  // Some parts read too many files to start together with another one: wait for the other part first
  if (part.waitFor) {
    const seconds = part.waitFor.seconds ?? 300
    const until = Date.now() + seconds * 1000
    while (!stopping && !(await portInUse(part.waitFor.port)) && Date.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, 500))
    }
    if (!stopping && !(await portInUse(part.waitFor.port))) {
      console.error(`[${part.name}] wacht tevergeefs op poort ${part.waitFor.port} (${Math.round(seconds / 60)} minuten).`)
      stopAll(1)
    }
  }
  const child = spawn('npm', part.args, {
    cwd: join(lukas, part.cwd),
    env: { ...process.env, ...part.env },
    shell: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const prefix = `[${part.name}]`
  pipeLines(child.stdout, prefix, process.stdout)
  pipeLines(child.stderr, prefix, process.stderr)
  child.on('exit', (code) => {
    if (stopping) return
    if (part.optional) {
      console.error(`${prefix} is gestopt (code ${code}). De demo draait verder zonder.`)
      return
    }
    console.error(`${prefix} is gestopt (code ${code}). De rest wordt ook gestopt.`)
    stopAll(code || 1)
  })
  children.push(child)
  // The database must answer before the API starts (the first run may download MongoDB once), and the
  // website waits for the API: they read too many files to start at the same moment.
  if (part.waitForPort) {
    const seconds = part.waitSeconds ?? 180
    const until = Date.now() + seconds * 1000
    while (!stopping && !(await portInUse(part.waitForPort)) && Date.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
    if (!stopping && !(await portInUse(part.waitForPort))) {
      console.error(`${prefix} antwoordt niet binnen ${Math.round(seconds / 60)} minuten (internet nodig voor de eerste keer?).`)
      stopAll(1)
    }
  }
}

process.on('SIGINT', () => stopAll(0))
process.on('SIGTERM', () => stopAll(0))

async function reachable(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(2000) })
    return res.status < 500
  } catch {
    return false
  }
}

const checks = [
  ...(EXTERNAL_PLATFORM ? [] : [['platform-simulator', `http://127.0.0.1:${PORTS.simulator}/health`]]),
  ['seller-api', `http://127.0.0.1:${PORTS.api}/health`],
  ['seller-pwa', `http://localhost:${PORTS.pwa}/`],
]
const deadline = Date.now() + 300_000
const ready = new Set()
while (!stopping && ready.size < checks.length && Date.now() < deadline) {
  for (const [name, url] of checks) {
    if (!ready.has(name) && (await reachable(url))) {
      ready.add(name)
      console.log(`[lukas] ${name} draait`)
    }
  }
  await new Promise((resolve) => setTimeout(resolve, 1000))
}
if (ready.size === checks.length) {
  console.log(`\n[lukas] Alles draait. Open http://localhost:${PORTS.pwa}`)
  if (hardwareFree) console.log(`[lukas] ESP32-node (LED, buzzer, knop): http://localhost:${HARDWARE_PORT}`)
  if (authMode === 'dev') console.log('[lukas] Log in met docent@howest.be (elk wachtwoord, dit is de lokale demo)')
} else if (!stopping) {
  console.error('[lukas] Niet alles reageert binnen 5 minuten, zie hierboven wat er misging.')
}
