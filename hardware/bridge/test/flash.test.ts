import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { EXIT_SKIPPED, candidatePorts, findPio, flash, worthShowing } from '../src/flash.ts'

describe('finding the ESP32 to flash', () => {
  const cp210x = { port: 'COM3', description: 'Silicon Labs CP210x USB to UART Bridge (COM3)', hwid: 'USB VID:PID=10C4:EA60 SER=0001 LOCATION=1-2' }
  const bluetooth = { port: 'COM5', description: 'Standard Serial over Bluetooth link (COM5)', hwid: 'BTHENUM\\{00001101-0000-1000-8000-00805F9B34FB}_LOCALMFG&0000\\8&D8C96F7&2&000000000000_00000000' }

  it('takes the port of a board with a CP210x, CH340 or FTDI chip, or the USB of the chip itself', () => {
    assert.deepEqual(candidatePorts([cp210x]), ['COM3'])
    assert.deepEqual(candidatePorts([{ port: 'COM7', hwid: 'USB VID:PID=1A86:7523 LOCATION=1-4' }]), ['COM7'])
    assert.deepEqual(candidatePorts([{ port: 'COM8', hwid: 'USB VID:PID=0403:6001 SER=A1' }]), ['COM8'])
    assert.deepEqual(candidatePorts([{ port: '/dev/ttyACM0', hwid: 'USB VID:PID=303A:1001 SER=AA' }]), ['/dev/ttyACM0'])
    assert.deepEqual(candidatePorts([{ port: '/dev/ttyUSB0', description: 'CP2102 USB to UART Bridge Controller', hwid: 'USB VID:PID=10C4:EA60' }]), ['/dev/ttyUSB0'])
  })

  it('leaves out the Bluetooth serial ports, which every computer has', () => {
    assert.deepEqual(candidatePorts([bluetooth, cp210x]), ['COM3'])
    assert.deepEqual(candidatePorts([bluetooth]), [])
  })

  it('finds nothing when no board is plugged in, or for something else on USB', () => {
    assert.deepEqual(candidatePorts([]), [])
    assert.deepEqual(candidatePorts([{ port: 'COM9', description: 'USB Serial Device (COM9)', hwid: 'USB VID:PID=2341:0043' }]), [])
  })

  it('keeps the order of the list when there are more boards', () => {
    assert.deepEqual(candidatePorts([cp210x, { port: 'COM4', hwid: 'USB VID:PID=1A86:7523' }]), ['COM3', 'COM4'])
  })
})

describe('where PlatformIO is', () => {
  const nothing = () => false
  const nowhere = () => null

  it('takes the program that PIO names, when it exists', () => {
    assert.equal(findPio({ PIO: 'C:\\tools\\pio.exe' }, path => path === 'C:\\tools\\pio.exe', nowhere, 'C:\\Users\\x', true), 'C:\\tools\\pio.exe')
    assert.equal(findPio({ PIO: 'C:\\gone\\pio.exe' }, nothing, nowhere, 'C:\\Users\\x', true), null)
  })

  it('takes the one on the PATH, else the one that VS Code installs in the home folder', () => {
    assert.equal(findPio({}, nothing, () => 'C:\\bin\\pio.exe', 'C:\\Users\\x', true), 'C:\\bin\\pio.exe')
    const own = ['C:\\Users\\x', '.platformio', 'penv', 'Scripts', 'pio.exe']
    const found = findPio({}, path => path.endsWith('pio.exe') && path.includes('.platformio'), nowhere, 'C:\\Users\\x', true)
    assert.ok(found && own.every(part => found.includes(part)))
    assert.match(findPio({}, path => path.includes('.platformio'), nowhere, '/home/x', false) ?? '', /penv.bin.pio$/)
  })

  it('says none when there is none', () => {
    assert.equal(findPio({}, nothing, nowhere, 'C:\\Users\\x', true), null)
  })
})

describe('what is shown of the upload', () => {
  it('leaves out the hundreds of compile and write lines, and keeps what matters', () => {
    for (const noise of ['Compiling .pio\\build\\esp32dev\\src\\esp32-node.ino.cpp.o', 'Archiving .pio\\build\\esp32dev\\libFrameworkArduino.a', 'Writing at 0x000f28d2 ====     68.3% 512.00kB/749.40kB [12s]', '', '   ']) {
      assert.equal(worthShowing(noise), false, noise)
    }
    for (const useful of ['Connecting....', 'Chip type:          ESP32-D0WD-V3', 'Writing at 0x0014d010 ==== 100.0% 749.40kB/749.40kB [18s]', 'Hash of data verified.', 'Hard resetting via RTS pin...', '*** [upload] Error 2', 'RAM:   [=         ]  13.1% (used 43076 bytes from 327680 bytes)']) {
      assert.equal(worthShowing(useful), true, useful)
    }
  })
})

describe('flashing', () => {
  it('is skipped when it is switched off', async () => {
    assert.equal(await flash({ FLASH: 'off' }), EXIT_SKIPPED)
    assert.equal(await flash({ FLASH: 'OFF' }), EXIT_SKIPPED)
  })
})
