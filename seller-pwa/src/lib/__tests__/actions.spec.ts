import { describe, expect, it, vi } from 'vitest'
import { menuGroups, menuSize, type MenuAction } from '../actions'

const action = (key: string, changes: Partial<MenuAction> = {}): MenuAction => ({ key, label: key, ...changes })

describe('the ⋯ menu of a row or a page', () => {
  it('shows the actions that apply, in the order they were given', () => {
    const groups = menuGroups([action('details'), action('replace'), action('close')])
    expect(groups).toHaveLength(1)
    expect(groups[0]?.map(item => item.label)).toEqual(['details', 'replace', 'close'])
  })

  it('leaves out an action that does not apply (no right, wrong state)', () => {
    const groups = menuGroups([action('replace', { when: false }), action('close', { when: true }), action('details')])
    expect(groups[0]?.map(item => item.label)).toEqual(['close', 'details'])
  })

  it('puts the dangerous actions last, in a group of their own, in red', () => {
    const groups = menuGroups([action('archive', { danger: true }), action('details'), action('qr')])
    expect(groups).toHaveLength(2)
    expect(groups[0]?.map(item => item.label)).toEqual(['details', 'qr'])
    expect(groups[1]?.map(item => item.label)).toEqual(['archive'])
    expect(groups[1]?.[0]?.color).toBe('error')
    expect(groups[0]?.[0]?.color).toBeUndefined()
  })

  it('makes no group when nothing applies, so there is no menu at all', () => {
    expect(menuGroups([action('close', { when: false })])).toEqual([])
    expect(menuGroups([])).toEqual([])
    expect(menuSize([action('close', { when: false })])).toBe(0)
    expect(menuSize([action('a'), action('b', { danger: true }), action('c', { when: false })])).toBe(2)
  })

  it('keeps a link, an icon and a disabled flag, and runs the handler when it is chosen', () => {
    const run = vi.fn()
    const [group] = menuGroups([
      action('replace', { to: { name: 'replace', params: { id: '1' } }, icon: 'i-lucide-qr-code' }),
      action('close', { onSelect: run, disabled: true }),
    ])
    expect(group?.[0]).toMatchObject({ to: { name: 'replace' }, icon: 'i-lucide-qr-code' })
    expect(group?.[1]?.disabled).toBe(true)
    group?.[1]?.onSelect?.(new Event('select'))
    expect(run).toHaveBeenCalledTimes(1)
  })
})
