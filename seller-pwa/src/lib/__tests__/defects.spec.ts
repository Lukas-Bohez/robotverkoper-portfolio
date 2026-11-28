import { describe, expect, it } from 'vitest'
import type { Defect } from '@/api/types'
import {
  batteryHoursLeft,
  byDistance,
  byUrgency,
  cargoCleared,
  cargoNeedsHelp,
  checkSummary,
  checklistProgress,
  cleanCheckItems,
  foodSafeUntil,
  isMine,
  isWaitingForDeparture,
  MAX_CHECK_ITEMS,
  nextStep,
  timeline,
  walkingMinutes,
} from '../defects'

const defect = (changes: Partial<Defect> = {}): Defect =>
  ({
    id: 'd1',
    summary: 'Robot staat scheef',
    severity: 'MEDIUM',
    status: 'OPEN',
    reportedBy: 'docent@howest.be',
    assignedTo: null,
    createdAt: '2026-10-16T12:12:00.000Z',
    checklistDone: [],
    condition: null,
    distanceMeters: null,
    ...changes,
  }) as Defect

describe('food in the robot', () => {
  it('stays safe for 33 minutes after it went in', () => {
    expect(foodSafeUntil('2026-10-16T12:12:00.000Z').toISOString()).toBe('2026-10-16T12:45:00.000Z')
  })

  it('has to come out before the work goes on, but only when there is food', () => {
    const withFood = { condition: { hasCargo: true } } as Defect
    expect(cargoCleared({ ...withFood, checklistDone: [] })).toBe(false)
    expect(cargoCleared({ ...withFood, checklistDone: ['cargo_removed'] })).toBe(true)
    expect(cargoCleared(defect())).toBe(true)
  })
})

describe('food on board', () => {
  const ok = { hasCargo: true, tilted: false, errorCode: null }

  it('is normal while a robot delivers: no alarm when the robot has no problem', () => {
    expect(cargoNeedsHelp(ok, 0)).toBe(false)
  })

  it('needs a technician quickly with an open defect, a tilt or an error', () => {
    expect(cargoNeedsHelp(ok, 1)).toBe(true)
    expect(cargoNeedsHelp({ ...ok, tilted: true }, 0)).toBe(true)
    expect(cargoNeedsHelp({ ...ok, errorCode: 'E42' }, 0)).toBe(true)
  })

  it('says nothing when there is no food, or nothing is known about the robot', () => {
    expect(cargoNeedsHelp({ ...ok, hasCargo: false, tilted: true }, 2)).toBe(false)
    expect(cargoNeedsHelp(null, 1)).toBe(false)
    expect(cargoNeedsHelp(undefined, 1)).toBe(false)
  })
})

describe('estimates', () => {
  it('turns a battery percentage into half hours', () => {
    expect(batteryHoursLeft(41)).toBe(2)
    expect(batteryHoursLeft(12)).toBe(0.5)
    expect(batteryHoursLeft(0)).toBe(0)
  })

  it('walks at about 80 meters a minute, never less than a minute', () => {
    expect(walkingMinutes(640)).toBe(8)
    expect(walkingMinutes(5)).toBe(1)
  })
})

describe('the safety check', () => {
  it('counts the items that are done', () => {
    expect(checklistProgress(['robot_stable', 'cargo_removed', 'iets-anders'])).toEqual({ done: 2, total: 4 })
  })
})

describe('whose defect is it', () => {
  it('is mine when I took it and it still needs work', () => {
    expect(isMine(defect({ assignedTo: 'tech@x.be', status: 'EN_ROUTE' }), 'tech@x.be')).toBe(true)
    expect(isMine(defect({ assignedTo: 'tech@x.be', status: 'CLOSED' }), 'tech@x.be')).toBe(false)
    expect(isMine(defect({ assignedTo: 'andere@x.be', status: 'EN_ROUTE' }), 'tech@x.be')).toBe(false)
  })
})

describe('sorting', () => {
  it('puts the nearest first and the ones without a distance last', () => {
    const list = [defect({ id: 'a', distanceMeters: 340 }), defect({ id: 'b', distanceMeters: null }), defect({ id: 'c', distanceMeters: 120 })]
    expect(byDistance(list).map(d => d.id)).toEqual(['c', 'a', 'b'])
  })

  it('puts food on board first, then how bad it is, then the oldest', () => {
    const list = [
      defect({ id: 'low', severity: 'LOW' }),
      defect({ id: 'cargo', severity: 'LOW', condition: { hasCargo: true } as Defect['condition'] }),
      defect({ id: 'high', severity: 'HIGH' }),
    ]
    expect(byUrgency(list).map(d => d.id)).toEqual(['cargo', 'high', 'low'])
  })
})

describe('timeline', () => {
  it('tells the story of a defect and shows the next step lighter', () => {
    const events = timeline(
      defect({
        status: 'EN_ROUTE',
        assignedTo: 'tech@x.be',
        claimedAt: '2026-10-16T12:20:00.000Z',
        distanceMeters: 640,
        condition: { hasCargo: true, tilted: true, capturedAt: '2026-10-16T12:14:00.000Z' } as Defect['condition'],
      }),
    )
    expect(events.map(e => e.key)).toEqual(['reported', 'condition', 'claimed', 'enroute', 'next'])
    expect(events.find(e => e.key === 'enroute')?.values).toEqual({ minutes: 8 })
    expect(events.at(-1)?.pending).toBe(true)
  })

  it('ends with how it was resolved', () => {
    const events = timeline(
      defect({ status: 'CLOSED', claimedAt: '2026-10-16T12:20:00.000Z', onSiteAt: '2026-10-16T12:30:00.000Z', resolvedAt: '2026-10-16T13:00:00.000Z', resolution: 'REPAIRED' }),
    )
    expect(events.map(e => e.key)).toEqual(['reported', 'claimed', 'onsite', 'resolved'])
  })
})

describe('the priority queue of the technicians', () => {
  const defect = (summary: string, extra: Record<string, unknown> = {}) =>
    ({ summary, severity: 'MEDIUM', createdAt: '2026-10-18T08:00:00.000Z', condition: null, callRequestedAt: null, helpRequestedAt: null, ...extra }) as never

  it('puts a defect that a technician was called for first, the longest call first', async () => {
    const { byUrgency } = await import('@/lib/defects')
    const list = [
      defect('old'),
      defect('called late', { callRequestedAt: '2026-10-18T09:30:00.000Z' }),
      defect('called first', { callRequestedAt: '2026-10-18T09:00:00.000Z' }),
    ] as unknown as Parameters<typeof byUrgency>[0]
    expect(byUrgency(list).map(d => (d as unknown as { summary: string }).summary)).toEqual(['called first', 'called late', 'old'])
  })

  it('then help requests, then food on board, then how bad, then the oldest', async () => {
    const { byUrgency } = await import('@/lib/defects')
    const list = [
      defect('plain, newer', { createdAt: '2026-10-18T10:00:00.000Z' }),
      defect('plain, older'),
      defect('serious', { severity: 'HIGH' }),
      defect('food', { condition: { hasCargo: true }, severity: 'LOW' }),
      defect('help', { helpRequestedAt: '2026-10-18T09:00:00.000Z' }),
    ] as unknown as Parameters<typeof byUrgency>[0]
    expect(byUrgency(list).map(d => (d as unknown as { summary: string }).summary)).toEqual(['help', 'food', 'serious', 'plain, older', 'plain, newer'])
  })
})

describe('the next step of a technician', () => {
  const me = 'bob@fabrikant.be'

  it('starts with taking the defect: nobody is assigned, so only an assignment is possible', () => {
    expect(nextStep(defect({ status: 'OPEN' }), me, true)).toBe('assign')
  })

  it('only the assigned technician can leave, arrive and go on', () => {
    expect(nextStep(defect({ status: 'ASSIGNED', assignedTo: me }), me, true)).toBe('depart')
    expect(nextStep(defect({ status: 'EN_ROUTE', assignedTo: me }), me, true)).toBe('arrive')
    expect(nextStep(defect({ status: 'ON_SITE', assignedTo: me }), me, true)).toBe('continue')
  })

  it('has nothing for a technician when the defect is given to a colleague', () => {
    for (const status of ['ASSIGNED', 'EN_ROUTE', 'ON_SITE'] as const) {
      expect(nextStep(defect({ status, assignedTo: 'alice@fabrikant.be' }), me, true)).toBeNull()
    }
  })

  it('has nothing without the right to take defects, and nothing for a defect that is done', () => {
    expect(nextStep(defect({ status: 'OPEN' }), me, false)).toBeNull()
    expect(nextStep(defect({ status: 'CLOSED', assignedTo: me }), me, true)).toBeNull()
    expect(nextStep(defect({ status: 'REPLACED', assignedTo: me }), me, true)).toBeNull()
  })

  it('knows a defect that waits for its technician to leave', () => {
    expect(isWaitingForDeparture(defect({ status: 'ASSIGNED' }))).toBe(true)
    expect(isWaitingForDeparture(defect({ status: 'EN_ROUTE' }))).toBe(false)
  })

  it("counts a defect that is assigned as the technician's own task", () => {
    expect(isMine(defect({ status: 'ASSIGNED', assignedTo: me }), me)).toBe(true)
    expect(isMine(defect({ status: 'ASSIGNED', assignedTo: 'alice@fabrikant.be' }), me)).toBe(false)
  })
})

describe('what was still fine in a replaced robot', () => {
  it('trims the lines and drops empty ones and the same line twice', () => {
    expect(
      cleanCheckItems([
        { text: '  ijs   gesmolten ', ok: false },
        { text: '   ', ok: true },
        { text: 'IJS gesmolten', ok: true },
        { text: 'x', ok: true },
        { text: '3 van de 4 pakketjes onbeschadigd', ok: true },
      ]),
    ).toEqual([
      { text: 'ijs gesmolten', ok: false },
      { text: '3 van de 4 pakketjes onbeschadigd', ok: true },
    ])
  })

  it('does not send more lines than the API takes, nor lines that are too long', () => {
    const many = Array.from({ length: MAX_CHECK_ITEMS + 5 }, (_, i) => ({ text: `Punt ${i}`, ok: true }))
    expect(cleanCheckItems(many)).toHaveLength(MAX_CHECK_ITEMS)
    expect(cleanCheckItems([{ text: 'a'.repeat(300), ok: true }])[0]?.text).toHaveLength(120)
  })

  it('counts what is fine and what is not', () => {
    expect(checkSummary([])).toEqual({ fine: 0, notFine: 0 })
    expect(
      checkSummary([
        { text: 'a', ok: true },
        { text: 'b', ok: false },
        { text: 'c', ok: false },
      ]),
    ).toEqual({ fine: 1, notFine: 2 })
  })
})

describe('the story of a defect with an assignment', () => {
  it('tells who it was given to, by whom, before the technician left', () => {
    const events = timeline(
      defect({
        status: 'EN_ROUTE',
        assignedTo: 'bob@fabrikant.be',
        assignedBy: 'docent@howest.be',
        assignedAt: '2026-10-16T12:20:00.000Z',
        claimedAt: '2026-10-16T12:25:00.000Z',
      }),
    )
    expect(events.map(event => event.key)).toEqual(['reported', 'assigned', 'claimed', 'enroute', 'next'])
    expect(events[1]?.values).toEqual({ to: 'bob@fabrikant.be', by: 'docent@howest.be' })
  })

  it('a defect that is assigned has not left yet: no "on the way" line', () => {
    const events = timeline(
      defect({ status: 'ASSIGNED', assignedTo: 'bob@fabrikant.be', assignedAt: '2026-10-16T12:20:00.000Z' }),
    )
    expect(events.map(event => event.key)).toEqual(['reported', 'assigned', 'next'])
  })
})
