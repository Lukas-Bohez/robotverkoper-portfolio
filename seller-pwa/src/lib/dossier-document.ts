import type { Dossier, DossierStatus } from '@/api/types'
import { layoutPaper, A4, type PaperDocument, type PaperSection } from './paper'
import { helveticaWidth, writePdf } from './pdf'
import { renderPng } from './png'
import type { BadgeColor } from './status'

/** The words and the language of the reader: the same function that the screens use (`t` of vue-i18n) */
export interface DocumentWords {
  t: (key: string, params?: Record<string, unknown>) => string
  locale: string
}

const INTL: Record<string, string> = { nl: 'nl-BE', en: 'en-GB', fr: 'fr-BE', de: 'de-DE' }
const intl = (locale: string) => INTL[locale] ?? locale

export function formatDateTime(iso: string | Date, locale: string): string {
  return new Intl.DateTimeFormat(intl(locale), { dateStyle: 'long', timeStyle: 'short' }).format(new Date(iso))
}

export function formatMoney(value: number, locale: string): string {
  return new Intl.NumberFormat(intl(locale), { style: 'currency', currency: 'EUR' }).format(value)
}

/** The colour of the badge of what happened with what was lost */
export function dossierStatusColor(status: DossierStatus): BadgeColor {
  return { OPEN: 'warning', RECOVERED: 'success', NOT_RECOVERED: 'error', CLOSED: 'neutral' }[status] as BadgeColor
}

/** The name of the file to download: the number of the dossier, DOS-2026-0007.pdf */
export function dossierFileName(dossier: Pick<Dossier, 'reference'>, extension: 'pdf' | 'png'): string {
  return `${dossier.reference.replace(/[^A-Za-z0-9-]/g, '_')}.${extension}`
}

/**
 * What goes on the paper for the insurance and the police, in the language of the reader. They ask for the same things:
 * what was lost, where, when, by whom it was found out, what happened with it. The dossier is complete without the rest
 * of the website: the robot is named by its number, and the company by its name.
 */
export function buildDossierDocument(dossier: Dossier, words: DocumentWords): PaperDocument {
  const { t, locale } = words
  const none = t('dossier.doc.none')
  const unknown = t('dossier.doc.unknown')
  const theft = dossier.kind === 'THEFT'

  const position = dossier.location
    ? [dossier.location.address, `GPS ${dossier.location.geometry.coordinates[1]?.toFixed(5)}, ${dossier.location.geometry.coordinates[0]?.toFixed(5)}`].join(', ')
    : unknown
  const confirmation = dossier.locationConfirmed
  const locationEvidence = confirmation == null
    ? position
    : position + ' · ' + t(confirmation ? 'incident.matches' : 'incident.doesNotMatch')

  const happened: PaperSection = {
    heading: t('dossier.doc.whatHappened'),
    rows: [
      { label: t('dossier.doc.kind'), value: t(`dossier.kind.${dossier.kind}`) },
      { label: t('dossier.doc.when'), value: formatDateTime(dossier.occurredAt, locale) },
      { label: t('dossier.doc.where'), value: dossier.place || none },
      { label: t('dossier.doc.position'), value: locationEvidence },
      { label: t('dossier.doc.description'), value: dossier.description || none },
    ],
  }

  const robot: PaperSection = {
    heading: t('dossier.doc.robot'),
    rows: [
      { label: t('dossier.doc.robotName'), value: dossier.robotName },
      { label: t('dossier.doc.robotSerial'), value: dossier.robotSerial },
      { label: t('dossier.doc.model'), value: dossier.modelName || unknown },
      { label: t('dossier.doc.company'), value: dossier.companyName || unknown },
      { label: t('dossier.doc.lastSeen'), value: dossier.lastSeenAt ? formatDateTime(dossier.lastSeenAt, locale) : unknown },
    ],
  }

  // What was lost: the robot itself for a theft, and the goods. A value only counts where one was given.
  const rows: string[][] = []
  if (theft) rows.push([t('dossier.doc.robotItem', { name: dossier.robotName, serial: dossier.robotSerial }), '1', ''])
  for (const item of dossier.items) {
    rows.push([item.description, String(item.quantity), item.value != null ? formatMoney(item.value, locale) : ''])
  }
  const valued = dossier.items.filter((item) => item.value != null)
  const lost: PaperSection = { heading: t('dossier.doc.lost') }
  if (rows.length === 0) {
    lost.paragraphs = [t('dossier.doc.noItems')]
  } else {
    lost.table = {
      head: [t('dossier.doc.colWhat'), t('dossier.doc.colCount'), t('dossier.doc.colValue')],
      rows,
      widths: [0.6, 0.14, 0.26],
      align: ['left', 'right', 'right'],
      total:
        valued.length > 0
          ? [t('dossier.doc.total'), '', formatMoney(valued.reduce((sum, item) => sum + (item.value ?? 0), 0), locale)]
          : undefined,
    }
  }

  const outcome: PaperSection = {
    heading: t('dossier.doc.outcome'),
    rows: [
      { label: t('dossier.doc.status'), value: t(`dossier.status.${dossier.status}`) },
      { label: t('dossier.doc.outcomeNote'), value: dossier.outcomeNote || none },
      { label: t('dossier.doc.police'), value: dossier.policeReference || t('dossier.doc.policeNone') },
      ...(theft
        ? [
            {
              label: t('dossier.doc.replacement'),
              value: dossier.replacement ? `${dossier.replacement.name} (${dossier.replacement.serial})` : t('dossier.doc.notReplaced'),
            },
          ]
        : []),
    ],
  }

  const history: PaperSection = {
    heading: t('dossier.doc.history'),
    lines: dossier.history.map((event) => {
      const what =
        event.kind === 'status'
          ? t('dossier.doc.eventStatus', { status: t(`dossier.status.${event.note ?? 'OPEN'}`) })
          : event.kind === 'updated'
            ? t('dossier.doc.eventUpdated')
            : t('dossier.doc.eventCreated')
      return `${formatDateTime(event.at, locale)} · ${event.by} · ${what}`
    }),
  }

  return {
    title: t(theft ? 'dossier.doc.titleTheft' : 'dossier.doc.titleLoss'),
    subtitle: t('dossier.doc.subtitle', { reference: dossier.reference, date: formatDateTime(dossier.createdAt ?? dossier.occurredAt, locale) }),
    sections: [happened, robot, lost, outcome, history],
    footer: t('dossier.doc.footer', { by: dossier.reportedBy }),
  }
}

/** The picture of the dossier (PNG): the same document, on one long page, sharp enough to print */
export function dossierPng(dossier: Dossier, words: DocumentWords): Promise<Blob> {
  return renderPng(buildDossierDocument(dossier, words))
}

/** The PDF of the dossier: A4 pages, real text, the number of the page at the bottom */
export function dossierPdf(dossier: Dossier, words: DocumentWords): Uint8Array<ArrayBuffer> {
  const doc = buildDossierDocument(dossier, words)
  const layout = layoutPaper(doc, {
    width: A4.width,
    height: A4.height,
    margin: 48,
    measure: helveticaWidth,
    pageLabel: (page, pages) => words.t('dossier.doc.page', { n: page, total: pages }),
  })
  return writePdf(layout, { title: `${doc.title} ${dossier.reference}`, author: dossier.reportedBy, created: new Date(dossier.createdAt ?? dossier.occurredAt) })
}
