import { describe, expect, it } from 'vitest'
import { A4, layoutPaper, type PaperDocument } from '../paper'
import { helveticaWidth, pdfText, writePdf } from '../pdf'

const doc = (rows = 3): PaperDocument => ({
  title: 'Dossier diefstal',
  subtitle: 'Nummer DOS-2026-0007',
  sections: [
    {
      heading: 'Wat is er gebeurd',
      rows: Array.from({ length: rows }, (_, index) => ({ label: `Rij ${index}`, value: `Waarde (${index}) met een \\ schuine streep, € 12,50 – “ok” en é` })),
    },
  ],
  footer: 'Opgemaakt met Robotverkoper',
})

const make = (rows?: number) => {
  const layout = layoutPaper(doc(rows), { width: A4.width, height: A4.height, margin: 48, measure: helveticaWidth })
  const bytes = writePdf(layout, { title: 'Dossier (DOS-2026-0007)', author: 'lukas@example.com', created: new Date('2026-10-29T12:00:00Z') })
  return { layout, bytes, text: Buffer.from(bytes).toString('latin1') }
}

describe('pdfText', () => {
  it('keeps what the font can show and turns the rest into a question mark', () => {
    expect(pdfText('abc é ü')).toBe('abc é ü')
    expect(pdfText('漢')).toBe('?')
  })

  it('maps the euro sign, the dash, the quotes and the bullet to their place in WinAnsi', () => {
    expect([...pdfText('€–“”•…')].map(c => c.charCodeAt(0))).toEqual([0x80, 0x96, 0x93, 0x94, 0x95, 0x85])
  })
})

describe('helveticaWidth', () => {
  it('knows that an i is narrower than a W, and that bold is wider', () => {
    expect(helveticaWidth('i', 10, false)).toBeLessThan(helveticaWidth('W', 10, false))
    expect(helveticaWidth('Totaal', 10, true)).toBeGreaterThan(helveticaWidth('Totaal', 10, false))
  })

  it('measures a letter with an accent as wide as the letter', () => {
    expect(helveticaWidth('é', 10, false)).toBe(helveticaWidth('e', 10, false))
  })

  it('grows with the size of the letters', () => {
    expect(helveticaWidth('abc', 20, false)).toBeCloseTo(helveticaWidth('abc', 10, false) * 2)
  })
})

describe('writePdf', () => {
  it('writes a PDF 1.4 file that starts and ends the way a viewer expects', () => {
    const { text, bytes } = make()
    expect(text.startsWith('%PDF-1.4\n')).toBe(true)
    expect(text.trimEnd().endsWith('%%EOF')).toBe(true)
    expect(bytes).toBeInstanceOf(Uint8Array)
  })

  it('points the cross-reference table at the exact place of every object', () => {
    const { text } = make(80)
    const start = Number(/startxref\n(\d+)\n%%EOF/.exec(text)![1])
    expect(text.slice(start, start + 4)).toBe('xref')
    const entries = [...text.slice(start).matchAll(/(\d{10}) 00000 n /g)].map(match => Number(match[1]))
    expect(entries.length).toBeGreaterThan(5)
    entries.forEach((offset, index) => expect(text.slice(offset).startsWith(`${index + 1} 0 obj`)).toBe(true))
    expect(text).toContain(`/Size ${entries.length + 1}`)
  })

  it('says how many pages there are, one page object for each', () => {
    const { text, layout } = make(80)
    expect(layout.pages.length).toBeGreaterThan(1)
    expect(text).toContain(`/Count ${layout.pages.length}`)
    expect(text.match(/\/Type \/Page /g)).toHaveLength(layout.pages.length)
  })

  it('gives every content stream the length it really has', () => {
    const { text } = make(80)
    const streams = [...text.matchAll(/<< \/Length (\d+) >>\nstream\n([\s\S]*?)\nendstream/g)]
    expect(streams.length).toBeGreaterThan(1)
    for (const [, length, body] of streams) expect(body!.length).toBe(Number(length))
  })

  it('writes the text as real text, with the characters that matter for a text string escaped', () => {
    const { text } = make()
    // ( ) and \ are escaped, the euro sign is the byte 0x80, the accent is the Latin-1 byte
    expect(text).toContain('Waarde \\(0\\) met een \\\\ schuine streep, \x80 12,50 \x96 \x93ok\x94 en \xe9')
  })

  it('puts the title, the author and the date in the information', () => {
    const { text } = make()
    expect(text).toContain('/Title (Dossier \\(DOS-2026-0007\\))')
    expect(text).toContain('/Author (lukas@example.com)')
    expect(text).toContain('/CreationDate (D:20261029120000Z)')
  })

  it('uses the two standard fonts, so nothing has to be embedded', () => {
    const { text } = make()
    expect(text).toContain('/BaseFont /Helvetica /Encoding /WinAnsiEncoding')
    expect(text).toContain('/BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding')
  })

  it('writes every byte as one byte', () => {
    const { text, bytes } = make()
    expect(bytes.length).toBe(text.length)
  })
})
