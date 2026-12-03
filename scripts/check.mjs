// Checks the whole project on this computer. GitHub Actions is not used any more: this is the only gate, so run it
// before every commit and every pull request.
//
//   npm run check                 everything (about 5 to 8 minutes the first time)
//   npm run check -- --only=docker-up        build the images, start a clean stack and check its health
//                                 (not part of the normal run, because it takes minutes and needs Docker running)
//   npm run check -- --only=demo             the same clean Docker test followed by the browser suite
//   npm run check -- --only=pkce             real browser login against the local OIDC provider
//   npm run check -- --only=browser          the browser tests of the demo (Playwright): they need `npm run dev` running
//   npm run check:quick           type-check, lint and unit tests only (about 1 minute)
//   npm run check -- --only=pwa,flutter      only these steps
//   npm run check -- --skip=e2e,flutter      everything except these steps
//   npm run check -- --verbose    show the output of every step, not only of a failing one
//   npm run check -- --strict     a step that cannot run (Flutter not installed) counts as a failure
//
// Every step runs, also after a failing one, so one run shows everything that is wrong. The exit code is 1 when
// something failed.
import { spawn, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { findPio } from '../hardware/bridge/src/flash.ts'

const lukas = join(dirname(fileURLToPath(import.meta.url)), '..')
const isWindows = process.platform === 'win32'

const args = process.argv.slice(2)
const flag = (name) => args.includes(`--${name}`)
const list = (name) =>
  (args.find((arg) => arg.startsWith(`--${name}=`)) ?? '')
    .slice(name.length + 3)
    .split(',')
    .filter(Boolean)

const quick = flag('quick')
const verbose = flag('verbose')
const strict = flag('strict')
const only = list('only')
const skip = list('skip')

/** Where Flutter lives: FLUTTER_BIN, the PATH, or the usual folder in the home directory */
function findFlutter() {
  if (process.env.FLUTTER_BIN && existsSync(process.env.FLUTTER_BIN)) return process.env.FLUTTER_BIN
  const lookup = spawnSync(isWindows ? 'where' : 'which', ['flutter'], { encoding: 'utf8' })
  if (lookup.status === 0) return lookup.stdout.split(/\r?\n/).find((line) => line.trim())?.trim() ?? null
  for (const candidate of [join(homedir(), 'flutter', 'bin', isWindows ? 'flutter.bat' : 'flutter')]) {
    if (existsSync(candidate)) return candidate
  }
  return null
}

const npm = (script, dir) => ({ cmd: 'npm', args: ['run', script, '--silent'], cwd: join(lukas, dir) })
const node = (file) => ({ cmd: process.execPath, args: [join(lukas, file)], cwd: lukas })
const demoProject = `ratty-check-${randomUUID().slice(0, 8)}`
const compose = (...args) => ({ cmd: 'docker', args: ['compose', '-p', demoProject, ...args], cwd: lukas })
const demoStart = [
  compose('up', '--build', '--wait', '--wait-timeout', '300', '-d'),
  node('scripts/docker-health.mjs'),
]
const demoCleanup = compose('down', '-v', '--rmi', 'local')
const composePkce = (...args) => compose('-f', 'docker-compose.yml', '-f', 'docker-compose.pkce.yml', ...args)

/**
 * The steps, in the order they run. `slow` ones are left out by --quick. A step with `unavailable` cannot run on this
 * computer (it says why); that is a warning, or a failure with --strict.
 */
const flutter = findFlutter()
const pio = findPio()
const docker = spawnSync('docker', ['--version'], { encoding: 'utf8' }).status === 0
const noDocker = docker ? null : 'Docker niet gevonden (installeer Docker Desktop, of sla deze stap over)'
const STEPS = [
  { id: 'setup', title: 'Pakketten installeren (alleen als nodig)', commands: [node('scripts/setup.mjs')] },
  {
    id: 'types',
    title: 'GraphQL-types genereren (API → seller-types)',
    commands: [npm('generate:graphql', 'seller-api'), npm('generate', 'seller-types')],
  },
  {
    id: 'type-check',
    title: 'Type-check (platform-simulator, API, PWA, hardware-brug, Playwright)',
    commands: [
      npm('type-check', 'platform-simulator'),
      npm('type-check', 'seller-api'),
      npm('type-check', 'seller-pwa'),
      npm('type-check', 'e2e'),
      ...(existsSync(join(lukas, 'hardware', 'bridge', 'package.json')) ? [npm('type-check', 'hardware/bridge')] : []),
    ],
  },
  { id: 'lint', title: 'Lint (API)', commands: [npm('lint', 'seller-api')] },
  {
    id: 'unit',
    title: 'Unit-tests (platform-simulator, API, PWA, hardware-brug)',
    commands: [
      npm('test', 'platform-simulator'),
      npm('test', 'seller-api'),
      npm('test:unit', 'seller-pwa'),
      ...(existsSync(join(lukas, 'hardware', 'bridge', 'package.json')) ? [npm('test', 'hardware/bridge')] : []),
    ],
  },
  { id: 'e2e', title: 'e2e-tests van de API (MongoDB in het geheugen)', slow: true, commands: [npm('test:e2e', 'seller-api')] },
  { id: 'build', title: 'PWA bouwen', slow: true, commands: [npm('build', 'seller-pwa')] },
  {
    id: 'docker',
    title: 'Docker: docker-compose.yml klopt',
    slow: true,
    unavailable: noDocker,
    commands: [{ cmd: 'docker', args: ['compose', 'config', '--quiet'], cwd: lukas }],
  },
  {
    id: 'docker-up',
    title: 'Docker: images bouwen, de stack starten en de health-checks vragen',
    slow: true,
    // Only when asked for with --only=docker-up: it takes minutes and needs Docker to be running
    optIn: true,
    unavailable: noDocker,
    commands: demoStart,
    cleanup: [demoCleanup],
  },
  {
    id: 'demo',
    title: 'Docker-demo met verse seeding, health-checks en browsertests',
    optIn: true,
    unavailable: noDocker,
    commands: [...demoStart, { ...npm('e2e', 'e2e'), extraEnv: { E2E_BUILT_PWA: '1' } }],
    cleanup: [demoCleanup],
  },
  {
    id: 'pkce',
    title: 'Docker-demo: browserlogin met authorization code en PKCE',
    optIn: true,
    unavailable: noDocker,
    commands: [
      composePkce('up', '--build', '--wait', '--wait-timeout', '420', '-d'),
      { ...npm('e2e', 'e2e'), args: ['run', 'e2e', '--silent', '--', 'pkce.spec.ts'], extraEnv: { E2E_PKCE: '1' } },
    ],
    diagnostics: [composePkce('logs', '--tail', '35', 'identity', 'seller-api')],
    cleanup: [composePkce('down', '-v', '--rmi', 'local')],
  },
  {
    id: 'flutter',
    title: 'Robotsimulator (Flutter): analyze + test',
    slow: true,
    unavailable: flutter ? null : 'Flutter niet gevonden (zet FLUTTER_BIN of zet flutter op het PATH)',
    commands: flutter
      ? [
          // De l10n-bestanden van de simulator staan niet in git (zie simulator/.gitignore):
          // analyze en test genereren ze niet zelf, pub get wel
          { cmd: flutter, args: ['pub', 'get'], cwd: join(lukas, 'simulator') },
          { cmd: flutter, args: ['analyze'], cwd: join(lukas, 'simulator') },
          { cmd: flutter, args: ['test'], cwd: join(lukas, 'simulator') },
        ]
      : [],
  },
  {
    id: 'firmware',
    title: 'ESP32-firmware bouwen met PlatformIO',
    slow: true,
    unavailable: pio ? null : 'PlatformIO niet gevonden (installeer PlatformIO of stel PIO in)',
    commands: pio ? [{ cmd: pio, args: ['run'], cwd: join(lukas, 'hardware') }] : [],
  },
  {
    id: 'browser',
    title: 'Browsertests van de demo (Playwright; vraagt `npm run dev` in een ander venster)',
    // Only when asked for with --only=browser: the demo (simulator, API, website, MongoDB) has to be running
    optIn: true,
    commands: [npm('e2e', 'e2e')],
  },
]

/** Runs one command and collects its output */
function run({ cmd, args: commandArgs, cwd, extraEnv }) {
  return new Promise((resolve) => {
    const env = { ...process.env, CI: '1', FORCE_COLOR: '0', ...extraEnv }
    // On Windows npm and flutter are .cmd/.bat files, which need a shell; then a path with a space must be quoted
    const quote = (text) => (/[\s"]/.test(text) ? `"${text.replace(/"/g, '\\"')}"` : text)
    const child = isWindows
      ? spawn([cmd, ...commandArgs].map(quote).join(' '), { cwd, shell: true, env })
      : spawn(cmd, commandArgs, { cwd, env })
    const chunks = []
    const take = (chunk) => {
      chunks.push(chunk)
      if (verbose) process.stdout.write(chunk)
    }
    child.stdout.on('data', take)
    child.stderr.on('data', take)
    child.on('error', (error) => resolve({ code: 1, output: `${Buffer.concat(chunks)}\n${error.message}` }))
    child.on('close', (code) => resolve({ code: code ?? 1, output: Buffer.concat(chunks).toString('utf8') }))
  })
}

const seconds = (ms) => `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`
const chosen = STEPS.filter((step) => {
  if (only.length) return only.includes(step.id)
  if (step.optIn) return false
  if (skip.includes(step.id)) return false
  return !(quick && step.slow)
})

if (chosen.length === 0) {
  console.error(`Geen stappen gekozen. Beschikbaar: ${STEPS.map((step) => step.id).join(', ')}`)
  process.exit(2)
}

console.log(`Het project controleren op deze computer (${chosen.map((step) => step.id).join(', ')})\n`)
if (chosen.some((step) => step.cleanup)) console.log(`Tijdelijk Docker-project: ${demoProject}\n`)
const results = []
for (const step of chosen) {
  if (step.unavailable) {
    const failed = strict
    console.log(`${failed ? '✘' : '–'} ${step.title}: overgeslagen. ${step.unavailable}`)
    results.push({ step, status: failed ? 'failed' : 'skipped', ms: 0 })
    continue
  }
  const started = Date.now()
  process.stdout.write(`… ${step.title}\n`)
  let failedCommand = null
  let failedOutput = ''
  for (const command of step.commands) {
    const { code, output } = await run(command)
    if (code !== 0) {
      failedCommand = `${command.cmd} ${command.args.join(' ')}  (in ${command.cwd.replace(lukas, '.')})`
      failedOutput = output
      break
    }
  }
  if (failedCommand) {
    for (const command of step.diagnostics ?? []) {
      const { output } = await run(command)
      failedOutput += `\n${output}`
    }
  }
  for (const command of step.cleanup ?? []) {
    const { code, output } = await run(command)
    if (code === 0) continue
    const cleanupFailure = `${command.cmd} ${command.args.join(' ')}`
    console.error(`  Opruimen mislukt: ${cleanupFailure}`)
    failedCommand ??= cleanupFailure
    failedOutput += `\n${output}`
  }
  const ms = Date.now() - started
  if (failedCommand) {
    console.log(`✘ ${step.title} (${seconds(ms)})\n  mislukt: ${failedCommand}`)
    if (!verbose) console.log(failedOutput.trim().split(/\r?\n/).slice(-40).map((line) => `  | ${line}`).join('\n'))
    results.push({ step, status: 'failed', ms })
  } else {
    console.log(`✔ ${step.title} (${seconds(ms)})`)
    results.push({ step, status: 'ok', ms })
  }
}

const failed = results.filter((result) => result.status === 'failed')
const skipped = results.filter((result) => result.status === 'skipped')
console.log('\n── Samenvatting ' + '─'.repeat(40))
for (const { step, status, ms } of results) {
  const mark = status === 'ok' ? '✔' : status === 'skipped' ? '–' : '✘'
  console.log(`${mark} ${step.id.padEnd(11)} ${status.padEnd(8)} ${ms ? seconds(ms) : ''}`)
}
if (quick) console.log('\nSnelle controle: e2e, build en Flutter zijn overgeslagen. Draai `npm run check` voor een pull request.')
if (skipped.length) console.log(`Overgeslagen omdat het hier niet kan: ${skipped.map((result) => result.step.id).join(', ')}`)
console.log(failed.length ? `\n${failed.length} stap(pen) mislukt.` : '\nAlles in orde.')
process.exit(failed.length ? 1 : 0)
