import { describe, expect, it } from 'vitest'
import { A4, layoutPaper, wrapText, type Measure, type PaperDocument } from '../paper'

/** Every character is half the size wide: at size 10 a character is 5 points, so lines are easy to count */
const measure: Measure = (text, size) => text.length * size * 0.5

describe('wrapText', () => {
  it('breaks a text between words, so no line is wider than the room', () => {
    // 40 points of room, 5 per character: 8 characters
    expect(wrapText('aaa bbb ccc', 40, 10, false, measure)).toEqual(['aaa bbb', 'ccc'])
  })

  it('keeps a new line of the text a new line, and an empty line empty', () => {
    expect(wrapText('first\nsecond\n\nfourth', 200, 10, false, measure)).toEqual(['first', 'second', '', 'fourth'])
  })

  it('cuts a word that is wider than a line where it no longer fits', () => {
    expect(wrapText('abcdefghij', 20, 10, false, measure)).toEqual(['abcd', 'efgh', 'ij'])
  })

  it('gives one empty line for nothing at all', () => {
    expect(wrapText('', 100, 10, false, measure)).toEqual([''])
  })
})

const doc = (overrides: Partial<PaperDocument> = {}): PaperDocument => ({
  title: 'Dossier',
  subtitle: 'DOS-2026-0001',
  sections: [{ heading: 'What', rows: [{ label: 'When', value: 'Today' }] }],
  footer: 'Made with care',
  ...overrides,
})

const manyRows = (count: number) => Array.from({ length: count }, (_, index) => ({ label: `Row ${index}`, value: `Value ${index}` }))

const texts = (layout: ReturnType<typeof layoutPaper>) =>
  layout.pages.flatMap(page => page.ops.flatMap(op => (op.kind === 'text' ? [op.text] : [])))

describe('layoutPaper', () => {
  const a4 = { width: A4.width, height: A4.height, margin: 48, measure }

  it('puts the title, the sections and the footer on one page when they fit', () => {
    const layout = layoutPaper(doc(), a4)
    expect(layout.pages).toHaveLength(1)
    expect(texts(layout)).toEqual(expect.arrayContaining(['Dossier', 'DOS-2026-0001', 'What', 'When', 'Today', 'Made with care']))
  })

  it('starts a new page when a page is full, and keeps everything inside the margins', () => {
    const layout = layoutPaper(doc({ sections: [{ heading: 'Many', rows: manyRows(120) }] }), a4)
    expect(layout.pages.length).toBeGreaterThan(1)
    for (const page of layout.pages) {
      expect(page.height).toBe(A4.height)
      for (const op of page.ops) {
        if (op.kind === 'text') {
          expect(op.y).toBeGreaterThan(0)
          expect(op.y).toBeLessThanOrEqual(A4.height - 48 + 2)
        }
      }
    }
    // Nothing is lost on the way: all rows are on some page
    const all = texts(layout)
    for (let index = 0; index < 120; index++) expect(all).toContain(`Value ${index}`)
  })

  it('puts the footer and the number of the page on every page', () => {
    const layout = layoutPaper(doc({ sections: [{ heading: 'Many', rows: manyRows(120) }] }), {
      ...a4,
      pageLabel: (page, pages) => `Page ${page} of ${pages}`,
    })
    const count = layout.pages.length
    layout.pages.forEach((page, index) => {
      const onPage = page.ops.flatMap(op => (op.kind === 'text' ? [op.text] : []))
      expect(onPage).toContain('Made with care')
      expect(onPage).toContain(`Page ${index + 1} of ${count}`)
    })
  })

  it('makes one long page without page breaks when no height is given (for a picture)', () => {
    const layout = layoutPaper(doc({ sections: [{ heading: 'Many', rows: manyRows(120) }] }), { ...a4, height: null })
    expect(layout.pages).toHaveLength(1)
    expect(layout.pages[0]!.height).toBeGreaterThan(A4.height)
  })

  it('wraps a long value over several lines next to its label', () => {
    const long = 'word '.repeat(80).trim()
    const layout = layoutPaper(doc({ sections: [{ heading: 'What', rows: [{ label: 'Description', value: long }] }] }), a4)
    const lines = texts(layout).filter(line => line.startsWith('word'))
    expect(lines.length).toBeGreaterThan(2)
    expect(lines.join(' ')).toBe(long)
  })

  it('draws a table with its head, the amounts to the right and the total in bold', () => {
    const layout = layoutPaper(
      doc({
        sections: [
          {
            heading: 'Lost',
            table: {
              head: ['What', 'Count', 'Value'],
              rows: [['Pizza', '2', '24,00']],
              widths: [0.6, 0.14, 0.26],
              align: ['left', 'right', 'right'],
              total: ['Total', '', '24,00'],
            },
          },
        ],
      }),
      a4,
    )
    const ops = layout.pages[0]!.ops.flatMap(op => (op.kind === 'text' ? [op] : []))
    const value = ops.find(op => op.text === '24,00' && !op.bold)
    const total = ops.find(op => op.text === 'Total')
    expect(value?.align).toBe('right')
    expect(total?.bold).toBe(true)
    expect(ops.find(op => op.text === 'Pizza')?.align).toBe('left')
    // the head sits on a grey bar
    expect(layout.pages[0]!.ops.some(op => op.kind === 'rect')).toBe(true)
  })

  it('draws a list with a dot in front of each line', () => {
    const layout = layoutPaper(doc({ sections: [{ heading: 'History', lines: ['one', 'two'] }] }), a4)
    expect(texts(layout).filter(line => line === '•')).toHaveLength(2)
  })
})
