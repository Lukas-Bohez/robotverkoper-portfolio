import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { Bridge } from './bridge.ts'
import { isNodeState, type ButtonKind } from './protocol.ts'
import { PAGE } from './page.ts'

const MAX_BODY_BYTES = 8 * 1024

class HttpError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > MAX_BODY_BYTES) throw new HttpError(413, 'De body is te groot')
    chunks.push(chunk as Buffer)
  }
  if (size === 0) return {}
  try {
    const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) return parsed as Record<string, unknown>
  } catch {
    // falls through to the error below
  }
  throw new HttpError(400, 'De body moet een JSON-object zijn')
}

/** The robot app can be a web page on another address (flutter run -d chrome): every answer allows that */
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type',
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    ...CORS,
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  })
  res.end(payload)
}

/**
 * The HTTP side of the bridge, on this computer only (127.0.0.1) unless BIND_HOST says otherwise.
 *
 *   GET  /            the web page: the node drawn (LED, buzzer, button) and what is going on
 *   GET  /status      the same as JSON
 *   GET  /events      the same, live (server-sent events)
 *   POST /mute        {on}: silence the buzzer (true) or let it speak (false);
 *   POST /state       {robot, state}: the robot simulator shows this robot in this state (every second);
 *                     the answer holds the presses of the button since the last time, the latest reading of the
 *                     motion sensor and `jolt`: its hardest jolt since the last time, in g away from 1 g
 *   POST /beep        {count}: beep n times
 *   POST /press       {kind: short|long}: press the button of the virtual node (the web page does this)
 *   POST /zero        the node lies flat now: remember that as the zero point of the motion sensor
 *   POST /imu         {on, hz}: switch the stream of the motion sensor
 *   POST /tilt        {roll, pitch, shake}: tilt and shake the sensor of the virtual node (the web page does this)
 */
export function createBridgeServer(bridge: Bridge): Server {
  return createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, CORS)
        res.end()
        return
      }
      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200, { ...CORS, 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
        res.end(PAGE)
        return
      }
      if (req.method === 'GET' && url.pathname === '/health') return sendJson(res, 200, { ok: true })
      if (req.method === 'GET' && url.pathname === '/status') return sendJson(res, 200, bridge.status())
      if (req.method === 'GET' && url.pathname === '/events') {
        res.writeHead(200, {
          ...CORS,
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-store',
          connection: 'keep-alive',
        })
        const send = () => res.write(`data: ${JSON.stringify(bridge.status())}\n\n`)
        send()
        const off = bridge.onChange(send)
        const keepAlive = setInterval(() => res.write(': ping\n\n'), 15_000)
        req.on('close', () => {
          off()
          clearInterval(keepAlive)
        })
        return
      }
      if (req.method === 'POST' && url.pathname === '/state') {
        const body = await readJson(req)
        if (!isNodeState(body.state)) throw new HttpError(400, 'state is een van: ok, charging, busy, waiting, defect, alarm, override, offline, none')
        const robot = typeof body.robot === 'string' ? body.robot.slice(0, 60) : ''
        bridge.setState(robot, body.state)
        const status = bridge.status()
        return sendJson(res, 200, {
          ok: true,
          connected: status.connected,
          mode: status.mode,
          detail: status.detail,
          capabilities: status.capabilities,
          imu: status.imu,
          jolt: bridge.takeJolt(),
          buttons: bridge.takeButtons(),
        })
      }
      if (req.method === 'POST' && url.pathname === '/beep') {
        const body = await readJson(req)
        bridge.beep(Number(body.count) || 1)
        return sendJson(res, 200, { ok: true })
      }
      if (req.method === 'POST' && url.pathname === '/press') {
        const body = await readJson(req)
        const kind: ButtonKind = body.kind === 'long' ? 'long' : 'short'
        if (!bridge.press(kind)) throw new HttpError(409, 'Er is een echte ESP32: druk op de echte knop')
        return sendJson(res, 200, { ok: true })
      }
      if (req.method === 'POST' && url.pathname === '/mute') {
        const body = await readJson(req)
        bridge.mute(body.on === true)
        return sendJson(res, 200, { ok: true })
      }
      if (req.method === 'POST' && url.pathname === '/zero') {
        bridge.zero()
        return sendJson(res, 200, { ok: true })
      }
      if (req.method === 'POST' && url.pathname === '/imu') {
        const body = await readJson(req)
        bridge.setImu(body.on !== false, Number(body.hz) || 10)
        return sendJson(res, 200, { ok: true })
      }
      if (req.method === 'POST' && url.pathname === '/tilt') {
        const body = await readJson(req)
        if (!bridge.tilt(Number(body.roll) || 0, Number(body.pitch) || 0, Number(body.shake) || 0)) {
          throw new HttpError(409, 'Er is een echte ESP32: kantel de echte sensor')
        }
        return sendJson(res, 200, { ok: true })
      }
      throw new HttpError(404, 'Onbekend adres')
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500
      sendJson(res, status, { ok: false, error: error instanceof Error ? error.message : 'Onbekende fout' })
    }
  })
}
