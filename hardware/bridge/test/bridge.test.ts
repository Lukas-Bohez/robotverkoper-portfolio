import assert from 'node:assert/strict'
import { afterEach, describe, it } from 'node:test'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import { Bridge, IMU_STALE_MS, RETRY_MS, SILENT_MS } from '../src/bridge.ts'
import { VirtualNode, type NodeLink } from '../src/node-link.ts'
import { createBridgeServer } from '../src/server.ts'

/** A node on a cable that we control: it records what the bridge sends and can say things */
class FakeCable implements NodeLink {
  readonly description = 'COM9'
  readonly sent: string[] = []
  closed = false
  private lines: Array<(line: string) => void> = []
  private closers: Array<(reason: string) => void> = []
  send(line: string): void {
    this.sent.push(line)
  }
  onLine(handler: (line: string) => void): void {
    this.lines.push(handler)
  }
  onClose(handler: (reason: string) => void): void {
    this.closers.push(handler)
  }
  close(): void {
    this.closed = true
  }
  say(line: string): void {
    for (const handler of this.lines) handler(line)
  }
  unplug(reason = 'kabel eruit'): void {
    for (const handler of this.closers) handler(reason)
  }
}

function clock(start = 1_000_000) {
  let now = start
  return { now: () => now, advance: (ms: number) => (now += ms) }
}

describe('the bridge with an ESP32', () => {
  it('says hello when the cable is found, and shows the state once the node is ready', async () => {
    const time = clock()
    const cable = new FakeCable()
    const bridge = new Bridge({ open: async () => cable, now: time.now })

    await bridge.tick()
    assert.equal(bridge.status().mode, 'serial')
    assert.equal(bridge.status().connected, false)
    assert.ok(cable.sent.includes('HELLO'))

    cable.say('READY esp32-node 1.0')
    assert.equal(bridge.status().connected, true)
    assert.equal(bridge.status().firmware, 'esp32-node 1.0')
    assert.match(bridge.status().detail, /Verbonden met de ESP32 \(COM9\)/)
  })

  it('sends a new state at once, and repeats it every second as the heartbeat', async () => {
    const time = clock()
    const cable = new FakeCable()
    const bridge = new Bridge({ open: async () => cable, now: time.now })
    await bridge.tick()
    cable.say('READY esp32-node 1.0')
    cable.sent.length = 0

    bridge.setState('Food Robot 1', 'defect')
    assert.deepEqual(cable.sent, ['STATE defect'])

    time.advance(1000)
    await bridge.tick()
    assert.equal(cable.sent.at(-1), 'STATE defect')
    time.advance(1000)
    await bridge.tick()
    assert.equal(cable.sent.at(-1), 'STATE defect')
  })

  it('does not send the same state twice at once', async () => {
    const cable = new FakeCable()
    const bridge = new Bridge({ open: async () => cable })
    await bridge.tick()
    cable.sent.length = 0
    bridge.setState('R', 'ok')
    bridge.setState('R', 'ok')
    assert.deepEqual(cable.sent, ['STATE ok'])
  })

  it('refuses a state it does not know', () => {
    const bridge = new Bridge({ open: async () => null })
    assert.equal(bridge.setState('R', 'purple'), false)
    assert.equal(bridge.status().state, 'none')
  })

  it('tells the node that there is no robot when the simulator goes quiet', async () => {
    const time = clock()
    const cable = new FakeCable()
    const bridge = new Bridge({ open: async () => cable, now: time.now })
    await bridge.tick()
    cable.say('READY esp32-node 1.0')
    bridge.setState('R', 'defect')
    time.advance(SILENT_MS + 1)
    await bridge.tick()
    assert.equal(cable.sent.at(-1), 'STATE none')
    // and as soon as the simulator is back, the state is back
    bridge.setState('R', 'defect')
    time.advance(1000)
    await bridge.tick()
    assert.equal(cable.sent.at(-1), 'STATE defect')
  })

  it('hands over a press of the button once', async () => {
    const cable = new FakeCable()
    const bridge = new Bridge({ open: async () => cable })
    await bridge.tick()
    cable.say('READY esp32-node 1.0')
    cable.say('BUTTON short')
    cable.say('BUTTON long')

    const first = bridge.takeButtons()
    assert.deepEqual(first.map((item) => item.kind), ['short', 'long'])
    assert.deepEqual(first.map((item) => item.id), [1, 2])
    assert.deepEqual(bridge.takeButtons(), [])
    assert.equal(bridge.status().lastButton?.kind, 'long')
  })

  it('does not pile up presses for ever when nobody collects them', async () => {
    const cable = new FakeCable()
    const bridge = new Bridge({ open: async () => cable })
    await bridge.tick()
    for (let i = 0; i < 50; i++) cable.say('BUTTON short')
    assert.equal(bridge.takeButtons().length, 20)
  })

  it('looks again when the cable is pulled out, and says so', async () => {
    const time = clock()
    const first = new FakeCable()
    const second = new FakeCable()
    const cables = [first, second]
    const bridge = new Bridge({ open: async () => cables.shift() ?? null, now: time.now })
    await bridge.tick()
    first.say('READY esp32-node 1.0')

    first.unplug('kabel eruit')
    assert.equal(bridge.status().mode, 'searching')
    assert.equal(bridge.status().connected, false)
    assert.match(bridge.status().detail, /viel weg \(kabel eruit\)/)

    // The next beat finds the cable again, without waiting for the retry time
    time.advance(1000)
    await bridge.tick()
    assert.equal(bridge.status().port, 'COM9')
    second.say('READY esp32-node 1.0')
    assert.equal(bridge.status().connected, true)
  })

  it('shows the state to a node that just started, because it knows nothing yet', async () => {
    const cable = new FakeCable()
    const bridge = new Bridge({ open: async () => cable })
    bridge.setState('R', 'defect')
    await bridge.tick()
    cable.sent.length = 0
    cable.say('READY esp32-node 1.0')
    assert.deepEqual(cable.sent, ['STATE defect'])
  })

  it('says what to do when the port opens but the node never answers', async () => {
    const time = clock()
    const cable = new FakeCable()
    const bridge = new Bridge({ open: async () => cable, now: time.now })
    await bridge.tick()
    time.advance(11_000)
    await bridge.tick()
    assert.match(bridge.status().detail, /antwoordt niet/)
    assert.equal(bridge.status().connected, false)
  })

  it('says why a port cannot be opened', async () => {
    const bridge = new Bridge({
      open: async () => {
        throw new Error('Access to the path is denied')
      },
    })
    await bridge.tick()
    assert.match(bridge.status().detail, /kon niet worden geopend: Access to the path is denied/)
    assert.equal(bridge.status().mode, 'searching')
  })

  it('does not look every second but every few seconds', async () => {
    const time = clock()
    let attempts = 0
    const bridge = new Bridge({
      open: async () => {
        attempts++
        return null
      },
      now: time.now,
    })
    await bridge.tick()
    time.advance(1000)
    await bridge.tick()
    time.advance(1000)
    await bridge.tick()
    assert.equal(attempts, 1)
    time.advance(RETRY_MS)
    await bridge.tick()
    assert.equal(attempts, 2)
  })
})

describe('the bridge without an ESP32', () => {
  it('falls back on the virtual node, which answers like the real one', async () => {
    const bridge = new Bridge({ open: async () => null, virtual: true })
    await bridge.tick()
    assert.equal(bridge.status().mode, 'virtual')
    assert.equal(bridge.status().connected, true)
    assert.match(bridge.status().detail, /Virtuele node/)
  })

  it('can press the button of the virtual node, but not of a real one', async () => {
    const virtual = new Bridge({ open: async () => null, virtual: true })
    await virtual.tick()
    assert.equal(virtual.press('short'), true)
    assert.equal(virtual.takeButtons()[0]?.kind, 'short')

    const cable = new FakeCable()
    const real = new Bridge({ open: async () => cable })
    await real.tick()
    assert.equal(real.press('short'), false)
  })

  it('a short press on the virtual node silences its buzzer', async () => {
    const bridge = new Bridge({ open: async () => null, virtual: true })
    await bridge.tick()
    bridge.setState('R', 'defect')
    assert.equal(bridge.status().muted, false)
    bridge.press('short')
    assert.equal(bridge.status().muted, true)
  })

  it('switches over by itself when an ESP32 is plugged in', async () => {
    const time = clock()
    const cable = new FakeCable()
    let plugged = false
    const bridge = new Bridge({ open: async () => (plugged ? cable : null), virtual: true, now: time.now })
    await bridge.tick()
    assert.equal(bridge.status().mode, 'virtual')

    plugged = true
    time.advance(RETRY_MS)
    await bridge.tick()
    assert.equal(bridge.status().mode, 'serial')
    assert.equal(bridge.status().port, 'COM9')
    cable.say('READY esp32-node 1.0')
    assert.equal(bridge.status().connected, true)
  })

  it('keeps the state it was given when the node changes', async () => {
    const time = clock()
    const cable = new FakeCable()
    let plugged = false
    const bridge = new Bridge({ open: async () => (plugged ? cable : null), virtual: true, now: time.now })
    await bridge.tick()
    bridge.setState('Robot 1', 'defect')
    plugged = true
    time.advance(RETRY_MS)
    await bridge.tick()
    assert.ok(cable.sent.includes('STATE defect'))
  })

  it('a virtual node that is not ready yet is asked again', async () => {
    const node = new VirtualNode(false)
    const heard: string[] = []
    node.onLine((line) => heard.push(line))
    node.send('HELLO')
    assert.deepEqual(heard, ['READY virtual 1 imu'])
  })
})

describe('the motion sensor', () => {
  it('shows the latest reading and what the node can do, and forgets a reading that is old', async () => {
    const time = clock()
    const cable = new FakeCable()
    const bridge = new Bridge({ open: async () => cable, now: time.now })
    await bridge.tick()
    cable.say('READY esp32-node 1.1 imu ble')
    assert.deepEqual(bridge.status().capabilities, ['imu', 'ble'])
    assert.equal(bridge.status().imu, null)

    cable.say('IMU 0.01 -0.02 0.98 1.5 -0.5 0.25 24.8 1.4')
    assert.equal(bridge.status().imu?.tilt, 1.4)
    assert.equal(bridge.status().imu?.az, 0.98)

    time.advance(IMU_STALE_MS + 1)
    assert.equal(bridge.status().imu, null)
  })

  it('does not take a damaged line for a reading', async () => {
    const cable = new FakeCable()
    const bridge = new Bridge({ open: async () => cable })
    await bridge.tick()
    cable.say('IMU 0.01 -0.02')
    assert.equal(bridge.status().imu, null)
  })

  it('tells the node to zero its sensor and to switch the stream', async () => {
    const cable = new FakeCable()
    const bridge = new Bridge({ open: async () => cable })
    await bridge.tick()
    cable.sent.length = 0
    bridge.zero()
    bridge.setImu(true, 20)
    bridge.setImu(false)
    assert.deepEqual(cable.sent, ['ZERO', 'IMU 1 20', 'IMU 0 10'])
  })

  it('silences the buzzer of the node, and says so again to a board that restarted', async () => {
    const cable = new FakeCable()
    const bridge = new Bridge({ open: async () => cable })
    await bridge.tick()
    cable.sent.length = 0
    bridge.mute(true)
    assert.deepEqual(cable.sent, ['MUTE 1'])
    assert.equal(bridge.status().muted, true)

    // The board restarts and says READY again: it forgot, so the bridge tells it
    cable.sent.length = 0
    cable.say('READY esp32-node 1.1 imu ble')
    assert.ok(cable.sent.includes('MUTE 1'))

    bridge.mute(false)
    assert.equal(bridge.status().muted, false)
    cable.sent.length = 0
    cable.say('READY esp32-node 1.1 imu ble')
    assert.ok(!cable.sent.includes('MUTE 1'))
  })

  it('tilts the virtual sensor, but not a real one', async () => {
    const virtual = new Bridge({ open: async () => null, virtual: true })
    await virtual.tick()
    assert.equal(virtual.tilt(90, 0, 0), true)
    assert.equal(virtual.status().imu?.tilt, 90)
    assert.deepEqual(virtual.status().capabilities, ['imu'])

    const cable = new FakeCable()
    const real = new Bridge({ open: async () => cable })
    await real.tick()
    assert.equal(real.tilt(90, 0, 0), false)
  })

  it('remembers the hardest jolt between two questions of the simulator, and hands it over once', async () => {
    const cable = new FakeCable()
    const bridge = new Bridge({ open: async () => cable })
    await bridge.tick()
    assert.equal(bridge.takeJolt(), 0)

    cable.say('IMU 0 0 1 0 0 0 24 0')
    cable.say('IMU 2.5 0 1 0 0 0 24 0') // a kick: |a| is 2.69 g, so 1.69 g away from rest
    cable.say('IMU 0 0 1 0 0 0 24 0')
    assert.equal(bridge.takeJolt(), 1.69)
    assert.equal(bridge.takeJolt(), 0)
  })

  it('counts a drop as a jolt too, and forgets the jolts of a node that was replaced', async () => {
    const cable = new FakeCable()
    const bridge = new Bridge({ open: async () => cable })
    await bridge.tick()
    cable.say('IMU 0 0 0.1 0 0 0 24 0') // free fall: almost no acceleration
    assert.equal(bridge.takeJolt(), 0.9)

    const time = clock()
    const first = new FakeCable()
    const second = new FakeCable()
    const cables = [first, second]
    const replaced = new Bridge({ open: async () => cables.shift() ?? null, now: time.now })
    await replaced.tick()
    first.say('IMU 3 0 1 0 0 0 24 0')
    first.unplug()
    time.advance(1000)
    await replaced.tick() // the second cable is found: a jolt of the first node means nothing for it
    assert.equal(replaced.takeJolt(), 0)
  })

  it('keeps the angles of the virtual sensor within what a sensor can do', async () => {
    const bridge = new Bridge({ open: async () => null, virtual: true })
    await bridge.tick()
    bridge.tilt(500, 500, 99)
    const imu = bridge.status().imu
    assert.ok(imu && imu.tilt <= 180 && imu.ax <= 9)
  })
})

describe('the HTTP side', () => {
  let server: Server | null = null
  afterEach(() => {
    server?.close()
    server = null
  })

  /** Ports that fetch refuses to talk to (it treats them as other protocols); the system may hand one out by chance */
  const BLOCKED = new Set([1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080])

  async function start(bridge: Bridge): Promise<string> {
    for (;;) {
      server = createBridgeServer(bridge)
      await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve))
      const port = (server?.address() as AddressInfo).port
      if (!BLOCKED.has(port) && port > 1024) return `http://127.0.0.1:${port}`
      await new Promise<void>((resolve) => server?.close(() => resolve()))
    }
  }

  const post = (url: string, body: unknown) =>
    fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

  it('takes the state of the robot and hands back the presses of the button', async () => {
    const bridge = new Bridge({ open: async () => null, virtual: true })
    await bridge.tick()
    const base = await start(bridge)

    bridge.press('short')
    const answer = await post(`${base}/state`, { robot: 'Food Robot 1', state: 'defect' })
    assert.equal(answer.status, 200)
    const body = (await answer.json()) as { ok: boolean; connected: boolean; buttons: Array<{ kind: string }> }
    assert.equal(body.ok, true)
    assert.equal(body.connected, true)
    assert.deepEqual(body.buttons.map((item) => item.kind), ['short'])
    assert.equal(bridge.status().state, 'defect')
    assert.equal(bridge.status().robot, 'Food Robot 1')

    // handed over once
    const again = (await (await post(`${base}/state`, { robot: 'Food Robot 1', state: 'defect' })).json()) as { buttons: unknown[] }
    assert.deepEqual(again.buttons, [])
  })

  it('refuses a state that does not exist', async () => {
    const base = await start(new Bridge({ open: async () => null }))
    const answer = await post(`${base}/state`, { robot: 'R', state: 'purple' })
    assert.equal(answer.status, 400)
  })

  it('refuses a body that is not JSON', async () => {
    const base = await start(new Bridge({ open: async () => null }))
    const answer = await fetch(`${base}/state`, { method: 'POST', body: 'rood' })
    assert.equal(answer.status, 400)
  })

  it('answers the status, the page, the health check and a preflight for a web app', async () => {
    const bridge = new Bridge({ open: async () => null, virtual: true })
    await bridge.tick()
    const base = await start(bridge)

    const status = (await (await fetch(`${base}/status`)).json()) as { mode: string; look: { colour: string } }
    assert.equal(status.mode, 'virtual')
    assert.equal(status.look.colour, 'off')

    const page = await fetch(base)
    assert.match(page.headers.get('content-type') ?? '', /text\/html/)
    assert.match(await page.text(), /ESP32-node van de robot/)

    assert.deepEqual(await (await fetch(`${base}/health`)).json(), { ok: true })

    const preflight = await fetch(`${base}/state`, { method: 'OPTIONS' })
    assert.equal(preflight.status, 204)
    assert.equal(preflight.headers.get('access-control-allow-origin'), '*')
    assert.match(preflight.headers.get('access-control-allow-headers') ?? '', /content-type/)
  })

  it('presses the button of the virtual node, and says no for a real one', async () => {
    const virtual = new Bridge({ open: async () => null, virtual: true })
    await virtual.tick()
    const base = await start(virtual)
    assert.equal((await post(`${base}/press`, { kind: 'long' })).status, 200)
    assert.equal(virtual.takeButtons()[0]?.kind, 'long')
    server?.close()

    const real = new Bridge({ open: async () => new FakeCable() })
    await real.tick()
    const realBase = await start(real)
    assert.equal((await post(`${realBase}/press`, { kind: 'short' })).status, 409)
  })

  it('streams the status live', async () => {
    const bridge = new Bridge({ open: async () => null, virtual: true })
    await bridge.tick()
    const base = await start(bridge)
    const controller = new AbortController()
    const response = await fetch(`${base}/events`, { signal: controller.signal })
    assert.match(response.headers.get('content-type') ?? '', /text\/event-stream/)
    const reader = response.body?.getReader()
    const first = new TextDecoder().decode((await reader?.read())?.value)
    assert.match(first, /^data: \{/)

    bridge.setState('Robot 2', 'alarm')
    const next = new TextDecoder().decode((await reader?.read())?.value)
    assert.match(next, /"state":"alarm"/)
    controller.abort()
  })

  it('hands the reading of the sensor to the simulator with the state', async () => {
    const bridge = new Bridge({ open: async () => null, virtual: true })
    await bridge.tick()
    bridge.tilt(45, 0, 0)
    const base = await start(bridge)
    const answer = (await (await post(`${base}/state`, { robot: 'R', state: 'ok' })).json()) as {
      imu: { tilt: number } | null
      capabilities: string[]
    }
    assert.equal(answer.imu?.tilt, 45)
    assert.deepEqual(answer.capabilities, ['imu'])
  })

  it('hands the hardest jolt since the last question to the simulator, once', async () => {
    const bridge = new Bridge({ open: async () => null, virtual: true })
    await bridge.tick()
    const base = await start(bridge)
    bridge.tilt(0, 0, 3) // shaken hard: 3 g on top of gravity
    const ask = async () => ((await (await post(`${base}/state`, { robot: 'R', state: 'ok' })).json()) as { jolt: number }).jolt
    assert.ok((await ask()) > 1.5)
    bridge.tilt(0, 0, 0)
    assert.equal(await ask(), 0)
  })

  it('tilts, zeroes and switches the stream of the virtual sensor over HTTP', async () => {
    const bridge = new Bridge({ open: async () => null, virtual: true })
    await bridge.tick()
    const base = await start(bridge)

    assert.equal((await post(`${base}/tilt`, { roll: 30, pitch: 0, shake: 0 })).status, 200)
    assert.equal(bridge.status().imu?.tilt, 30)
    assert.equal((await post(`${base}/zero`, {})).status, 200)
    bridge.tilt(30, 0, 0)
    assert.equal(bridge.status().imu?.tilt, 0)
    assert.equal((await post(`${base}/imu`, { on: false })).status, 200)
    bridge.tilt(60, 0, 0)
    // the stream is off: the reading stays the one from before
    assert.equal(bridge.status().imu?.tilt, 0)
  })

  it('silences the buzzer over HTTP', async () => {
    const cable = new FakeCable()
    const bridge = new Bridge({ open: async () => cable })
    await bridge.tick()
    const base = await start(bridge)
    cable.sent.length = 0
    assert.equal((await post(`${base}/mute`, { on: true })).status, 200)
    assert.deepEqual(cable.sent, ['MUTE 1'])
    assert.equal((await post(`${base}/mute`, { on: false })).status, 200)
    assert.deepEqual(cable.sent, ['MUTE 1', 'MUTE 0'])
  })

  it('refuses to tilt a real sensor from the web page', async () => {
    const real = new Bridge({ open: async () => new FakeCable() })
    await real.tick()
    const base = await start(real)
    assert.equal((await post(`${base}/tilt`, { roll: 30 })).status, 409)
  })

  it('answers 404 for an unknown address', async () => {
    const base = await start(new Bridge({ open: async () => null }))
    assert.equal((await fetch(`${base}/nope`)).status, 404)
  })
})
