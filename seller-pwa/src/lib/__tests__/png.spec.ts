import { describe, expect, it } from 'vitest'
import type { PaperDocument } from '../paper'
import { renderPng, type CanvasLike, type ContextLike } from '../png'

const doc: PaperDocument = {
  title: 'Dossier verlies',
  subtitle: 'Nummer DOS-2026-0003',
  sections: [{ heading: 'Wat is er weg', rows: [{ label: 'Wat', value: 'Twee pizza’s' }] }],
  footer: 'Opgemaakt met Robotverkoper',
}

/** A canvas that only writes down what is drawn on it: a test cannot look at a picture, but it can read this */
function fakeCanvas(blob: Blob | null = new Blob(['png'], { type: 'image/png' }), hasContext = true) {
  const drawn: { text: string; font: string; x: number; y: number; align: CanvasTextAlign }[] = []
  const rects: { x: number; y: number; width: number; height: number; colour: unknown }[] = []
  const context: ContextLike = {
    font: '',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    textAlign: 'left',
    textBaseline: 'alphabetic',
    fillRect(x, y, width, height) {
      rects.push({ x, y, width, height, colour: context.fillStyle })
    },
    fillText(text, x, y) {
      drawn.push({ text, font: context.font, x, y, align: context.textAlign })
    },
    beginPath() {},
    moveTo() {},
    lineTo() {},
    stroke() {},
    measureText: text => ({ width: text.length * 6 }),
  }
  const canvas: CanvasLike = {
    width: 0,
    height: 0,
    getContext: () => (hasContext ? context : null),
    toBlob: callback => callback(blob),
  }
  return { canvas, drawn, rects }
}

describe('renderPng', () => {
  it('draws the words of the document on a white canvas and gives a PNG back', async () => {
    const { canvas, drawn, rects } = fakeCanvas()
    const blob = await renderPng(doc, { createCanvas: () => canvas })
    expect(blob.type).toBe('image/png')
    const words = drawn.map(item => item.text)
    expect(words).toEqual(expect.arrayContaining(['Dossier verlies', 'Nummer DOS-2026-0003', 'Wat is er weg', 'Twee pizza’s', 'Opgemaakt met Robotverkoper']))
    // the first thing drawn is the white paper, over the whole canvas
    expect(rects[0]).toMatchObject({ x: 0, y: 0, width: canvas.width, height: canvas.height, colour: '#FFFFFF' })
  })

  it('makes the picture as wide as an A4 times the scale, and as high as the content needs', async () => {
    const { canvas } = fakeCanvas()
    await renderPng(doc, { createCanvas: () => canvas, scale: 2 })
    expect(canvas.width).toBe(595 * 2)
    expect(canvas.height).toBeGreaterThan(300)
    const half = fakeCanvas()
    await renderPng(doc, { createCanvas: () => half.canvas, scale: 1 })
    expect(half.canvas.width).toBe(595)
    expect(half.canvas.height).toBeLessThan(canvas.height)
  })

  it('draws the title in bold and the sizes in pixels of the scale', async () => {
    const { canvas, drawn } = fakeCanvas()
    await renderPng(doc, { createCanvas: () => canvas, scale: 2 })
    const title = drawn.find(item => item.text === 'Dossier verlies')!
    expect(title.font).toMatch(/^bold 40px /)
    const value = drawn.find(item => item.text === 'Twee pizza’s')!
    expect(value.font).toMatch(/^20px /)
  })

  it('says so when the browser cannot make a picture', async () => {
    await expect(renderPng(doc, { createCanvas: () => fakeCanvas(null).canvas })).rejects.toThrow('could not be made')
    await expect(renderPng(doc, { createCanvas: () => fakeCanvas(undefined, false).canvas })).rejects.toThrow('cannot draw')
  })
})
