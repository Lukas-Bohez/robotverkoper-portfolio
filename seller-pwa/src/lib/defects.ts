import type { Defect, GeoPointInput, Robot, RobotCondition } from '@/api/types'
import { CHECKLIST_ITEMS } from '@/api/types'
import { isOpenStatus } from './status'

/** How long food stays safe in the insulated robot after it was put in (the design says: 14:12 → 14:45) */
export const FOOD_SAFE_MINUTES = 33

/** A rough walking speed, to say how long it takes to get to a robot ("aankomst over 8 minuten") */
const WALKING_METERS_PER_MINUTE = 80

/** A very rough estimate of the battery: 3 minutes per percent (41% is about 2 hours) */
const BATTERY_MINUTES_PER_PERCENT = 3

export function foodSafeUntil(cargoSince: string): Date {
  return new Date(new Date(cargoSince).getTime() + FOOD_SAFE_MINUTES * 60_000)
}

/** Hours left in the battery, rounded to half hours ("nog ± 2 uur") */
export function batteryHoursLeft(percent: number): number {
  return Math.round((percent * BATTERY_MINUTES_PER_PERCENT) / 30) / 2
}

export function walkingMinutes(meters: number): number {
  return Math.max(1, Math.round(meters / WALKING_METERS_PER_MINUTE))
}

/** The robot has to be emptied first: the food comes out before anything else (the rule of the API too) */
export function hasCargo(defect: Pick<Defect, 'condition'>): boolean {
  return defect.condition?.hasCargo === true
}

/**
 * Food on board is normal while a robot delivers. It only needs a technician quickly when the robot has a problem:
 * an open defect, a tilt or an error.
 */
export function cargoNeedsHelp(
  condition: Pick<RobotCondition, 'hasCargo' | 'tilted' | 'errorCode'> | null | undefined,
  openDefects: number,
): boolean {
  if (!condition?.hasCargo) return false
  return openDefects > 0 || condition.tilted || Boolean(condition.errorCode)
}

/** Whether the safety check allows the next step: the food is out of the robot (or there never was any) */
export function cargoCleared(defect: Pick<Defect, 'condition' | 'checklistDone'>): boolean {
  return !hasCargo(defect) || defect.checklistDone.includes('cargo_removed')
}

/** How many items of the check are done, out of the total */
export function checklistProgress(done: readonly string[]): { done: number; total: number } {
  return { done: CHECKLIST_ITEMS.filter(item => done.includes(item)).length, total: CHECKLIST_ITEMS.length }
}

/** A defect is mine when I took it and it still needs work */
export function isMine(defect: Pick<Defect, 'assignedTo' | 'status'>, email: string): boolean {
  return defect.assignedTo === email && isOpenStatus(defect.status)
}

/** What the main button of a technician does next on a defect */
export type NextStep = 'assign' | 'depart' | 'arrive' | 'continue'

/**
 * The next step for this person, or null when there is nothing for him to do. The order is fixed: a defect is first
 * assigned (the dispatcher chooses, or the technician takes it), only the assigned technician can leave, then he arrives,
 * then he works on it. Someone else's defect has no step for you.
 */
export function nextStep(
  defect: Pick<Defect, 'assignedTo' | 'status'>,
  email: string,
  mayClaim: boolean,
): NextStep | null {
  if (!mayClaim || !isOpenStatus(defect.status)) return null
  if (defect.status === 'OPEN') return 'assign'
  if (defect.assignedTo !== email) return null
  if (defect.status === 'ASSIGNED') return 'depart'
  return defect.status === 'EN_ROUTE' ? 'arrive' : 'continue'
}

/** A defect that is given to someone who has not left yet: "Bob doet defect #12" */
export function isWaitingForDeparture(defect: Pick<Defect, 'status'>): boolean {
  return defect.status === 'ASSIGNED'
}

/** How many lines a technician can add when replacing a robot (the API refuses more) */
export const MAX_CHECK_ITEMS = 12

/** A line of what was still fine ("3 van de 4 pakketjes onbeschadigd") or not fine ("ijs gesmolten") in a replaced robot */
export interface CheckItem {
  text: string
  ok: boolean
}

/**
 * The lines as the API wants them: trimmed, without empty lines and without the same line twice (the first one wins),
 * and not more than the API accepts.
 */
export function cleanCheckItems(items: readonly CheckItem[]): CheckItem[] {
  const seen = new Set<string>()
  const clean: CheckItem[] = []
  for (const item of items) {
    const text = item.text.trim().replace(/\s+/g, ' ')
    const key = text.toLowerCase()
    if (text.length < 2 || seen.has(key)) continue
    seen.add(key)
    clean.push({ text: text.slice(0, 120), ok: item.ok })
  }
  return clean.slice(0, MAX_CHECK_ITEMS)
}

/** How many lines are fine and how many are not, for the one-line summary above a list */
export function checkSummary(items: readonly CheckItem[]): { fine: number; notFine: number } {
  const fine = items.filter(item => item.ok).length
  return { fine, notFine: items.length - fine }
}

/** The distance in meters to the technician, when we know where the technician is */
export function distanceOf(defect: Pick<Defect, 'distanceMeters'>): number | null {
  return defect.distanceMeters ?? null
}

/** Nearest first; a defect without a distance goes last, and ties keep the oldest first */
export function byDistance<T extends Pick<Defect, 'distanceMeters' | 'createdAt'>>(defects: readonly T[]): T[] {
  return [...defects].sort((a, b) => {
    const da = a.distanceMeters ?? Number.POSITIVE_INFINITY
    const db = b.distanceMeters ?? Number.POSITIVE_INFINITY
    if (da !== db) return da - db
    return (a.createdAt ?? '').localeCompare(b.createdAt ?? '')
  })
}

type Queued = Pick<Defect, 'condition' | 'severity' | 'createdAt' | 'callRequestedAt' | 'helpRequestedAt'>

/** A technician was called for this defect */
export function isCalled(defect: Pick<Defect, 'callRequestedAt'>): boolean {
  return Boolean(defect.callRequestedAt)
}

/**
 * The priority queue of the technicians, the most urgent first:
 *  1. a technician was called for it (the call that waits longest first),
 *  2. a colleague asked for help,
 *  3. food on board (it spoils),
 *  4. how bad it is,
 *  5. how long it has been open.
 * The API sends open defects in the same order; the screens sort again because their own lists are filtered.
 */
export function byUrgency<T extends Queued>(defects: readonly T[]): T[] {
  const weight = { HIGH: 0, MEDIUM: 1, LOW: 2 } as const
  const at = (iso: string | null | undefined) => (iso ? new Date(iso).getTime() : Number.POSITIVE_INFINITY)
  return [...defects].sort(
    (a, b) =>
      Number(isCalled(b)) - Number(isCalled(a)) ||
      at(a.callRequestedAt) - at(b.callRequestedAt) ||
      Number(Boolean(b.helpRequestedAt)) - Number(Boolean(a.helpRequestedAt)) ||
      at(a.helpRequestedAt) - at(b.helpRequestedAt) ||
      Number(b.condition?.hasCargo === true) - Number(a.condition?.hasCargo === true) ||
      weight[a.severity] - weight[b.severity] ||
      at(a.createdAt) - at(b.createdAt),
  )
}

/** "Route openen": the address in the maps app of the phone */
export function routeUrl(location: NonNullable<Robot['location'] | Defect['location']>): string {
  const [longitude, latitude] = location.geometry.coordinates
  return `https://www.google.com/maps/dir/?api=1&destination=${latitude},${longitude}`
}

export function toGeoPoint(longitude: number, latitude: number): GeoPointInput {
  return { type: 'Point', coordinates: [longitude, latitude] }
}

export interface TimelineEvent {
  key: 'reported' | 'condition' | 'assigned' | 'claimed' | 'enroute' | 'onsite' | 'resolved' | 'reopened' | 'next'
  at: string | null
  /** True for a step that has not happened yet (shown lighter) */
  pending: boolean
  values: Record<string, string | number>
}

/**
 * The story of a defect for the screen "Verloop": reported, what the robot said, taken, on the way, arrived,
 * resolved. Steps that have not happened yet are shown lighter as the next step.
 */
export function timeline(defect: Defect): TimelineEvent[] {
  const events: TimelineEvent[] = []
  const condition: RobotCondition | null | undefined = defect.condition
  events.push({ key: 'reported', at: defect.createdAt ?? null, pending: false, values: { by: defect.reportedBy } })
  if (condition && (condition.hasCargo || condition.tilted)) {
    events.push({
      key: 'condition',
      at: condition.capturedAt,
      pending: false,
      values: { cargo: Number(condition.hasCargo), tilted: Number(condition.tilted) },
    })
  }
  if (defect.previousResolvedAt) {
    events.push({ key: 'resolved', at: defect.previousResolvedAt, pending: false, values: { resolution: defect.previousResolution ?? '' } })
  }
  if (defect.reopenedAt) {
    events.push({ key: 'reopened', at: defect.reopenedAt, pending: false, values: { by: defect.reopenedBy ?? '' } })
  }
  if (defect.assignedAt && defect.assignedTo) {
    events.push({
      key: 'assigned',
      at: defect.assignedAt,
      pending: false,
      values: { to: defect.assignedTo, by: defect.assignedBy ?? defect.assignedTo },
    })
  }
  if (defect.claimedAt) {
    events.push({ key: 'claimed', at: defect.claimedAt, pending: false, values: { by: defect.assignedTo ?? '' } })
    if (!defect.onSiteAt && isOpenStatus(defect.status)) {
      const meters = defect.distanceMeters
      events.push({
        key: 'enroute',
        at: null,
        pending: false,
        values: meters == null ? {} : { minutes: walkingMinutes(meters) },
      })
    }
  }
  if (defect.onSiteAt) events.push({ key: 'onsite', at: defect.onSiteAt, pending: false, values: {} })
  if (defect.resolvedAt) {
    events.push({ key: 'resolved', at: defect.resolvedAt, pending: false, values: { resolution: defect.resolution ?? '' } })
  } else {
    events.push({ key: 'next', at: null, pending: true, values: {} })
  }
  return events
}
