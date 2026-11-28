import { Bridge } from './bridge.ts'
import { createBridgeServer } from './server.ts'
import { listPorts, openSerial, pickPort } from './serial.ts'

/**
 * Starts the bridge between the robot simulator and the ESP32 node.
 *
 *   npm start                          finds the ESP32 by itself (or draws a virtual node when there is none)
 *   npm start -- --port=COM5           use this port (Linux: --port=/dev/ttyUSB0)
 *   npm start -- --virtual             never touch a serial port: only the virtual node
 *   npm start -- --ports               list the serial ports and stop
 *
 * Also settable with HARDWARE_PORT, HARDWARE_VIRTUAL=1, HARDWARE_HTTP_PORT (default 4310) and BIND_HOST
 * (default 127.0.0.1: only this computer; 0.0.0.0 lets a robot app on a phone reach it).
 */
const args = process.argv.slice(2)
const option = (name: string): string | undefined => args.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3)

if (args.includes('--ports')) {
  const ports = listPorts()
  console.log(ports.length ? ports.map((item) => `${item.port}  ${item.name}`.trim()).join('\n') : 'Geen seriële poorten gevonden')
  process.exit(0)
}

const forcedPort = option('port') ?? (process.env.HARDWARE_PORT?.trim() || undefined)
const virtualOnly = args.includes('--virtual') || process.env.HARDWARE_VIRTUAL === '1'
const httpPort = Number(process.env.HARDWARE_HTTP_PORT ?? 4310)
const host = process.env.BIND_HOST ?? '127.0.0.1'

const bridge = new Bridge({
  virtual: true,
  open: async () => {
    if (virtualOnly) return null
    const port = forcedPort ?? pickPort(listPorts())?.port
    return port ? openSerial(port) : null
  },
})

const server = createBridgeServer(bridge)
server.on('error', (error: NodeJS.ErrnoException) => {
  console.error(
    error.code === 'EADDRINUSE'
      ? `Poort ${httpPort} is al in gebruik: draait de brug al? (HARDWARE_HTTP_PORT kiest een andere poort)`
      : error.message,
  )
  process.exit(1)
})
server.listen(httpPort, host, () => {
  console.log(`Hardware-brug op http://${host}:${httpPort}  (${virtualOnly ? 'alleen virtueel' : forcedPort ? `poort ${forcedPort}` : 'zoekt zelf een ESP32'})`)
})

let last = ''
bridge.onChange(() => {
  const status = bridge.status()
  const line = `${status.mode} ${status.connected ? 'verbonden' : 'niet verbonden'} ${status.port ?? ''}: ${status.detail}`
  if (line !== last) console.log(line)
  last = line
})
await bridge.tick()
const timer = setInterval(() => void bridge.tick(), 1000)

function stop(): void {
  clearInterval(timer)
  bridge.close()
  server.close()
  process.exit(0)
}
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
