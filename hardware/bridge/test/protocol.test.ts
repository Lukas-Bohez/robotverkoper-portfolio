import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { VirtualNode } from '../src/node-link.ts'
import {
  CHANNELS,
  LOOKS,
  LineSplitter,
  NODE_STATES,
  beepLine,
  imuLine,
  imuStreamLine,
  isNodeState,
  muteLine,
  needsTechnician,
  parseNodeLine,
  sampleFor,
  stateLine,
  tiltFrom,
} from '../src/protocol.ts'
import { parseWindowsPorts, pickPort } from '../src/serial.ts'

describe('the words between the computer and the node', () => {
  it('writes a state, a beep and a mute as one line', () => {
    assert.equal(stateLine('defect'), 'STATE defect')
    assert.equal(beepLine(), 'BEEP 1')
    assert.equal(beepLine(3), 'BEEP 3')
    assert.equal(muteLine(true), 'MUTE 1')
    assert.equal(muteLine(false), 'MUTE 0')
  })

  it('keeps a beep between 1 and 9', () => {
    assert.equal(beepLine(0), 'BEEP 1')
    assert.equal(beepLine(-4), 'BEEP 1')
    assert.equal(beepLine(500), 'BEEP 9')
    assert.equal(beepLine(2.9), 'BEEP 2')
  })

  it('reads what the node says', () => {
    assert.deepEqual(parseNodeLine('READY esp32-node 1.0'), {
      type: 'ready',
      name: 'esp32-node',
      version: '1.0',
      capabilities: [],
    })
    assert.deepEqual(parseNodeLine('BUTTON short'), { type: 'button', kind: 'short' })
    assert.deepEqual(parseNodeLine('BUTTON long\r'), { type: 'button', kind: 'long' })
    assert.deepEqual(parseNodeLine('PONG'), { type: 'pong' })
    assert.deepEqual(parseNodeLine('LOG the wifi is off'), { type: 'log', text: 'the wifi is off' })
  })

  it('does not act on text that is not ours: boot messages and a button that does not exist', () => {
    assert.deepEqual(parseNodeLine('ets Jun  8 2016 00:22:57'), { type: 'log', text: 'ets Jun  8 2016 00:22:57' })
    assert.deepEqual(parseNodeLine('BUTTON double'), { type: 'log', text: 'BUTTON double' })
    assert.equal(parseNodeLine(''), null)
    assert.equal(parseNodeLine('   '), null)
  })

  it('cuts a stream into lines, also when they arrive in pieces', () => {
    const splitter = new LineSplitter()
    assert.deepEqual(splitter.push('READY es'), [])
    assert.deepEqual(splitter.push('p32 1\r\nBUTTON sh'), ['READY esp32 1'])
    assert.deepEqual(splitter.push('ort\nPONG\n'), ['BUTTON short', 'PONG'])
  })

  it('throws away garbage without a newline instead of filling the memory', () => {
    const splitter = new LineSplitter()
    splitter.push('x'.repeat(600))
    assert.deepEqual(splitter.push('\nPONG\n'), [''.padEnd(0), 'PONG'])
  })
})

describe('the motion sensor on the node', () => {
  it('reads what the node can do from the READY line', () => {
    assert.deepEqual(parseNodeLine('READY esp32-node 1.1 imu ble'), {
      type: 'ready',
      name: 'esp32-node',
      version: '1.1',
      capabilities: ['imu', 'ble'],
    })
  })

  it('reads one reading: acceleration, rotation, temperature and tilt', () => {
    assert.deepEqual(parseNodeLine('IMU 0.01 -0.02 0.98 1.5 -0.5 0.25 24.8 1.4'), {
      type: 'imu',
      sample: { ax: 0.01, ay: -0.02, az: 0.98, gx: 1.5, gy: -0.5, gz: 0.25, temperature: 24.8, tilt: 1.4 },
    })
  })

  it('does not take a half line or a line with words in it for a reading', () => {
    for (const line of ['IMU 0.01 -0.02 0.98', 'IMU 0 0 1 0 0 0 nan 0', 'IMU a b c d e f g h', 'IMU']) {
      assert.equal(parseNodeLine(line)?.type, 'log', line)
    }
  })

  it('measures the tilt from flat: 0 flat, 90 on its side, 180 upside down', () => {
    assert.equal(tiltFrom(0, 0, 1), 0)
    assert.equal(Math.round(tiltFrom(1, 0, 0)), 90)
    assert.equal(Math.round(tiltFrom(0, 0, -1)), 180)
    assert.equal(Math.round(tiltFrom(0, 9.81, 9.81)), 45) // any unit
    assert.equal(tiltFrom(0, 0, 0), 0)
  })

  it('makes the reading of a sensor that is tilted', () => {
    const flat = sampleFor(0, 0)
    assert.deepEqual([flat.ax, flat.ay, flat.az, flat.tilt], [0, 0, 1, 0])
    const side = sampleFor(90, 0)
    assert.equal(side.ay, 1)
    assert.equal(side.tilt, 90)
    const forward = sampleFor(0, 30)
    assert.equal(forward.ax, -0.5)
    assert.equal(forward.tilt, 30)
    // A shake is a jolt on top of gravity
    assert.ok(sampleFor(0, 0, 3).ax >= 3)
  })

  it('writes a reading as the line the node sends, and reads it back', () => {
    const sample = sampleFor(20, 10)
    const parsed = parseNodeLine(imuLine(sample))
    assert.deepEqual(parsed, { type: 'imu', sample })
  })

  it('writes the command that switches the stream, between 1 and 50 times a second', () => {
    assert.equal(imuStreamLine(true), 'IMU 1 10')
    assert.equal(imuStreamLine(false, 5), 'IMU 0 5')
    assert.equal(imuStreamLine(true, 0), 'IMU 1 1')
    assert.equal(imuStreamLine(true, 500), 'IMU 1 50')
  })
})

describe('what a state looks like', () => {
  it('has a look for every state, and every colour has its three legs', () => {
    for (const state of NODE_STATES) {
      assert.ok(LOOKS[state].meaning.length > 10, state)
      assert.equal(CHANNELS[LOOKS[state].colour].length, 3)
    }
  })

  it('is green when it is good and red when it is defect', () => {
    assert.equal(LOOKS.ok.colour, 'green')
    assert.equal(LOOKS.defect.colour, 'red')
    assert.equal(LOOKS.alarm.colour, 'red')
    assert.equal(LOOKS.defect.sound, 'defect')
    assert.equal(LOOKS.ok.sound, 'none')
  })

  it('is green in every state where the robot is fine, and only a problem is red', () => {
    for (const state of ['ok', 'charging', 'busy', 'waiting'] as const) {
      assert.equal(LOOKS[state].colour, 'green', state)
      assert.equal(LOOKS[state].sound, 'none', state)
    }
    const red = NODE_STATES.filter(state => LOOKS[state].colour === 'red')
    assert.deepEqual(red, ['defect', 'alarm'])
  })

  it('tells the fine states apart by their rhythm: still, a dark flash while driving, blinking while waiting', () => {
    assert.equal(LOOKS.ok.rhythm, 'solid')
    assert.equal(LOOKS.busy.rhythm, 'pulse')
    assert.equal(LOOKS.waiting.rhythm, 'slow')
    assert.equal(LOOKS.defect.rhythm, 'solid')
    assert.equal(LOOKS.alarm.rhythm, 'fast')
  })

  it('only a defect, an alarm and a manual stop wait for a technician', () => {
    const waiting = NODE_STATES.filter(needsTechnician)
    assert.deepEqual(waiting, ['defect', 'alarm', 'override'])
  })

  it('knows its own words', () => {
    assert.equal(isNodeState('ok'), true)
    assert.equal(isNodeState('green'), false)
    assert.equal(isNodeState(undefined), false)
  })
})

describe('the node in software', () => {
  it('answers HELLO and PING like the firmware', () => {
    const node = new VirtualNode(false)
    const heard: string[] = []
    node.onLine((line) => heard.push(line))
    node.send('HELLO')
    node.send('PING')
    assert.deepEqual(heard, ['READY virtual 1 imu', 'PONG'])
  })

  it('shows a state, and ignores one it does not know', () => {
    const node = new VirtualNode()
    node.send('STATE defect')
    assert.equal(node.state, 'defect')
    node.send('STATE purple')
    assert.equal(node.state, 'defect')
  })

  it('buzzes in a defect for a few rounds, then it is quiet but the LED stays', () => {
    const node = new VirtualNode()
    node.send('STATE defect')
    assert.equal(node.buzzing, true)
    for (let round = 0; round < 8; round++) node.playRound()
    assert.equal(node.buzzing, false)
    assert.equal(node.state, 'defect')
  })

  it('a short press silences the buzzer at once and tells the computer', () => {
    const node = new VirtualNode()
    const heard: string[] = []
    node.onLine((line) => heard.push(line))
    node.send('STATE defect')
    node.press('short')
    assert.deepEqual(heard, ['BUTTON short'])
    assert.equal(node.muted, true)
    assert.equal(node.buzzing, false)
  })

  it('a new state lets the buzzer speak again', () => {
    const node = new VirtualNode()
    node.send('STATE defect')
    node.press('short')
    node.send('STATE ok')
    node.send('STATE alarm')
    assert.equal(node.muted, false)
    assert.equal(node.buzzing, true)
  })

  it('streams readings of its virtual sensor, which the page tilts, until the stream is switched off', () => {
    const node = new VirtualNode()
    assert.equal(node.sample(), 'IMU 0 0 1 0 0 0 24.5 0')
    node.roll = 90
    assert.match(node.sample() ?? '', /^IMU 0 1 0 /)
    node.send('IMU 0')
    assert.equal(node.sample(), null)
    node.send('IMU 1 10')
    assert.ok(node.sample())
  })

  it('ZERO makes the position it lies in the new flat', () => {
    const node = new VirtualNode()
    node.roll = 20
    node.pitch = 10
    assert.ok(node.reading().tilt > 15)
    node.send('ZERO')
    assert.equal(node.reading().tilt, 0)
    node.roll = 30
    assert.ok(node.reading().tilt > 5 && node.reading().tilt < 15)
  })

  it('a silent state never buzzes', () => {
    const node = new VirtualNode()
    node.send('STATE ok')
    assert.equal(node.buzzing, false)
    node.send('STATE override')
    assert.equal(node.buzzing, false) // one beep at the start, no rounds
  })
})

describe('finding the ESP32', () => {
  it('reads the COM ports of Windows', () => {
    const output = [
      'Silicon Labs CP210x USB to UART Bridge (COM5)',
      'Communications Port (COM1)',
      'Intel(R) Active Management Technology - SOL (COM3)',
      'Something without a port',
    ].join('\r\n')
    assert.deepEqual(parseWindowsPorts(output), [
      { port: 'COM5', name: 'Silicon Labs CP210x USB to UART Bridge' },
      { port: 'COM1', name: 'Communications Port' },
      { port: 'COM3', name: 'Intel(R) Active Management Technology - SOL' },
    ])
  })

  it('prefers the port that looks like an ESP32 board', () => {
    const ports = parseWindowsPorts('Communications Port (COM1)\nUSB-SERIAL CH340 (COM7)')
    assert.equal(pickPort(ports)?.port, 'COM7')
  })

  it('never takes a Bluetooth port: that is no cable, and opening it can hang', () => {
    const ports = parseWindowsPorts(
      [
        'Standard Serial over Bluetooth link (COM4)',
        'Standard Serial over Bluetooth link (COM5)',
        'Silicon Labs CP210x USB to UART Bridge (COM3)',
      ].join('\n'),
    )
    assert.equal(pickPort(ports)?.port, 'COM3')
    assert.equal(pickPort(ports.filter((item) => item.port !== 'COM3')), null)
  })

  it('takes the only port, but does not guess between several unknown ones', () => {
    assert.equal(pickPort([{ port: 'COM4', name: 'Unknown' }])?.port, 'COM4')
    assert.equal(pickPort([{ port: 'COM4', name: 'Unknown' }, { port: 'COM6', name: 'Other' }]), null)
    assert.equal(pickPort([]), null)
  })

  it('does not guess between two boards', () => {
    assert.equal(pickPort([{ port: '/dev/ttyUSB0', name: '' }, { port: '/dev/ttyUSB1', name: '' }]), null)
  })
})
