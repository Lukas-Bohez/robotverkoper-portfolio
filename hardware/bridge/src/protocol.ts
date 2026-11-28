/**
 * The conversation between the computer and the ESP32 node, as lines of text over USB (115200 baud, 8N1).
 * One line is one message, ended by "\n". The same words are used by the firmware (hardware/esp32-node) and by
 * the robot simulator (simulator/lib/src/hardware), and written out for people in hardware/README.md.
 *
 *   computer → node   HELLO              "are you there?" (the node answers READY)
 *                     STATE <state>      show this state; repeated every second, it is also the heartbeat
 *                     BEEP [n]           beep n times (default 1)
 *                     MUTE 0|1           silence the buzzer (1) or allow it again (0)
 *                     PING               the node answers PONG
 *                     TEST               walk the LED through its colours and beep (to check the wiring)
 *                     IMU 0|1 [hz]       switch the motion sensor stream (MPU-6050) off or on, at hz times a second
 *                     ZERO               the node lies flat now: remember that as the zero point of the sensor
 *   node → computer   READY <name> <v> [capabilities]   the node started (or answered HELLO); capabilities: imu, ble
 *                     IMU ax ay az gx gy gz t tilt   one reading: acceleration in g, rotation in degrees a second,
 *                                         temperature in °C, tilt in degrees from flat (0 = lying flat)
 *                     BUTTON short|long  the button was pressed shortly, or held for 1.5 seconds
 *                     PONG
 *                     LOG <text>         anything the node wants to tell (shown, never acted on)
 */

/** The states a node can show. `none` is "no robot to show": everything off. */
export const NODE_STATES = ['ok', 'charging', 'busy', 'waiting', 'defect', 'alarm', 'override', 'offline', 'none'] as const
export type NodeState = (typeof NODE_STATES)[number]

export function isNodeState(value: unknown): value is NodeState {
  return typeof value === 'string' && (NODE_STATES as readonly string[]).includes(value)
}

export type Colour = 'off' | 'red' | 'green' | 'blue' | 'yellow' | 'magenta' | 'cyan' | 'white'
/** solid: always on; slow: 1 s on, 1 s off; fast: 0.25 s on, 0.25 s off; pulse: on, with a dark flash of 0.12 s every second */
export type Rhythm = 'solid' | 'slow' | 'fast' | 'pulse' | 'off'
/**
 * none: silent. once: one beep when the state starts. defect: two beeps, a pause, repeated a few times.
 * alarm: three quick beeps, a short pause, repeated a few times.
 */
export type Sound = 'none' | 'once' | 'defect' | 'alarm'

export interface Look {
  colour: Colour
  rhythm: Rhythm
  sound: Sound
  /** In plain Dutch, for the web page of the bridge and the documentation */
  meaning: string
}

/** What every state looks and sounds like. The firmware does the same by itself, so a lost cable shows the last look. */
export const LOOKS: Record<NodeState, Look> = {
  ok: { colour: 'green', rhythm: 'solid', sound: 'none', meaning: 'De robot is in orde en wacht op werk' },
  charging: { colour: 'green', rhythm: 'slow', sound: 'none', meaning: 'De robot laadt op in de winkel' },
  busy: { colour: 'green', rhythm: 'pulse', sound: 'none', meaning: 'De robot is onderweg met een bestelling, alles is goed' },
  waiting: { colour: 'green', rhythm: 'slow', sound: 'none', meaning: 'De robot staat bij de winkel of de klant en wacht op iemand' },
  defect: { colour: 'red', rhythm: 'solid', sound: 'defect', meaning: 'De robot is defect: een technicus moet komen' },
  alarm: { colour: 'red', rhythm: 'fast', sound: 'alarm', meaning: 'Alarm: de robot wordt geschud of de bestelling is weggenomen' },
  override: { colour: 'magenta', rhythm: 'solid', sound: 'once', meaning: 'De robot is handmatig gestopt' },
  offline: { colour: 'cyan', rhythm: 'slow', sound: 'none', meaning: 'De robot is niet verbonden met het platform' },
  none: { colour: 'off', rhythm: 'off', sound: 'none', meaning: 'Er is geen robot gekozen' },
}

/** The three legs of the RGB LED that are on, per colour: [red, green, blue] */
export const CHANNELS: Record<Colour, readonly [boolean, boolean, boolean]> = {
  off: [false, false, false],
  red: [true, false, false],
  green: [false, true, false],
  blue: [false, false, true],
  yellow: [true, true, false],
  magenta: [true, false, true],
  cyan: [false, true, true],
  white: [true, true, true],
}

/** A state that a technician has to solve: the node beeps, and a press of the button solves it */
export function needsTechnician(state: NodeState): boolean {
  return state === 'defect' || state === 'alarm' || state === 'override'
}

export type ButtonKind = 'short' | 'long'

/** One reading of the motion sensor (MPU-6050) on the node. The sensor lies flat: z is up, about +1 g. */
export interface ImuSample {
  /** Acceleration in g, gravity included */
  ax: number
  ay: number
  az: number
  /** Rotation in degrees a second */
  gx: number
  gy: number
  gz: number
  /** Chip temperature in °C */
  temperature: number
  /** The angle between the sensor's z axis and gravity, in degrees (0 = lying flat) */
  tilt: number
}

/** The angle from flat for an acceleration in any unit (0 = flat, 90 = on its side, 180 = upside down) */
export function tiltFrom(ax: number, ay: number, az: number): number {
  const magnitude = Math.sqrt(ax * ax + ay * ay + az * az)
  if (magnitude === 0) return 0
  return (Math.acos(Math.min(1, Math.max(-1, az / magnitude))) * 180) / Math.PI
}

/**
 * The reading of a sensor that is tilted: roll is the rotation around x, pitch around y, both in degrees. This is what
 * the virtual node sends, and what the sensor would measure in that position.
 */
export function sampleFor(rollDegrees: number, pitchDegrees: number, shake = 0): ImuSample {
  const roll = (rollDegrees * Math.PI) / 180
  const pitch = (pitchDegrees * Math.PI) / 180
  const ax = -Math.sin(pitch) + shake
  const ay = Math.sin(roll) * Math.cos(pitch)
  const az = Math.cos(roll) * Math.cos(pitch)
  const round = (value: number) => Math.round(value * 1000) / 1000
  return {
    ax: round(ax),
    ay: round(ay),
    az: round(az),
    gx: 0,
    gy: 0,
    gz: 0,
    temperature: 24.5,
    tilt: Math.round(tiltFrom(ax, ay, az) * 10) / 10,
  }
}

/** How far the total acceleration is from 1 g (a sensor at rest reads 1 g, a jolt reads more or less), in g */
export const joltOf = (sample: ImuSample): number => Math.abs(Math.hypot(sample.ax, sample.ay, sample.az) - 1)

export const imuLine = (sample: ImuSample): string =>
  `IMU ${sample.ax} ${sample.ay} ${sample.az} ${sample.gx} ${sample.gy} ${sample.gz} ${sample.temperature} ${sample.tilt}`

export type NodeEvent =
  | { type: 'ready'; name: string; version: string; capabilities: string[] }
  | { type: 'imu'; sample: ImuSample }
  | { type: 'button'; kind: ButtonKind }
  | { type: 'pong' }
  | { type: 'log'; text: string }

/** One line of the node as an event; an empty line is nothing. Text that is not ours (boot messages) is a log. */
export function parseNodeLine(line: string): NodeEvent | null {
  const text = line.trim()
  if (text === '') return null
  const [word = '', ...rest] = text.split(/\s+/)
  switch (word) {
    case 'READY':
      return { type: 'ready', name: rest[0] ?? 'esp32-node', version: rest[1] ?? '?', capabilities: rest.slice(2) }
    case 'IMU': {
      const numbers = rest.map(Number)
      // Eight finite numbers, or it is not a reading (a half line from a cable that was pulled out)
      if (numbers.length !== 8 || numbers.some(value => !Number.isFinite(value))) return { type: 'log', text }
      const [ax, ay, az, gx, gy, gz, temperature, tilt] = numbers as [number, number, number, number, number, number, number, number]
      return { type: 'imu', sample: { ax, ay, az, gx, gy, gz, temperature, tilt } }
    }
    case 'BUTTON':
      return rest[0] === 'short' || rest[0] === 'long' ? { type: 'button', kind: rest[0] } : { type: 'log', text }
    case 'PONG':
      return { type: 'pong' }
    case 'LOG':
      return { type: 'log', text: rest.join(' ') }
    default:
      return { type: 'log', text }
  }
}

export const HELLO = 'HELLO'
export const PING = 'PING'
export const stateLine = (state: NodeState): string => `STATE ${state}`
export const beepLine = (count = 1): string => `BEEP ${Math.min(Math.max(Math.trunc(count), 1), 9)}`
export const muteLine = (muted: boolean): string => `MUTE ${muted ? 1 : 0}`
export const imuStreamLine = (on: boolean, hz = 10): string => `IMU ${on ? 1 : 0} ${Math.min(Math.max(Math.trunc(hz), 1), 50)}`
export const ZERO = 'ZERO'

/** Cuts a stream of text into lines, also when a line arrives in pieces or the lines end with "\r\n" */
export class LineSplitter {
  private rest = ''

  push(chunk: string): string[] {
    const parts = (this.rest + chunk).split('\n')
    this.rest = parts.pop() ?? ''
    // A node that is spamming garbage without a newline must not fill the memory
    if (this.rest.length > 512) this.rest = ''
    return parts.map((part) => part.replace(/\r$/, ''))
  }
}
