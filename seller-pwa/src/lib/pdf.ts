/**
 * A small PDF writer, without a package: the text, the lines and the rectangles of `layoutPaper` in a PDF 1.4 file with
 * the two standard fonts (Helvetica and Helvetica-Bold), so the file is small, opens everywhere, and its text can be
 * selected and searched (an insurance or the police can copy from it). Only what a dossier needs: pages of text.
 */
import type { Layout, Measure, Op } from './paper'

// The widths of Helvetica and Helvetica-Bold in 1/1000 of the font size, for the characters from space (32) to ~ (126)
const REGULAR = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556,
  556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778,
  722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222,
  500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
]
const BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556,
  556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778,
  722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278,
  556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
]

/** The code of a character in the encoding of the font (WinAnsi: Latin-1, with a few extras at 0x80 to 0x9F), or null */
function winAnsi(character: string): number | null {
  const code = character.codePointAt(0) ?? 63
  const extra: Record<number, number> = {
    0x20ac: 0x80, // €
    0x2026: 0x85, // …
    0x2018: 0x91,
    0x2019: 0x92,
    0x201c: 0x93,
    0x201d: 0x94,
    0x2022: 0x95, // •
    0x2013: 0x96, // –
    0x2014: 0x97, // —
  }
  if (extra[code] !== undefined) return extra[code]!
  if (code >= 32 && code <= 126) return code
  if (code >= 0xa0 && code <= 0xff) return code
  return null
}

/** What the font can show of a text; the rest becomes a question mark */
export function pdfText(text: string): string {
  let out = ''
  for (const character of text.normalize('NFC')) {
    const code = winAnsi(character)
    out += String.fromCharCode(code ?? 63)
  }
  return out
}

/** The width of a text in Helvetica (Bold), as the viewer will draw it: letters with accents are as wide as the letter */
export const helveticaWidth: Measure = (text, size, bold) => {
  const table = bold ? BOLD : REGULAR
  let total = 0
  for (const character of text.normalize('NFC')) {
    const base = character.normalize('NFD')[0] ?? character
    const code = base.codePointAt(0) ?? 63
    if (character === '€') total += 556
    else if (character === '•') total += 350
    else if (code >= 32 && code <= 126) total += table[code - 32] ?? 556
    else total += 556
  }
  return (total * size) / 1000
}

const escape = (value: string): string => value.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')

function colour(hex: string): string {
  const value = hex.replace('#', '')
  const part = (at: number) => (parseInt(value.slice(at, at + 2), 16) / 255).toFixed(3)
  return `${part(0)} ${part(2)} ${part(4)}`
}

const number = (value: number): string => (Math.round(value * 100) / 100).toString()

function content(ops: Op[], pageHeight: number): string {
  const lines: string[] = []
  for (const op of ops) {
    if (op.kind === 'rect') {
      lines.push(`${colour(op.colour)} rg ${number(op.x)} ${number(pageHeight - op.y - op.height)} ${number(op.width)} ${number(op.height)} re f`)
    } else if (op.kind === 'line') {
      lines.push(`${colour(op.colour)} RG ${number(op.width)} w ${number(op.x1)} ${number(pageHeight - op.y1)} m ${number(op.x2)} ${number(pageHeight - op.y2)} l S`)
    } else {
      const shown = pdfText(op.text)
      const x = op.align === 'right' ? op.x - helveticaWidth(op.text, op.size, op.bold) : op.x
      lines.push(`BT /${op.bold ? 'F2' : 'F1'} ${number(op.size)} Tf ${colour(op.colour)} rg ${number(x)} ${number(pageHeight - op.y)} Td (${escape(shown)}) Tj ET`)
    }
  }
  return lines.join('\n')
}

export interface PdfInfo {
  title: string
  author?: string
  created?: Date
}

const pdfDate = (date: Date): string => {
  const two = (value: number) => String(value).padStart(2, '0')
  return `D:${date.getUTCFullYear()}${two(date.getUTCMonth() + 1)}${two(date.getUTCDate())}${two(date.getUTCHours())}${two(date.getUTCMinutes())}${two(date.getUTCSeconds())}Z`
}

/** The file: every character of the text below is one byte (the text only holds characters of Latin-1) */
export function writePdf(layout: Layout, info: PdfInfo): Uint8Array<ArrayBuffer> {
  const objects: string[] = []
  const add = (body: string): number => objects.push(body)

  // 1 catalog, 2 pages, 3 and 4 the fonts, 5 the information; then a page and its content for every page
  add('<< /Type /Catalog /Pages 2 0 R >>')
  add('') // the pages: filled in below, when the ids of the pages are known
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>')
  add(`<< /Title (${escape(pdfText(info.title))}) /Producer (Delivery robot)${info.author ? ` /Author (${escape(pdfText(info.author))})` : ''} /CreationDate (${pdfDate(info.created ?? new Date())}) >>`)

  const pageIds: number[] = []
  for (const page of layout.pages) {
    const stream = content(page.ops, page.height)
    const contentId = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`)
    const pageId = add(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${number(layout.width)} ${number(page.height)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentId} 0 R >>`,
    )
    pageIds.push(pageId)
  }
  objects[1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`

  let file = '%PDF-1.4\n%âãÏÓ\n'
  const offsets: number[] = []
  objects.forEach((body, index) => {
    offsets.push(file.length)
    file += `${index + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = file.length
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets) file += `${String(offset).padStart(10, '0')} 00000 n \n`
  file += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`

  const bytes = new Uint8Array(file.length)
  for (let index = 0; index < file.length; index++) bytes[index] = file.charCodeAt(index) & 0xff
  return bytes
}
