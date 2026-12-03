import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { chmod, copyFile, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

const root = join(import.meta.dirname, '..')
const out = join(root, 'dist', 'release')
const windows = process.platform === 'win32'
const architecture = process.arch
const platform = windows ? 'windows' : 'macos'
if (!(windows && architecture === 'x64') && !(process.platform === 'darwin' && ['arm64', 'x64'].includes(architecture))) {
  throw new Error('Build on Windows x64, macOS Apple Silicon, or macOS Intel.')
}

function run(command, args, { cwd = root, shell = false, env = process.env, capture = false } = {}) {
  const options = { cwd, env, encoding: 'utf8', stdio: capture ? 'pipe' : 'inherit' }
  // Only the fixed npm.cmd and flutter.bat build commands need a Windows shell.
  const result = shell
    ? spawnSync([command, ...args].join(' '), { ...options, shell: true })
    : spawnSync(command, args, options)
  if (result.status !== 0) throw result.error || new Error(`${command} ${args.join(' ')} failed (${result.status})`)
  return result.stdout?.trim()
}

const npm = (args, options) => run(windows ? 'npm.cmd' : 'npm', args, { ...options, shell: windows })
const flutter = (args) => run(windows ? 'flutter.bat' : 'flutter', args, { cwd: join(root, 'simulator'), shell: windows })

async function checksum(file) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

async function nodeRuntime(work, target) {
  const distribution = `node-${process.version}-${windows ? 'win' : 'darwin'}-${architecture}`
  const filename = distribution + (windows ? '.zip' : '.tar.gz')
  const base = `https://nodejs.org/dist/${process.version}`
  const [sums, download] = await Promise.all(['SHASUMS256.txt', filename].map((name) =>
    fetch(`${base}/${name}`, { signal: AbortSignal.timeout(180_000) })))
  if (!sums.ok || !download.ok || !download.body) throw new Error(`Node.js download failed: ${filename}`)
  const expected = (await sums.text()).split('\n').map((line) => line.trim().split(/\s+/))
    .find(([, name]) => name === filename)?.[0]
  const archive = join(work, filename)
  await pipeline(Readable.fromWeb(download.body), createWriteStream(archive))
  if (!expected || await checksum(archive) !== expected) throw new Error(`Node.js checksum failed: ${filename}`)
  run('tar', ['-xf', archive, '-C', work])

  const unpacked = join(work, distribution)
  await mkdir(target)
  await copyFile(join(unpacked, 'LICENSE'), join(target, 'LICENSE.node.txt'))
  const binary = windows ? 'node.exe' : 'node'
  await copyFile(join(unpacked, ...(windows ? [] : ['bin']), binary), join(target, binary))
  await chmod(join(target, binary), 0o755)
}

async function buildWindows(work, bundle, output) {
  const vswhere = join(process.env['ProgramFiles(x86)'], 'Microsoft Visual Studio', 'Installer', 'vswhere.exe')
  const installation = run(vswhere, [
    '-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
    '-property', 'installationPath',
  ], { capture: true })
  const redistVersion = run(vswhere, [
    '-latest', '-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64',
    '-find', 'VC\\Auxiliary\\Build\\Microsoft.VCRedistVersion.default.txt',
  ], { capture: true })
  if (!installation || !redistVersion) throw new Error('Install Visual Studio with Desktop development with C++.')
  const runtime = join(installation, 'VC', 'Redist', 'MSVC', (await readFile(redistVersion, 'utf8')).trim(), 'x64')
  const crt = (await readdir(runtime)).find((name) => /^Microsoft\.VC\d+\.CRT$/.test(name))
  if (!crt) throw new Error('The Visual C++ redistributable files were not found.')
  for (const file of await readdir(join(runtime, crt))) {
    if (file.endsWith('.dll')) await copyFile(join(runtime, crt, file), join(bundle, 'runtime', file))
  }

  const zip = join(work, 'demo.zip')
  run('tar', ['-a', '-cf', zip, '-C', bundle, ...await readdir(bundle)])
  const compiler = join(process.env.WINDIR, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe')
  run(compiler, [
    '/nologo', '/target:winexe', '/platform:x64', '/codepage:65001', '/optimize', `/out:${output}`,
    `/resource:${zip},demo.zip`, '/win32icon:icon.ico', '/r:System.Windows.Forms.dll',
    '/r:System.Drawing.dll', '/r:System.IO.Compression.dll', '/r:System.IO.Compression.FileSystem.dll',
    'PortableLauncher.cs',
  ], { cwd: import.meta.dirname })
}

async function cleanMovedWindowsBuild() {
  const simulator = join(root, 'simulator')
  const cache = await readFile(join(simulator, 'build', 'windows', 'x64', 'CMakeCache.txt'), 'utf8').catch((error) => {
    if (error.code === 'ENOENT') return ''
    throw error
  })
  const source = /^CMAKE_HOME_DIRECTORY:INTERNAL=(.+)$/m.exec(cache)?.[1]?.trim()
  if (source && resolve(source).toLowerCase() !== join(simulator, 'windows').toLowerCase()) {
    // CMake records absolute source paths and cannot reuse a build from a different checkout.
    flutter(['clean'])
  }
}

async function copyRuntime(bundle) {
  // Copy allowlisted files so a developer's settings, data, and credentials never enter the download.
  const components = {
    'demo-launcher': ['portable-demo.mjs'],
    'seller-api': ['dist', 'package.json', 'package-lock.json', '.npmrc'],
    'seller-pwa': ['dist'],
    'platform-simulator': ['package.json', 'src'],
    'hardware/bridge': ['package.json', 'src'],
  }
  for (const [component, files] of Object.entries(components)) {
    await mkdir(join(bundle, component), { recursive: true })
    for (const file of files) {
      await cp(join(root, component, file), join(bundle, component, file), { recursive: true })
    }
  }
  // Install only the locked runtime packages in staging. Copying an existing node_modules could include tools or caches.
  npm(['ci', '--omit=dev', '--no-audit', '--no-fund'], { cwd: join(bundle, 'seller-api') })
}

const bundleName = 'Delivery Robot Demo'
const work = await mkdtemp(join(tmpdir(), 'afsd-build-'))
try {
  await mkdir(out, { recursive: true })
  const bundle = join(work, bundleName)
  await mkdir(bundle)
  await nodeRuntime(work, join(bundle, 'runtime'))

  run(process.execPath, ['scripts/setup.mjs'])
  // The demo ignores local .env files and ships without personal settings or accounts from the build machine.
  const pwaEnv = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('VITE_')))
  pwaEnv.NODE_ENV = 'production'
  npm(['run', 'build:demo', '--prefix', 'seller-pwa'], { env: pwaEnv })
  if (windows) await cleanMovedWindowsBuild()
  flutter(['pub', 'get', '--enforce-lockfile'])
  flutter(['build', windows ? 'windows' : 'macos', '--release', '--no-pub'])

  await copyRuntime(bundle)
  const simulator = join(bundle, 'simulator')
  if (windows) {
    await cp(join(root, 'simulator', 'build', 'windows', 'x64', 'runner', 'Release'), simulator, { recursive: true })
  } else {
    await mkdir(simulator)
    const app = 'Delivery robot.app'
    run('/usr/bin/ditto', [join(root, 'simulator', 'build', 'macos', 'Build', 'Products', 'Release', app), join(simulator, app)])
    const launcher = 'Start Delivery Robot Demo.command'
    await copyFile(join(import.meta.dirname, launcher), join(bundle, launcher))
    await chmod(join(bundle, launcher), 0o755)
  }

  const file = `Delivery-Robot-Demo-${platform}-${architecture}.${windows ? 'exe' : 'zip'}`
  const built = join(work, file)
  if (windows) await buildWindows(work, bundle, built)
  else run('/usr/bin/ditto', ['-c', '-k', '--keepParent', bundle, built])
  await copyFile(built, join(out, file))
  await writeFile(join(out, file + '.sha256'), `${await checksum(built)}  ${file}\n`)
  console.log(join(out, file))
} finally {
  await rm(work, { recursive: true, force: true, maxRetries: 3 })
}
