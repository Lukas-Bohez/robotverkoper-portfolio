import {
  HELLO,
  LOOKS,
  PING,
  imuLine,
  isNodeState,
  needsTechnician,
  sampleFor,
  type ButtonKind,
  type ImuSample,
  type NodeState,
} from './protocol.ts'

/** A line of text to and from the node: a USB cable (serial.ts) or the virtual node below. */
export interface NodeLink {
  /** Where it is: "COM5", "/dev/ttyUSB0" or "virtueel" */
  readonly description: string
  send(line: string): void
  onLine(handler: (line: string) => void): void
  onClose(handler: (reason: string) => void): void
  close(): void
}

/** The node beeps a limited number of rounds, so a forgotten defect does not drive a classroom mad */
export const MAX_ALARM_ROUNDS = 8

/**
 * The node in software: it speaks the same protocol as the firmware and does the same thing with the same words, so
 * the whole chain (simulator → bridge → node) can be shown and tested without hardware. The web page of the bridge
 * draws it, and its button can be pressed there.
 */
export class VirtualNode implements NodeLink {
  readonly description = 'virtueel'
  state: NodeState = 'none'
  muted = false
  /** How many rounds of the defect or alarm sound have played since the state started */
  rounds = 0
  /** How many single beeps were asked for (BEEP) or played as feedback */
  beeps = 0
  /** The virtual motion sensor: how far it is tilted (degrees) and how hard it is shaken (g), set by the web page */
  roll = 0
  pitch = 0
  shake = 0
  /** Whether the sensor stream is on (IMU 1) */
  streaming = true
  /** The tilt that ZERO remembered: the sensor reads relative to it */
  private zeroRoll = 0
  private zeroPitch = 0
  private lines: Array<(line: string) => void> = []
  private closers: Array<(reason: string) => void> = []
  private closed = false
  private readonly announce: boolean

  /** `announce` false: a node that says nothing until it is asked (HELLO), like a firmware that is still starting */
  constructor(announce = true) {
    this.announce = announce
  }

  /** The node "starts": it says READY, like the firmware does after power-on */
  start(): void {
    if (this.announce) this.emit('READY virtual 1 imu')
  }

  /** What the sensor reads now: the tilt of the page's sliders, relative to the zero point */
  reading(): ImuSample {
    return sampleFor(this.roll - this.zeroRoll, this.pitch - this.zeroPitch, this.shake)
  }

  /** One IMU line, as the real node sends it at its stream rate; nothing when the stream is off */
  sample(): string | null {
    if (this.closed || !this.streaming) return null
    return imuLine(this.reading())
  }

  /** Sends one reading to whoever listens (the web page calls this when a slider moves) */
  emitSample(): void {
    const line = this.sample()
    if (line) this.emit(line)
  }

  send(line: string): void {
    if (this.closed) return
    const [word = '', argument] = line.trim().split(/\s+/)
    switch (word) {
      case HELLO:
        this.emit('READY virtual 1 imu')
        break
      case 'IMU':
        this.streaming = argument !== '0'
        break
      case 'ZERO':
        this.zeroRoll = this.roll
        this.zeroPitch = this.pitch
        break
      case PING:
        this.emit('PONG')
        break
      case 'STATE':
        if (isNodeState(argument)) this.setState(argument)
        break
      case 'BEEP':
        this.beeps += Number(argument) || 1
        break
      case 'MUTE':
        this.muted = argument === '1'
        break
    }
  }

  private setState(next: NodeState): void {
    if (next === this.state) return
    this.state = next
    this.rounds = 0
    // The buzzer speaks again after a new state, also after a mute by the button
    this.muted = false
  }

  /** Whether the buzzer sounds right now (a simplification of the rhythm: it is on while there are rounds left) */
  get buzzing(): boolean {
    const sound = LOOKS[this.state].sound
    if (this.muted || sound === 'none' || sound === 'once') return false
    return this.rounds < MAX_ALARM_ROUNDS
  }

  /** Time passes: one round of the defect or alarm sound is over */
  playRound(): void {
    if (this.buzzing) this.rounds++
  }

  /** The button is pressed. Like the firmware: a short press silences the buzzer at once, and tells the computer. */
  press(kind: ButtonKind): void {
    if (this.closed) return
    if (kind === 'short' && needsTechnician(this.state)) this.muted = true
    this.emit(`BUTTON ${kind}`)
  }

  onLine(handler: (line: string) => void): void {
    this.lines.push(handler)
  }

  onClose(handler: (reason: string) => void): void {
    this.closers.push(handler)
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    for (const handler of this.closers) handler('gesloten')
  }

  private emit(line: string): void {
    for (const handler of this.lines) handler(line)
  }
}
