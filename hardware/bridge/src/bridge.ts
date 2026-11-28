import {
  HELLO,
  LOOKS,
  ZERO,
  beepLine,
  muteLine,
  imuStreamLine,
  isNodeState,
  joltOf,
  parseNodeLine,
  stateLine,
  type ButtonKind,
  type ImuSample,
  type Look,
  type NodeState,
} from './protocol.ts'
import { VirtualNode, type NodeLink } from './node-link.ts'

/** A press of the button on the node, waiting for the robot simulator to pick it up */
export interface ButtonEvent {
  id: number
  kind: ButtonKind
  at: string
}

export interface BridgeStatus {
  /** serial: a real ESP32; virtual: the node in software; searching: nothing yet */
  mode: 'serial' | 'virtual' | 'searching'
  /** The node answered READY */
  connected: boolean
  port: string | null
  firmware: string | null
  /** In plain Dutch: what is going on, or what to do */
  detail: string
  /** What the robot simulator last asked the node to show */
  state: NodeState
  robot: string
  look: Look
  muted: boolean
  lastButton: ButtonEvent | null
  /** What the node can do besides the LED, buzzer and button: `imu` (motion sensor), `ble` (Bluetooth) */
  capabilities: string[]
  /** The latest reading of the motion sensor; null when there is none or it is older than a few seconds */
  imu: ImuSample | null
  log: Array<{ at: string; text: string }>
}

export interface BridgeOptions {
  /** Opens the USB cable to the ESP32. Null: no ESP32 found. It throws when the port is there but cannot be opened. */
  open: () => Promise<NodeLink | null>
  /** The node in software, for when there is no ESP32. Without it the bridge just keeps searching. */
  virtual?: boolean
  now?: () => number
}

/** How long the bridge waits before it looks for the ESP32 again (ms) */
export const RETRY_MS = 3000
/** The robot simulator pushes its state every second; after this long without it the node is told "no robot" */
export const SILENT_MS = 5000
/** How long a node may stay silent after HELLO before we say that something is wrong (ms) */
const NO_ANSWER_MS = 10_000
/** One round of the defect or alarm sound lasts 4 seconds, in the virtual node too */
const ROUND_TICKS = 4
/** A reading of the motion sensor older than this is not shown any more (the sensor stopped, or the cable is gone) */
export const IMU_STALE_MS = 3000

/**
 * Keeps the node and the robot simulator together. The simulator pushes the state of the robot it shows
 * (`setState`, every second) and collects the presses of the button (`takeButtons`). The bridge repeats the state to
 * the node every second (that is the heartbeat the firmware wants), and finds or reconnects the ESP32 by itself.
 */
export class Bridge {
  private link: NodeLink | null = null
  private virtualNode: VirtualNode | null = null
  private connected = false
  private firmware: string | null = null
  private capabilities: string[] = []
  private imu: ImuSample | null = null
  private imuAt = 0
  private joltPeak = 0
  /** The app silenced the buzzer: said again to a node that starts (a restarted board forgets it) */
  private mutedByApp = false
  private detail = 'De brug zoekt de ESP32…'
  private state: NodeState = 'none'
  private robot = ''
  private lastPush = 0
  private lastAttempt = Number.NEGATIVE_INFINITY
  private helloSince = 0
  private ticks = 0
  private buttonCounter = 0
  private pending: ButtonEvent[] = []
  private lastButton: ButtonEvent | null = null
  private readonly log: Array<{ at: string; text: string }> = []
  private readonly listeners = new Set<() => void>()
  private readonly options: BridgeOptions
  private readonly now: () => number

  constructor(options: BridgeOptions) {
    this.options = options
    this.now = options.now ?? Date.now
  }

  // ── the robot simulator ─────────────────────────────────────────

  /** The simulator shows this robot in this state. Invalid states are refused (false). */
  setState(robot: string, state: unknown): boolean {
    if (!isNodeState(state)) return false
    const changed = state !== this.state || robot !== this.robot
    this.state = state
    this.robot = robot
    this.lastPush = this.now()
    // At once, not at the next beat: a defect should light up the moment it happens
    if (changed) this.link?.send(stateLine(state))
    if (changed) this.changed()
    return true
  }

  /** The presses since the last time; they are handed over once */
  takeButtons(): ButtonEvent[] {
    const taken = this.pending
    this.pending = []
    return taken
  }

  /**
   * The hardest jolt of the sensor since the last time, in g away from 1 g (0: none). The simulator asks once a second
   * but the sensor streams ten times a second: without this a shake between two questions would never be seen.
   */
  takeJolt(): number {
    const peak = this.joltPeak
    this.joltPeak = 0
    return Math.round(peak * 100) / 100
  }

  beep(count = 1): void {
    this.link?.send(beepLine(count))
  }

  /** Silences the buzzer (and keeps it silent until it is allowed again), or lets it speak */
  mute(on: boolean): void {
    this.mutedByApp = on
    this.link?.send(muteLine(on))
  }

  /** The node lies flat now: it remembers that as the zero point of its motion sensor */
  zero(): void {
    this.link?.send(ZERO)
  }

  /** Switches the stream of the motion sensor off or on (hz readings a second) */
  setImu(on: boolean, hz = 10): void {
    this.link?.send(imuStreamLine(on, hz))
  }

  /** Tilts and shakes the sensor of the virtual node (the web page does this). False: this is a real node. */
  tilt(roll: number, pitch: number, shake: number): boolean {
    const node = this.virtualNode
    if (!node || this.link !== node) return false
    node.roll = Math.min(Math.max(roll, -180), 180)
    node.pitch = Math.min(Math.max(pitch, -90), 90)
    node.shake = Math.min(Math.max(shake, 0), 8)
    node.emitSample()
    return true
  }

  /** Press the button of the virtual node (the web page does this when there is no ESP32). False: not virtual. */
  press(kind: ButtonKind): boolean {
    if (!this.virtualNode || this.link !== this.virtualNode) return false
    this.virtualNode.press(kind)
    return true
  }

  // ── time ────────────────────────────────────────────────────────

  /** Once a second: find the node, say hello, repeat the state */
  async tick(): Promise<void> {
    this.ticks++
    const now = this.now()
    const onVirtual = this.virtualNode !== null && this.link === this.virtualNode

    if ((!this.link || onVirtual) && now - this.lastAttempt >= RETRY_MS) {
      this.lastAttempt = now
      await this.findNode(now)
    }

    if (this.link) {
      if (!this.connected) {
        this.link.send(HELLO)
        if (now - this.helloSince > NO_ANSWER_MS) {
          this.detail =
            'De ESP32 antwoordt niet. Staat de firmware erop (zie hardware/README.md) en is dit de goede poort?'
        }
      }
      // After a few seconds without the simulator the node is told that there is nothing to show
      const quiet = now - this.lastPush > SILENT_MS
      this.link.send(stateLine(quiet ? 'none' : this.state))
    }

    if (this.virtualNode && this.link === this.virtualNode) {
      if (this.ticks % ROUND_TICKS === 0) this.virtualNode.playRound()
      // The real sensor streams ten times a second; the virtual one gives a reading every beat, which keeps it fresh
      this.virtualNode.emitSample()
    }
    this.changed()
  }

  private async findNode(now: number): Promise<void> {
    try {
      const real = await this.options.open()
      if (real) {
        this.useLink(real, now)
        return
      }
      this.detail = this.options.virtual
        ? 'Geen ESP32 gevonden: de virtuele node toont wat de LED en de buzzer zouden doen. Sluit de ESP32 met USB aan, dan schakelt de brug vanzelf over.'
        : 'Geen ESP32 gevonden. Sluit hem met USB aan; de brug blijft zoeken.'
    } catch (error) {
      this.detail = `De ESP32-poort kon niet worden geopend: ${error instanceof Error ? error.message : String(error)}`
    }
    if (!this.link && this.options.virtual) {
      const node = new VirtualNode(false)
      this.virtualNode = node
      this.useLink(node, now)
      // The virtual node answers at once, like a firmware that is already running
      node.start()
      this.detail = this.detail.startsWith('Geen ESP32') ? this.detail : `${this.detail} (virtuele node)`
    }
  }

  private useLink(link: NodeLink, now: number): void {
    const old = this.link
    this.link = null
    old?.close()
    if (link !== this.virtualNode) this.virtualNode = null
    this.link = link
    this.connected = false
    this.firmware = null
    this.capabilities = []
    this.imu = null
    this.joltPeak = 0
    this.helloSince = now
    link.onLine((line) => this.handleLine(link, line))
    link.onClose((reason) => {
      if (this.link !== link) return
      this.link = null
      this.connected = false
      this.lastAttempt = Number.NEGATIVE_INFINITY
      this.detail = `De verbinding met de ESP32 viel weg (${reason}). De brug zoekt opnieuw…`
      this.changed()
    })
    link.send(HELLO)
    link.send(stateLine(this.state))
  }

  private handleLine(link: NodeLink, line: string): void {
    if (link !== this.link) return
    const event = parseNodeLine(line)
    if (!event) return
    switch (event.type) {
      case 'ready':
        if (this.mutedByApp) link.send(muteLine(true))
        this.connected = true
        this.capabilities = event.capabilities
        this.firmware = `${event.name} ${event.version}`
        this.detail =
          link === this.virtualNode
            ? 'Virtuele node: geen ESP32 aangesloten. De LED en buzzer worden hier getekend.'
            : `Verbonden met de ESP32 (${link.description})`
        this.note(`node klaar: ${this.firmware}`)
        // A node that just started knows nothing: tell it what to show
        link.send(stateLine(this.state))
        break
      case 'button': {
        const pressed: ButtonEvent = { id: ++this.buttonCounter, kind: event.kind, at: new Date(this.now()).toISOString() }
        this.pending.push(pressed)
        // The simulator might not be running: do not pile up presses for ever
        if (this.pending.length > 20) this.pending.shift()
        this.lastButton = pressed
        this.note(`knop: ${event.kind === 'short' ? 'kort' : 'lang'}`)
        break
      }
      case 'log':
        this.note(event.text)
        break
      case 'imu':
        this.imu = event.sample
        this.imuAt = this.now()
        this.joltPeak = Math.max(this.joltPeak, joltOf(event.sample))
        break
      case 'pong':
        break
    }
    this.changed()
  }

  private note(text: string): void {
    this.log.unshift({ at: new Date(this.now()).toISOString(), text })
    if (this.log.length > 12) this.log.pop()
  }

  // ── what the web page and the simulator see ─────────────────────

  status(): BridgeStatus {
    const virtual = this.virtualNode !== null && this.link === this.virtualNode
    return {
      mode: this.link ? (virtual ? 'virtual' : 'serial') : 'searching',
      connected: this.connected,
      port: this.link?.description ?? null,
      firmware: this.firmware,
      detail: this.detail,
      state: this.state,
      robot: this.robot,
      look: LOOKS[this.state],
      muted: this.mutedByApp || (virtual ? (this.virtualNode?.muted ?? false) : false),
      lastButton: this.lastButton,
      capabilities: this.capabilities,
      imu: this.imu && this.now() - this.imuAt <= IMU_STALE_MS ? this.imu : null,
      log: [...this.log],
    }
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private changed(): void {
    for (const listener of this.listeners) listener()
  }

  close(): void {
    this.link?.close()
    this.link = null
  }
}
