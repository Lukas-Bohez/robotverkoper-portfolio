import { describe, expect, it } from 'vitest'
import { emptyRow, isoFromLocalInput, itemsOf, localInputValue, mergeDossierDraft, parseMoney, rowsOf, type DossierDraft } from '../dossier-form'

describe('parseMoney', () => {
  it.each([
    ['12,50', 12.5],
    ['12.50', 12.5],
    ['  1 200 ', 1200],
    ['0', 0],
    ['3.456', 3.46],
  ])('reads %j as %d', (text, expected) => {
    expect(parseMoney(text)).toBe(expected)
  })

  it.each(['', '  ', 'veel', '-5', 'NaN'])('reads %j as no amount', text => {
    expect(parseMoney(text)).toBeNull()
  })
})

describe('itemsOf', () => {
  it('leaves out the empty rows of the form and trims the rest', () => {
    expect(
      itemsOf([
        { description: '  Twee pizza’s ', quantity: '2', value: '24,00' },
        emptyRow(),
        { description: '   ', quantity: '5', value: '9' },
      ]),
    ).toEqual([{ description: 'Twee pizza’s', quantity: 2, value: 24 }])
  })

  it('makes a count of one of anything that is not a whole number from one up', () => {
    expect(itemsOf([{ description: 'Doos', quantity: '', value: '' }])[0]!.quantity).toBe(1)
    expect(itemsOf([{ description: 'Doos', quantity: '0', value: '' }])[0]!.quantity).toBe(1)
    expect(itemsOf([{ description: 'Doos', quantity: '-3', value: '' }])[0]!.quantity).toBe(1)
    expect(itemsOf([{ description: 'Doos', quantity: '2.9', value: '' }])[0]!.quantity).toBe(2)
    expect(itemsOf([{ description: 'Doos', quantity: '999999', value: '' }])[0]!.quantity).toBe(9999)
  })

  it('has no value for a line without an amount', () => {
    expect(itemsOf([{ description: 'Doos', quantity: '1', value: '' }])[0]!.value).toBeNull()
  })
})

describe('rowsOf', () => {
  it('turns the lines of a dossier into rows to change, and back', () => {
    const items = [
      { description: 'Twee pizza’s', quantity: 2, value: 24 },
      { description: 'Doos', quantity: 1, value: null },
    ]
    const rows = rowsOf(items)
    expect(rows).toEqual([
      { description: 'Twee pizza’s', quantity: '2', value: '24' },
      { description: 'Doos', quantity: '1', value: '' },
    ])
    expect(itemsOf(rows)).toEqual(items)
  })
})

describe('mergeDossierDraft', () => {
  const base: DossierDraft = {
    status: 'OPEN', outcomeNote: '', place: '', policeReference: '', description: 'Original report', items: [],
  }

  it('keeps disjoint edits from both versions', () => {
    const draft = { ...base, place: 'Local note' }
    const latest = { ...base, policeReference: 'PV-42' }
    expect(mergeDossierDraft(base, draft, latest, {})).toEqual({
      result: { ...base, place: 'Local note', policeReference: 'PV-42' }, conflicts: [],
    })
  })

  it('treats identical edits as already merged', () => {
    const latest = { ...base, place: 'Same location' }
    expect(mergeDossierDraft(base, { ...latest }, latest, {})).toEqual({ result: latest, conflicts: [] })
  })

  it('requires choices for overlapping fields and treats goods as a complete list', () => {
    const localItems = [{ description: 'Bag', quantity: '2', value: '' }]
    const remoteItems = [{ description: 'Box', quantity: '1', value: '' }]
    const draft = { ...base, place: 'Draft', items: localItems }
    const latest = { ...base, place: 'Server', items: remoteItems }
    expect(mergeDossierDraft(base, draft, latest, {})).toEqual({
      result: latest, conflicts: ['place', 'items'],
    })
    expect(mergeDossierDraft(base, draft, latest, { place: 'draft', items: 'latest' })).toEqual({
      result: { ...latest, place: 'Draft' }, conflicts: ['place', 'items'],
    })
  })
})

describe('the moment of an input of type datetime-local', () => {
  it('writes the time on the wall without a time zone', () => {
    expect(localInputValue(new Date(2026, 9, 29, 9, 5))).toBe('2026-10-29T09:05')
  })

  it('reads it back as the same moment', () => {
    const iso = isoFromLocalInput('2026-10-29T09:05')!
    expect(new Date(iso).getTime()).toBe(new Date(2026, 9, 29, 9, 5).getTime())
  })

  it('has no moment for nothing or nonsense', () => {
    expect(isoFromLocalInput('')).toBeUndefined()
    expect(isoFromLocalInput('gisteren')).toBeUndefined()
  })
})
