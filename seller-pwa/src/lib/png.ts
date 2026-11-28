/**
 * The dossier as a picture (PNG): the same things as the PDF, drawn on a canvas of the browser, on one long page. The
 * canvas is passed in (`createCanvas`), so a test can give a canvas that only writes down what is drawn on it.
 */
import { layoutPaper, A4, type Layout, type Op, type PaperDocument } from './paper'

/** The part of the canvas that is used: enough to be drawn on and to be turned into a file */
export interface CanvasLike {
  width: number
  height: number
  getContext(kind: '2d'): ContextLike | null
  toBlob(callback: (blob: Blob | null) => void, type?: string): void
}

export interface ContextLike {
  font: string
  fillStyle: string | CanvasGradient | CanvasPattern
  strokeStyle: string | CanvasGradient | CanvasPattern
  lineWidth: number
  textAlign: CanvasTextAlign
  textBaseline: CanvasTextBaseline
  fillRect(x: number, y: number, width: number, height: number): void
  fillText(text: string, x: number, y: number): void
  beginPath(): void
  moveTo(x: number, y: number): void
  lineTo(x: number, y: number): void
  stroke(): void
  measureText(text: string): { width: number }
}

export interface PngOptions {
  /** Pixels per point: 2 is sharp enough to print */
  scale?: number
  createCanvas?: () => CanvasLike
}

const FONT = 'Helvetica, Arial, "Liberation Sans", sans-serif'
const fontOf = (size: number, bold: boolean, scale: number) => `${bold ? 'bold ' : ''}${size * scale}px ${FONT}`

function draw(context: ContextLike, ops: Op[], scale: number): void {
  context.textBaseline = 'alphabetic'
  for (const op of ops) {
    if (op.kind === 'rect') {
      context.fillStyle = op.colour
      context.fillRect(op.x * scale, op.y * scale, op.width * scale, op.height * scale)
    } else if (op.kind === 'line') {
      context.strokeStyle = op.colour
      context.lineWidth = op.width * scale
      context.beginPath()
      context.moveTo(op.x1 * scale, op.y1 * scale)
      context.lineTo(op.x2 * scale, op.y2 * scale)
      context.stroke()
    } else {
      context.fillStyle = op.colour
      context.font = fontOf(op.size, op.bold, scale)
      context.textAlign = op.align === 'right' ? 'right' : 'left'
      context.fillText(op.text, op.x * scale, op.y * scale)
    }
  }
}

/** The layout of the document on one long page as wide as an A4: the same words as on the PDF, no page breaks */
export function layoutForPicture(doc: PaperDocument, context: ContextLike, scale: number): Layout {
  return layoutPaper(doc, {
    width: A4.width,
    height: null,
    margin: 48,
    // The picture is drawn with the font of the browser, so that is also what the lines are measured with
    measure: (text, size, bold) => {
      context.font = fontOf(size, bold, scale)
      return context.measureText(text).width / scale
    },
  })
}

/** The PNG of the document (white paper, one long page). Rejects when the browser cannot make a picture. */
export async function renderPng(doc: PaperDocument, options: PngOptions = {}): Promise<Blob> {
  const scale = options.scale ?? 2
  const canvas = options.createCanvas ? options.createCanvas() : (document.createElement('canvas') as unknown as CanvasLike)
  const context = canvas.getContext('2d')
  if (!context) throw new Error('This browser cannot draw a picture')
  const layout = layoutForPicture(doc, context, scale)
  const page = layout.pages[0]!
  // Setting the size clears the canvas: the paper is white, then the text goes on it
  canvas.width = Math.ceil(layout.width * scale)
  canvas.height = Math.ceil(page.height * scale)
  context.fillStyle = '#FFFFFF'
  context.fillRect(0, 0, canvas.width, canvas.height)
  draw(context, page.ops, scale)
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The picture could not be made'))), 'image/png'),
  )
}
