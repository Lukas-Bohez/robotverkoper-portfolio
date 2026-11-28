/**
 * A document on paper: one description of what is on it (`PaperDocument`), and one layout (`layoutPaper`) that turns it into
 * things to draw (text, rectangles, lines). The PDF writer (pdf.ts) and the canvas of the PNG (png.ts) both draw these
 * things, so the two files look the same, and nothing here needs a browser: it is plain code that tests can run.
 *
 * Measures are in points (1/72 inch), the origin is the top left corner. A text sits on its baseline.
 */

export interface PaperRow {
  label: string
  value: string
}

export interface PaperTable {
  head: string[]
  rows: string[][]
  /** The width of each column as a part of the width of the table (together 1) */
  widths: number[]
  align: ('left' | 'right')[]
  /** A last row in bold, under a line (the total) */
  total?: string[]
}

export interface PaperSection {
  heading: string
  rows?: PaperRow[]
  paragraphs?: string[]
  table?: PaperTable
  /** A list of short lines, each with a dot in front */
  lines?: string[]
}

export interface PaperDocument {
  title: string
  subtitle: string
  sections: PaperSection[]
  footer: string
}

export type Op =
  | { kind: 'text'; x: number; y: number; text: string; size: number; bold: boolean; colour: string; align?: 'left' | 'right' }
  | { kind: 'rect'; x: number; y: number; width: number; height: number; colour: string }
  | { kind: 'line'; x1: number; y1: number; x2: number; y2: number; width: number; colour: string }

/** How wide a text is in this font, at this size */
export type Measure = (text: string, size: number, bold: boolean) => number

export interface PaperPage {
  ops: Op[]
  height: number
}

export interface Layout {
  width: number
  pages: PaperPage[]
}

export interface LayoutOptions {
  width: number
  /** The height of a page; null: one long page, as high as the content is (for a picture) */
  height: number | null
  margin: number
  measure: Measure
  /** The words next to the page number at the bottom of a page ("Pagina 1 van 2"); not used on one long page */
  pageLabel?: (page: number, pages: number) => string
}

export const A4 = { width: 595, height: 842 } as const

export const COLOURS = {
  text: '#111827',
  muted: '#6B7280',
  rule: '#D1D5DB',
  head: '#F3F4F6',
  accent: '#1F2937',
} as const

const SIZE = { title: 20, subtitle: 10, heading: 12, label: 9, body: 10, small: 8 } as const
const LINE = 1.35
/** What the bottom of every page keeps free for the footer */
const FOOTER_HEIGHT = 42
const LABEL_WIDTH = 150

/** Cuts a text into lines that are not wider than `maxWidth`; a new line in the text stays a new line. */
export function wrapText(text: string, maxWidth: number, size: number, bold: boolean, measure: Measure): string[] {
  const lines: string[] = []
  for (const paragraph of text.split(/\r?\n/)) {
    if (paragraph.trim() === '') {
      lines.push('')
      continue
    }
    let current = ''
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const candidate = current ? `${current} ${word}` : word
      if (measure(candidate, size, bold) <= maxWidth) {
        current = candidate
        continue
      }
      if (current) {
        lines.push(current)
        current = ''
      }
      // A word that is wider than a line (a long number, a web address): cut it where it no longer fits
      let rest = word
      while (measure(rest, size, bold) > maxWidth && rest.length > 1) {
        let low = 1
        let high = rest.length - 1
        while (low < high) {
          const middle = Math.ceil((low + high) / 2)
          if (measure(rest.slice(0, middle), size, bold) <= maxWidth) low = middle
          else high = middle - 1
        }
        lines.push(rest.slice(0, low))
        rest = rest.slice(low)
      }
      current = rest
    }
    lines.push(current)
  }
  return lines
}

export function layoutPaper(doc: PaperDocument, options: LayoutOptions): Layout {
  const { width, height, margin, measure } = options
  const inner = width - margin * 2
  const pages: PaperPage[] = []
  let ops: Op[] = []
  let y = margin

  const finishPage = (pageHeight: number) => {
    pages.push({ ops, height: pageHeight })
    ops = []
  }
  const startPage = () => {
    y = margin
  }
  /** Room for this much; if not, the next page */
  const ensure = (needed: number) => {
    if (height === null) return
    if (y + needed > height - margin - FOOTER_HEIGHT && y > margin) {
      finishPage(height)
      startPage()
    }
  }
  const text = (x: number, baseline: number, value: string, size: number, bold = false, colour: string = COLOURS.text, align: 'left' | 'right' = 'left') => {
    if (value !== '') ops.push({ kind: 'text', x, y: baseline, text: value, size, bold, colour, align })
  }
  const rule = (at: number, colour: string = COLOURS.rule, thickness = 0.75) =>
    ops.push({ kind: 'line', x1: margin, y1: at, x2: width - margin, y2: at, width: thickness, colour })
  const wrap = (value: string, maxWidth: number, size: number, bold = false) => wrapText(value, maxWidth, size, bold, measure)

  // ---- the title
  for (const line of wrap(doc.title, inner, SIZE.title, true)) {
    y += SIZE.title * 1.1
    text(margin, y, line, SIZE.title, true, COLOURS.accent)
    y += 4
  }
  for (const line of wrap(doc.subtitle, inner, SIZE.subtitle)) {
    y += SIZE.subtitle * LINE
    text(margin, y, line, SIZE.subtitle, false, COLOURS.muted)
  }
  y += 10
  rule(y, COLOURS.accent, 1.5)
  y += 8

  // ---- the sections
  for (const section of doc.sections) {
    ensure(SIZE.heading * 3 + SIZE.body * LINE * 2)
    y += 10
    y += SIZE.heading
    text(margin, y, section.heading, SIZE.heading, true, COLOURS.accent)
    y += 4
    rule(y)
    y += 4

    for (const row of section.rows ?? []) {
      const labels = wrap(row.label, LABEL_WIDTH - 10, SIZE.label, true)
      const values = wrap(row.value, inner - LABEL_WIDTH, SIZE.body)
      const count = Math.max(labels.length, values.length)
      ensure(count * SIZE.body * LINE + 4)
      labels.forEach((line, index) => text(margin, y + SIZE.body * LINE * (index + 1) - 2, line, SIZE.label, true, COLOURS.muted))
      values.forEach((line, index) => text(margin + LABEL_WIDTH, y + SIZE.body * LINE * (index + 1) - 2, line, SIZE.body))
      y += count * SIZE.body * LINE + 4
    }

    for (const paragraph of section.paragraphs ?? []) {
      for (const line of wrap(paragraph, inner, SIZE.body)) {
        ensure(SIZE.body * LINE)
        y += SIZE.body * LINE
        text(margin, y - 2, line, SIZE.body)
      }
      y += 4
    }

    for (const item of section.lines ?? []) {
      const lines = wrap(item, inner - 12, SIZE.body)
      ensure(lines.length * SIZE.body * LINE)
      lines.forEach((line, index) => {
        y += SIZE.body * LINE
        if (index === 0) text(margin + 2, y - 2, '•', SIZE.body)
        text(margin + 12, y - 2, line, SIZE.body)
      })
      y += 2
    }

    if (section.table) {
      const table = section.table
      const widths = table.widths.map((part) => part * inner)
      const starts = widths.map((_, index) => margin + widths.slice(0, index).reduce((sum, w) => sum + w, 0))
      const cellX = (column: number) => (table.align[column] === 'right' ? starts[column]! + widths[column]! - 4 : starts[column]! + 4)
      const drawRow = (cells: string[], bold: boolean, size: number) => {
        const wrapped = cells.map((cell, column) => wrap(cell, widths[column]! - 8, size, bold))
        const count = Math.max(...wrapped.map((cell) => cell.length), 1)
        ensure(count * size * LINE + 6)
        wrapped.forEach((cell, column) =>
          cell.forEach((line, index) =>
            text(cellX(column), y + size * LINE * (index + 1) + 1, line, size, bold, COLOURS.text, table.align[column] ?? 'left'),
          ),
        )
        y += count * size * LINE + 6
      }
      // the head, on a grey bar
      ensure(SIZE.label * LINE + 14)
      ops.push({ kind: 'rect', x: margin, y, width: inner, height: SIZE.label * LINE + 6, colour: COLOURS.head })
      table.head.forEach((cell, column) =>
        text(cellX(column), y + SIZE.label * LINE + 1, cell, SIZE.label, true, COLOURS.muted, table.align[column] ?? 'left'),
      )
      y += SIZE.label * LINE + 6
      for (const cells of table.rows) {
        drawRow(cells, false, SIZE.body)
        rule(y - 1)
      }
      if (table.total) {
        rule(y, COLOURS.accent, 1)
        drawRow(table.total, true, SIZE.body)
      }
    }
  }

  // ---- the footer: on every page of a document, once at the end of one long page
  const footerLines = wrap(doc.footer, inner, SIZE.small)
  const drawFooter = (top: number) => {
    rule(top)
    footerLines.forEach((line, index) => text(margin, top + 12 + index * SIZE.small * LINE, line, SIZE.small, false, COLOURS.muted))
  }
  if (height === null) {
    y += 16
    drawFooter(y)
    finishPage(y + 12 + footerLines.length * SIZE.small * LINE + margin)
  } else {
    finishPage(height)
    const count = pages.length
    pages.forEach((page, index) => {
      ops = page.ops
      drawFooter(height - margin - FOOTER_HEIGHT + 8)
      if (options.pageLabel) text(width - margin, height - margin + 2, options.pageLabel(index + 1, count), SIZE.small, false, COLOURS.muted, 'right')
    })
  }
  return { width, pages }
}
