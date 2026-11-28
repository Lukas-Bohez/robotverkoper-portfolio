import { execFileSync, spawn } from 'node:child_process'
import { createReadStream, createWriteStream, existsSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LineSplitter } from './protocol.ts'
import type { NodeLink } from './node-link.ts'

/**
 * The USB cable to the ESP32, without any package.
 *   Windows       the .NET class SerialPort, through a small PowerShell script (serial.ps1) that the bridge talks to
 *   Linux, macOS  `stty` sets the speed, after that the port is a file that is read and written
 * The ESP32 boards use a CP210x, CH340 or the chip's own USB: on Windows a driver has to be installed once.
 */
export const BAUD = 115200

const here = dirname(fileURLToPath(import.meta.url))

/** Chips and names of the USB-serial parts that ESP32 boards use: the port to prefer when there are several */
const LIKELY = /CP210|CH340|CH341|CH910|Silicon Labs|USB-SERIAL|USB Serial|ESP32|wch|SLAB|ttyUSB|ttyACM/i

export interface PortInfo {
  /** "COM5" or "/dev/ttyUSB0" */
  port: string
  /** What Windows calls the device; empty on Linux and macOS */
  name: string
}

/** The COM ports in the output of `Get-CimInstance Win32_PnPEntity`: one name per line, "... (COM5)" */
export function parseWindowsPorts(output: string): PortInfo[] {
  const ports: PortInfo[] = []
  for (const line of output.split(/\r?\n/)) {
    const match = /\((COM\d+)\)\s*$/.exec(line.trim())
    if (match?.[1]) ports.push({ port: match[1], name: line.trim().replace(/\s*\(COM\d+\)\s*$/, '') })
  }
  return ports
}

/** The port to use: the one that looks like an ESP32 board, or the only one; null when there is none or it is unclear */
export function pickPort(all: PortInfo[]): PortInfo | null {
  // Bluetooth ports ("Standard Serial over Bluetooth link") are no cable, and opening one can hang for a long time
  const ports = all.filter((item) => !/Bluetooth/i.test(item.name))
  if (ports.length === 0) return null
  const likely = ports.filter((item) => LIKELY.test(`${item.name} ${item.port}`))
  if (likely.length === 1) return likely[0] ?? null
  if (likely.length === 0 && ports.length === 1) return ports[0] ?? null
  return null
}

export function listPorts(): PortInfo[] {
  if (process.platform === 'win32') {
    try {
      const output = execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          "Get-CimInstance Win32_PnPEntity | Where-Object { $_.Name -match '\\(COM\\d+\\)' } | ForEach-Object { $_.Name }",
        ],
        { encoding: 'utf8', timeout: 15_000, windowsHide: true },
      )
      return parseWindowsPorts(output)
    } catch {
      return []
    }
  }
  try {
    return readdirSync('/dev')
      .filter((name) => /^(ttyUSB|ttyACM|cu\.usb|cu\.SLAB|cu\.wch)/.test(name))
      .map((name) => ({ port: `/dev/${name}`, name: '' }))
  } catch {
    return []
  }
}

/** Opens the serial port as a NodeLink. It throws when the port cannot be opened. */
export function openSerial(port: string): NodeLink {
  return process.platform === 'win32' ? openWindows(port) : openPosix(port)
}

function openWindows(port: string): NodeLink {
  const script = join(here, 'serial.ps1')
  if (!existsSync(script)) throw new Error(`serial.ps1 ontbreekt naast de brug (${script})`)
  const child = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, '-Port', port, '-Baud', String(BAUD)],
    { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true },
  )
  return fromChild(port, child)
}

function fromChild(port: string, child: ReturnType<typeof spawn>): NodeLink {
  const lineHandlers: Array<(line: string) => void> = []
  const closeHandlers: Array<(reason: string) => void> = []
  const splitter = new LineSplitter()
  let reason = ''
  let closed = false
  child.stdout?.setEncoding('utf8')
  child.stdout?.on('data', (chunk: string) => {
    for (const line of splitter.push(chunk)) for (const handler of lineHandlers) handler(line)
  })
  child.stderr?.setEncoding('utf8')
  child.stderr?.on('data', (chunk: string) => {
    reason += chunk
  })
  const finish = (text: string) => {
    if (closed) return
    closed = true
    for (const handler of closeHandlers) handler(text.trim() || 'de seriële verbinding is gesloten')
  }
  child.on('error', (error) => finish(error.message))
  child.on('close', () => finish(reason))
  child.stdin?.on('error', () => finish(reason))
  return {
    description: port,
    send: (line) => {
      if (!closed) child.stdin?.write(`${line}\n`)
    },
    onLine: (handler) => lineHandlers.push(handler),
    onClose: (handler) => closeHandlers.push(handler),
    close: () => {
      child.stdin?.end()
      setTimeout(() => child.kill(), 500).unref()
    },
  }
}

function openPosix(port: string): NodeLink {
  // -hupcl: do not drop the line when closing; raw: no editing of the bytes; -echo: do not send our own words back
  const flag = process.platform === 'darwin' ? '-f' : '-F'
  execFileSync('stty', [flag, port, String(BAUD), 'raw', '-echo', '-hupcl', 'cs8', '-cstopb', '-parenb'], { timeout: 5000 })
  const input = createReadStream(port, { encoding: 'utf8' })
  const output = createWriteStream(port)
  const lineHandlers: Array<(line: string) => void> = []
  const closeHandlers: Array<(reason: string) => void> = []
  const splitter = new LineSplitter()
  let closed = false
  const finish = (text: string) => {
    if (closed) return
    closed = true
    for (const handler of closeHandlers) handler(text)
  }
  input.on('data', (chunk) => {
    for (const line of splitter.push(String(chunk))) for (const handler of lineHandlers) handler(line)
  })
  input.on('error', (error) => finish(error.message))
  input.on('close', () => finish('de seriële verbinding is gesloten'))
  output.on('error', (error) => finish(error.message))
  return {
    description: port,
    send: (line) => {
      if (!closed) output.write(`${line}\n`)
    },
    onLine: (handler) => lineHandlers.push(handler),
    onClose: (handler) => closeHandlers.push(handler),
    close: () => {
      input.destroy()
      output.end()
    },
  }
}
