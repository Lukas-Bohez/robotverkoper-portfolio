import { describe, expect, it, vi } from 'vitest'
import type { Defect } from '@/api/types'
import { cargoAboard, defectActions } from '../defectActions'

const ALL = () => true
const t = (key: string) => key

/** Only the fields the actions look at */
function defect(extra: Record<string, unknown> = {}): Defect {
  return { id: 'd1', status: 'OPEN', assignedTo: null, callRequestedAt: null, checklistDone: [], condition: null, ...extra } as unknown as Defect
}

function build(d: Defect, can: (permission: string) => boolean = ALL, onDetailsPage = false) {
  const openDialog = vi.fn()
  const removeCargo = vi.fn()
  const actions = defectActions(d, { t, can, onDetailsPage, openDialog, removeCargo })
  const keys = actions.filter(action => action.when !== false).map(action => action.key)
  return { actions, keys, openDialog, removeCargo }
}

describe('defectActions: one list for every screen', () => {
  it('offers the same actions in the same order for an open defect', () => {
    expect(build(defect()).keys).toEqual(['details', 'assign', 'call', 'replace', 'close'])
  })

  it('has no "details" on the page of the defect itself', () => {
    expect(build(defect(), ALL, true).keys).not.toContain('details')
  })

  it('offers "food out" only while there is food aboard that was not taken out yet', () => {
    const food = { condition: { hasCargo: true } }
    expect(build(defect(food)).keys).toContain('cargo')
    expect(build(defect({ ...food, checklistDone: ['cargo_removed'] })).keys).not.toContain('cargo')
    expect(build(defect()).keys).not.toContain('cargo')
    expect(cargoAboard(defect(food))).toBe(true)
  })

  it('puts the food action before replacing and closing, and runs the quick action without a popup', () => {
    const { keys, actions, removeCargo, openDialog } = build(defect({ condition: { hasCargo: true } }))
    expect(keys).toEqual(['details', 'assign', 'call', 'cargo', 'replace', 'close'])
    actions.find(action => action.key === 'cargo')?.onSelect?.()
    expect(removeCargo).toHaveBeenCalledOnce()
    expect(openDialog).not.toHaveBeenCalled()
  })

  it('lets the dispatcher choose a technician, also when calling', () => {
    const { actions, openDialog } = build(defect())
    actions.find(action => action.key === 'assign')?.onSelect?.()
    actions.find(action => action.key === 'call')?.onSelect?.()
    expect(openDialog.mock.calls.map(call => call[0])).toEqual(['assign', 'call'])
  })

  it('names the actions after what already happened', () => {
    const { actions } = build(defect({ assignedTo: 'bob@x.test', callRequestedAt: '2026-10-26T10:00:00Z' }))
    expect(actions.find(action => action.key === 'assign')?.label).toBe('defect.assign.change')
    expect(actions.find(action => action.key === 'call')?.label).toBe('defect.callAgain')
  })

  it('follows the rights: a technician without the right to call or replace sees neither', () => {
    const { keys } = build(defect(), permission => permission === 'defects:close')
    expect(keys).toEqual(['details', 'close'])
  })

  it('offers reopening only for a repaired defect', () => {
    expect(build(defect({ status: 'CLOSED' })).keys).toEqual(['details', 'reopen'])
    expect(build(defect({ status: 'REPLACED' })).keys).toEqual(['details'])
  })
})
