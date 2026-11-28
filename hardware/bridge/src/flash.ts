/**
 * Puts the firmware (hardware/esp32-node) on the ESP32 with PlatformIO. The demo launcher does this every time it starts,
 * so the board never runs an old program or a foreign one (that is why the LED, the buzzer and the sensor "did not work").
 * It never stops a demo: no PlatformIO, no board, a bridge that already holds the port, or a failed upload all end with
 * a clear line, and the demo goes on with the firmware that is on the board.
 *
 *   npm run flash            (in Lukas/)     FLASH=off skips it, ESP32_PORT=COM5 chooses the port, PIO=... the pio program
 *
 * Exit code: 0 = flashed, 3 = skipped (and why), 1 = the upload failed.
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { connect } from 'node:net'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const EXIT_FLASHED = 0
export const EXIT_FAILED = 1
export const EXIT_SKIPPED = 3

/** A serial device as `pio device list --json-output` tells it */
export interface SerialDevice {
  port: string
  description?: string
  hwid?: string
}

/** The USB-serial chips that ESP32 boards carry: CP210x, CH340/CH9102, FTDI, and the USB of the chip itself (Espressif) */
const BOARD_CHIPS = /VID:PID=(10C4:EA60|1A86:7523|1A86:55D4|1A86:5523|0403:6001|0403:6015|303A:[0-9A-F]{4})/i
const BOARD_NAMES = /CP210|CH340|CH910|USB-SERIAL|Silicon Labs|Espressif/i

/** The ports that look like an ESP32 board: not the Bluetooth serial ports, nor a port that nothing is plugged into */
export function candidatePorts(devices: readonly SerialDevice[]): string[] {
  return devices
    .filter(device => !/BTHENUM/i.test(device.hwid ?? ''))
    .filter(device => BOARD_CHIPS.test(device.hwid ?? '') || BOARD_NAMES.test(device.description ?? ''))
    .map(device => device.port)
}

/** The lines of the upload that are worth showing: the rest (hundreds of "Compiling" and "Writing at" lines) is noise */
export function worthShowing(line: string): boolean {
  if (/^Writing at 0x[0-9a-f]+ .*\b100\.0%/i.test(line)) return true
  if (/^(Compiling|Archiving|Indexing|Linking|Building|Generating|Creating|Merged|Reading|Scanning|Dependency|LDF|Found|Converting|\||Verbose|Looking for|Package Manager|CONFIGURATION|PLATFORM|HARDWARE|DEBUG|PACKAGES|Writing at)/i.test(line)) return false
  return /\S/.test(line)
}

/** Where PlatformIO is: PIO, the PATH, or the folder where VS Code installs it */
export function findPio(
  env: NodeJS.ProcessEnv = process.env,
  exists: (path: string) => boolean = existsSync,
  onPath: () => string | null = whichPio,
  home: string = homedir(),
  windows: boolean = process.platform === 'win32',
): string | null {
  if (env.PIO && exists(env.PIO)) return env.PIO
  const found = onPath()
  if (found) return found
  const own = windows ? join(home, '.platformio', 'penv', 'Scripts', 'pio.exe') : join(home, '.platformio', 'penv', 'bin', 'pio')
  return exists(own) ? own : null
}

function whichPio(): string | null {
  const result = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['pio'], { encoding: 'utf8' })
  const first = result.status === 0 ? result.stdout.split(/\r?\n/).find(line => line.trim() !== '') : undefined
  return first?.trim() || null
}

/** Whether something already listens on this port of this computer (the bridge holds the COM port of the board) */
function portInUse(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const socket = connect({ port, host: '127.0.0.1' })
    socket.once('connect', () => {
      socket.destroy()
      resolve(true)
    })
    socket.once('error', () => resolve(false))
    socket.setTimeout(800, () => {
      socket.destroy()
      resolve(false)
    })
  })
}

const say = (text: string): void => console.log(`[esp32] ${text}`)

/** Flash the board. Returns the exit code (see the top of the file). */
export async function flash(env: NodeJS.ProcessEnv = process.env): Promise<number> {
  if ((env.FLASH ?? 'on').toLowerCase() === 'off') {
    say('Flashen staat uit (FLASH=off).')
    return EXIT_SKIPPED
  }
  const pio = findPio(env)
  if (!pio) {
    say('PlatformIO niet gevonden: de ESP32 wordt niet geflasht. Installeer PlatformIO (VS Code) of flash esp32-node.ino met de Arduino IDE.')
    return EXIT_SKIPPED
  }
  if (await portInUse(Number(env.HARDWARE_PORT) || 4310)) {
    say('De hardware-brug draait al en houdt de poort van de ESP32 vast: niet geflasht. Stop hem eerst en start de demo opnieuw.')
    return EXIT_SKIPPED
  }

  let port = env.ESP32_PORT?.trim() ?? ''
  if (!port) {
    const listed = spawnSync(pio, ['device', 'list', '--json-output'], { encoding: 'utf8', timeout: 60_000 })
    let devices: SerialDevice[] = []
    try {
      devices = JSON.parse(listed.stdout) as SerialDevice[]
    } catch {
      say('De lijst van poorten kon niet worden gelezen.')
    }
    const ports = candidatePorts(devices)
    if (ports.length === 0) {
      say('Geen ESP32 aangesloten (geen USB-poort van een bordje gevonden): niet geflasht.')
      return EXIT_SKIPPED
    }
    port = ports[0]!
    if (ports.length > 1) say(`Meer dan één bordje (${ports.join(', ')}): ik neem ${port}. Kies er een met ESP32_PORT.`)
  }

  const project = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
  say(`De firmware op de ESP32 zetten via ${port} (de eerste keer duurt dit een minuut of twee)…`)
  const code = await new Promise<number>(resolve => {
    const child = spawn(pio, ['run', '-d', project, '-t', 'upload', '--upload-port', port], { stdio: ['ignore', 'pipe', 'pipe'] })
    const timer = setTimeout(() => {
      say('Het flashen duurt te lang: gestopt.')
      child.kill()
    }, 4 * 60_000)
    let buffer = ''
    const onData = (chunk: Buffer): void => {
      buffer += chunk.toString('utf8')
      const lines = buffer.split(/\r\n|\n|\r/)
      buffer = lines.pop() ?? ''
      for (const line of lines) if (worthShowing(line)) console.log(`[esp32] ${line}`)
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.once('error', error => {
      say(`PlatformIO kon niet starten: ${error.message}`)
      resolve(1)
    })
    child.once('close', exit => {
      clearTimeout(timer)
      resolve(exit ?? 1)
    })
  })
  if (code === 0) {
    say('Klaar: de firmware staat op de ESP32.')
    return EXIT_FLASHED
  }
  say('Flashen mislukt (zie hierboven). De demo draait verder met de firmware die op de ESP32 staat. Houd BOOT ingedrukt tijdens "Connecting…" en sluit andere programma\'s die de poort gebruiken (Serial Monitor).')
  return EXIT_FAILED
}
