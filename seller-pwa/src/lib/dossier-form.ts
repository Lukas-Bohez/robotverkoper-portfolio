import type { DossierItem, DossierStatus } from '@/api/types'
import type { DossierItemInput } from '@/graphql/dossiers.query'

/** The most lines of lost goods in one dossier (the same number as the API: a list, not an inventory) */
export const MAX_ITEMS = 30

/** One line of what was lost, as the fields of the form hold it: text, straight from the inputs */
export interface ItemRow {
  description: string
  quantity: string
  value: string
}

export const emptyRow = (): ItemRow => ({ description: '', quantity: '1', value: '' })

export interface DossierDraft {
  status: DossierStatus
  outcomeNote: string
  place: string
  policeReference: string
  description: string
  items: ItemRow[]
}

const draftFields = ['status', 'outcomeNote', 'place', 'policeReference', 'description', 'items'] as const
export type DraftField = typeof draftFields[number]
export type DraftChoices = Partial<Record<DraftField, 'draft' | 'latest'>>

/** Rebase a draft onto the latest version. The goods list is one field, since its rows have no persistent IDs. */
export function mergeDossierDraft(base: DossierDraft, draft: DossierDraft, latest: DossierDraft, choices: DraftChoices) {
  const result = { ...latest }
  const conflicts: DraftField[] = []

  function mergeField<K extends DraftField>(field: K) {
    const saved = JSON.stringify(base[field])
    const local = JSON.stringify(draft[field])
    const remote = JSON.stringify(latest[field])
    if (local === saved || local === remote) return
    if (remote === saved) {
      result[field] = draft[field]
      return
    }

    conflicts.push(field)
    if (choices[field] === 'draft') result[field] = draft[field]
  }

  draftFields.forEach(mergeField)
  return { result, conflicts }
}

/** The lines of a dossier as rows of the form, to change them */
export function rowsOf(items: readonly DossierItem[]): ItemRow[] {
  return items.map(item => ({
    description: item.description,
    quantity: String(item.quantity),
    value: item.value == null ? '' : String(item.value),
  }))
}

/** "12,50" and "12.50" are both twelve euro fifty. Nothing, or something that is not an amount, is no amount. */
export function parseMoney(text: string): number | null {
  const cleaned = text.trim().replace(/\s/g, '').replace(',', '.')
  if (cleaned === '') return null
  const value = Number(cleaned)
  return Number.isFinite(value) && value >= 0 ? Math.round(value * 100) / 100 : null
}

/** The lines the API gets. A row without a description is an empty row of the form and is left out. */
export function itemsOf(rows: readonly ItemRow[]): DossierItemInput[] {
  return rows
    .filter(row => row.description.trim() !== '')
    .map(row => {
      const quantity = Math.floor(Number(row.quantity))
      return {
        description: row.description.trim(),
        quantity: Number.isFinite(quantity) && quantity >= 1 ? Math.min(quantity, 9999) : 1,
        value: parseMoney(row.value),
      }
    })
}

/** The value of an `<input type="datetime-local">`: the time on the wall of the person, without a time zone */
export function localInputValue(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** What the person typed in such an input as the moment the API wants (UTC); undefined when nothing valid was typed */
export function isoFromLocalInput(value: string): string | undefined {
  if (!value) return undefined
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString()
}
