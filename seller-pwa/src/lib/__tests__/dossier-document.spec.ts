import { createI18n } from 'vue-i18n'
import { describe, expect, it } from 'vitest'
import type { Dossier } from '@/api/types'
import de from '@/locales/de.json'
import en from '@/locales/en.json'
import fr from '@/locales/fr.json'
import nl from '@/locales/nl.json'
import {
  buildDossierDocument,
  dossierFileName,
  dossierPdf,
  dossierPng,
  dossierStatusColor,
  formatMoney,
  type DocumentWords,
} from '../dossier-document'
import type { PaperDocument, PaperSection } from '../paper'

const i18n = createI18n({ legacy: false, locale: 'nl', fallbackLocale: 'en', messages: { nl, en, fr, de } })
function words(locale: 'nl' | 'en' | 'fr' | 'de'): DocumentWords {
  return { t: ((key: string, params?: Record<string, unknown>) => i18n.global.t(key, params ?? {}, { locale })) as DocumentWords['t'], locale }
}

const dossier = (overrides: Partial<Dossier> = {}): Dossier =>
  ({
    id: 'd1',
    reference: 'DOS-2026-0007',
    kind: 'THEFT',
    status: 'OPEN',
    robotName: 'Food Robot 2',
    robotSerial: 'RBT-000212',
    modelName: 'Food Courier',
    companyName: 'Pizzeria Roma',
    lastSeenAt: '2026-10-29T08:30:00.000Z',
    occurredAt: '2026-10-29T09:00:00.000Z',
    createdAt: '2026-10-29T09:15:00.000Z',
    place: 'Kerkstraat 12, Brugge',
    location: { country: 'BE', address: 'Kerkstraat, Brugge', geometry: { type: 'Point', coordinates: [3.2247, 51.2093] } },
    description: 'De robot stond niet meer aan de laadpaal.',
    items: [
      { description: 'Twee pizza’s', quantity: 2, value: 24 },
      { description: 'Drankje', quantity: 1, value: 3.5 },
    ],
    outcomeNote: '',
    policeReference: null,
    history: [{ at: '2026-10-29T09:15:00.000Z', by: 'lukas@example.com', kind: 'created', note: null }],
    reportedBy: 'lukas@example.com',
    ...overrides,
  }) as Dossier

const section = (doc: PaperDocument, heading: string): PaperSection => {
  const found = doc.sections.find(item => item.heading === heading)
  if (!found) throw new Error(`no section ${heading}: ${doc.sections.map(item => item.heading).join(', ')}`)
  return found
}
const row = (found: PaperSection, label: string) => found.rows?.find(item => item.label === label)?.value

describe('buildDossierDocument', () => {
  it('says what happened, when, where and by whom it was found out: what the police asks for', () => {
    const doc = buildDossierDocument(dossier(), words('nl'))
    expect(doc.title).toBe('Dossier diefstal van een robot')
    expect(doc.subtitle).toContain('DOS-2026-0007')
    const happened = section(doc, 'Wat is er gebeurd')
    expect(row(happened, 'Soort')).toBe('Diefstal van de robot')
    expect(row(happened, 'Wanneer')).toContain('2026')
    expect(row(happened, 'Waar')).toBe('Kerkstraat 12, Brugge')
    expect(row(happened, 'GPS-plek van de robot (laatst gestuurd)')).toBe('Kerkstraat, Brugge, GPS 51.20930, 3.22470')
    expect(row(happened, 'Omschrijving')).toBe('De robot stond niet meer aan de laadpaal.')
    expect(doc.footer).toContain('lukas@example.com')
  })

  it('names the robot, its serial number, its model and its company, so the dossier stands on its own', () => {
    const robot = section(buildDossierDocument(dossier(), words('nl')), 'De robot')
    expect(row(robot, 'Naam')).toBe('Food Robot 2')
    expect(row(robot, 'Serienummer')).toBe('RBT-000212')
    expect(row(robot, 'Model')).toBe('Food Courier')
    expect(row(robot, 'Bedrijf')).toBe('Pizzeria Roma')
  })

  it('lists the robot itself as lost for a theft, with the goods under it and a total of what has a value', () => {
    const lost = section(buildDossierDocument(dossier(), words('nl')), 'Wat is er weg')
    expect(lost.table?.rows.map(cells => cells[0])).toEqual(['Food Robot 2 (de robot zelf, serienummer RBT-000212)', 'Twee pizza’s', 'Drankje'])
    expect(lost.table?.rows.map(cells => cells[1])).toEqual(['1', '2', '1'])
    expect(lost.table?.total?.[0]).toBe('Totaal')
    expect(lost.table?.total?.[2]).toBe(formatMoney(27.5, 'nl'))
  })

  it('lists only the goods for a loss: the robot is still there', () => {
    const lost = section(buildDossierDocument(dossier({ kind: 'LOSS' }), words('nl')), 'Wat is er weg')
    expect(lost.table?.rows.map(cells => cells[0])).toEqual(['Twee pizza’s', 'Drankje'])
  })

  it('says so when nothing besides the robot is known, and gives no total without values', () => {
    const none = section(buildDossierDocument(dossier({ kind: 'LOSS', items: [] }), words('nl')), 'Wat is er weg')
    expect(none.table).toBeUndefined()
    expect(none.paragraphs).toEqual(['Er zijn geen andere goederen opgegeven.'])
    const unvalued = section(buildDossierDocument(dossier({ items: [{ description: 'Doos', quantity: 1, value: null }] }), words('nl')), 'Wat is er weg')
    expect(unvalued.table?.total).toBeUndefined()
  })

  it('says what happened with it: the status, the explanation, the police report and the replacement', () => {
    const open = section(buildDossierDocument(dossier(), words('nl')), 'Wat is ermee gebeurd')
    expect(row(open, 'Status')).toBe('Open')
    expect(row(open, 'Proces-verbaal van de politie')).toBe('Geen nummer bekend')
    expect(row(open, 'Vervangende robot')).toBe('Nog niet vervangen')

    const done = section(
      buildDossierDocument(
        dossier({
          status: 'NOT_RECOVERED',
          outcomeNote: 'Na een week zoeken niet teruggevonden.',
          policeReference: 'BR.12.34.567890/2026',
          replacement: { id: 'r2', name: 'Food Robot 9', serial: 'RBT-000300' } as Dossier['replacement'],
        }),
        words('nl'),
      ),
      'Wat is ermee gebeurd',
    )
    expect(row(done, 'Status')).toBe('Niet teruggevonden')
    expect(row(done, 'Toelichting')).toBe('Na een week zoeken niet teruggevonden.')
    expect(row(done, 'Proces-verbaal van de politie')).toBe('BR.12.34.567890/2026')
    expect(row(done, 'Vervangende robot')).toBe('Food Robot 9 (RBT-000300)')
  })

  it('leaves the replacement out for a loss of goods: the robot was never gone', () => {
    const outcome = section(buildDossierDocument(dossier({ kind: 'LOSS' }), words('nl')), 'Wat is ermee gebeurd')
    expect(row(outcome, 'Vervangende robot')).toBeUndefined()
  })

  it('tells the history in words: made, changed, status changed', () => {
    const doc = buildDossierDocument(
      dossier({
        history: [
          { at: '2026-10-29T09:15:00.000Z', by: 'a@example.com', kind: 'created', note: null },
          { at: '2026-10-29T10:00:00.000Z', by: 'b@example.com', kind: 'updated', note: null },
          { at: '2026-10-30T10:00:00.000Z', by: 'c@example.com', kind: 'status', note: 'RECOVERED' },
        ],
      }),
      words('nl'),
    )
    const lines = section(doc, 'Verloop van het dossier').lines ?? []
    expect(lines).toHaveLength(3)
    expect(lines[0]).toContain('a@example.com · Dossier gemaakt')
    expect(lines[1]).toContain('b@example.com · Dossier aangepast')
    expect(lines[2]).toContain('c@example.com · Status veranderd naar Teruggevonden')
  })

  it('uses "unknown" or a dash where the platform did not know something', () => {
    const doc = buildDossierDocument(dossier({ location: null, lastSeenAt: null, modelName: null, place: null, description: '' }), words('nl'))
    expect(row(section(doc, 'Wat is er gebeurd'), 'GPS-plek van de robot (laatst gestuurd)')).toBe('Onbekend')
    expect(row(section(doc, 'Wat is er gebeurd'), 'Waar')).toBe('–')
    expect(row(section(doc, 'De robot'), 'Laatst iets gehoord van de robot')).toBe('Onbekend')
    expect(row(section(doc, 'De robot'), 'Model')).toBe('Onbekend')
  })

  it.each(['nl', 'en', 'fr', 'de'] as const)('speaks %s: every text of the document is a real text, not a key', language => {
    const doc = buildDossierDocument(dossier({ status: 'RECOVERED', policeReference: 'PV-1' }), words(language))
    const everything = [
      doc.title,
      doc.subtitle,
      doc.footer,
      ...doc.sections.flatMap(item => [item.heading, ...(item.rows ?? []).flatMap(r => [r.label, r.value]), ...(item.lines ?? [])]),
    ]
    expect(everything.filter(text => text.startsWith('dossier.'))).toEqual([])
    expect(doc.title).not.toBe('')
  })
})

describe('the files', () => {
  it('names a file after the number of the dossier', () => {
    expect(dossierFileName({ reference: 'DOS-2026-0007' }, 'pdf')).toBe('DOS-2026-0007.pdf')
    expect(dossierFileName({ reference: 'DOS 2026/7' }, 'png')).toBe('DOS_2026_7.png')
  })

  it('makes a PDF with the number of the dossier and the words of the reader in it', () => {
    const bytes = dossierPdf(dossier(), words('nl'))
    const text = Buffer.from(bytes).toString('latin1')
    expect(text.startsWith('%PDF-1.4')).toBe(true)
    expect(text).toContain('DOS-2026-0007')
    expect(text).toContain('Pizzeria Roma')
    expect(text).toContain('RBT-000212')
    expect(text).toContain('Pagina 1 van 1')
  })

  it('makes a PDF in the language of the reader', () => {
    const text = Buffer.from(dossierPdf(dossier(), words('fr'))).toString('latin1')
    expect(text).toContain('Page 1 sur 1')
    expect(text).toContain('Dossier : vol d\'un robot')
  })

  it('makes a PNG through the canvas', async () => {
    const written: string[] = []
    const context = {
      font: '', fillStyle: '', strokeStyle: '', lineWidth: 1, textAlign: 'left', textBaseline: 'alphabetic',
      fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {},
      fillText: (text: string) => void written.push(text),
      measureText: (text: string) => ({ width: text.length * 6 }),
    }
    const canvas = { width: 0, height: 0, getContext: () => context, toBlob: (callback: (blob: Blob | null) => void) => callback(new Blob(['x'], { type: 'image/png' })) }
    const original = document.createElement.bind(document)
    document.createElement = ((tag: string) => (tag === 'canvas' ? canvas : original(tag))) as typeof document.createElement
    try {
      const blob = await dossierPng(dossier(), words('nl'))
      expect(blob.type).toBe('image/png')
      expect(written).toContain('Dossier diefstal van een robot')
    } finally {
      document.createElement = original
    }
  })
})

describe('dossierStatusColor', () => {
  it('is yellow while open, green when recovered, red when not recovered and grey when closed', () => {
    expect(dossierStatusColor('OPEN')).toBe('warning')
    expect(dossierStatusColor('RECOVERED')).toBe('success')
    expect(dossierStatusColor('NOT_RECOVERED')).toBe('error')
    expect(dossierStatusColor('CLOSED')).toBe('neutral')
  })
})
