import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { createPlatformSimulator, type PlatformState, type Robot } from '../src/server.ts'
import { DEMO_COMPANIES } from '../src/seed.ts'
import { metres, type DemoOrders, type DemoOrder } from '../src/demo-orders.ts'
import { handleRobotGraphql } from '../src/robot-api.ts'

/**
 * A whole day of the demo in a few seconds.
 *
 * The platform simulator runs on a clock that this test moves by itself, and nine robots work for it the way the robot
 * app does (the same rules as `simulator/lib/src/simulation/robot_simulator.dart`: drive the trip, wait for the lock,
 * hand the order over, go home, charge, ask for the next order). Now and then a robot gets stuck or is tilted, and a
 * technician solves it after a while. After 24 hours nothing may have stopped: every robot kept delivering, no order
 * waited for ever, nothing leaked, and every robot was online and had a GPS position all the time.
 *
 * The robots here are a model of the robot app, and the platform is the real one. The robot app itself is tested against
 * a model of the platform in `simulator/test/day_test.dart`.
 */

// ---------------------------------------------------------------- a clock and dice that this test controls

/** The same numbers every run: a failing day can be played again */
function dice(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

type Point = { lat: number; lng: number }
const WALKING_METRES_PER_SECOND = 1.4
/** The demo runs the robots at 10× (RobotSimulator.timeFactor): a second of the platform is ten seconds for the robot */
const TIME_FACTOR = 10
const DRAIN_PER_METRE = 0.01
const CHARGE_PER_SECOND = 1.2
const ENOUGH_TO_WORK = 20
const AT_SHOP_METRES = 20

class Path {
  readonly points: Point[]
  private readonly cumulative: number[]

  constructor(route: [number, number][]) {
    this.points = route.map(([lng, lat]) => ({ lat, lng }))
    this.cumulative = [0]
    for (let i = 1; i < this.points.length; i++) {
      this.cumulative.push(this.cumulative[i - 1]! + metres(this.points[i - 1]!, this.points[i]!))
    }
  }

  get length(): number {
    return this.cumulative[this.cumulative.length - 1]!
  }

  pointAt(distance: number): Point {
    const d = Math.min(Math.max(distance, 0), this.length)
    for (let i = 1; i < this.points.length; i++) {
      if (d <= this.cumulative[i]!) {
        const from = this.points[i - 1]!
        const to = this.points[i]!
        const span = this.cumulative[i]! - this.cumulative[i - 1]!
        const part = span === 0 ? 0 : (d - this.cumulative[i - 1]!) / span
        return { lat: from.lat + (to.lat - from.lat) * part, lng: from.lng + (to.lng - from.lng) * part }
      }
    }
    return this.points[this.points.length - 1]!
  }

  /** Where along the path the point of the route that is closest to this place lies */
  distanceNear(place: Point): number {
    let best = 0
    let bestMetres = Infinity
    this.points.forEach((point, i) => {
      const away = metres(point, place)
      if (away < bestMetres) {
        bestMetres = away
        best = i
      }
    })
    return this.cumulative[best]!
  }
}

type Status = 'available' | 'charging' | 'toPickup' | 'loading' | 'onRoute' | 'atDropoff' | 'returning' | 'stuck' | 'alarm'
const MOVING: Status[] = ['toPickup', 'onRoute', 'returning']
const PROBLEM: Status[] = ['stuck', 'alarm']

interface Trip {
  id: string
  route: [number, number][]
  stops: { kind: 'PICKUP' | 'DROPOFF'; lat: number; lng: number }[]
}

/** The robot app, as far as the platform can tell: it only speaks GraphQL with its key */
class ModelRobot {
  status: Status = 'available'
  position: Point
  home: Point
  battery = 100
  trip: Trip | null = null
  path: Path | null = null
  travelled = 0
  stopDistances: number[] = []
  nextStop = 0
  beforeProblem: Status | null = null
  loaded = false
  lidOpen = false
  locked = true
  events: string[] = []
  reportedCargo: boolean | null = null
  finished = new Set<string>()
  /** The trip whose order the customer took (a trip that was cut short does not count as a delivery) */
  deliveredTripId: string | null = null
  problems = 0
  deliveredTrips = 0
  problemSince: number | null = null

  readonly platform: { state: PlatformState; demo: DemoOrders }
  readonly id: string
  readonly name: string
  readonly key: string
  readonly roll: () => number
  readonly companyId: string
  readonly kind: 'FOOD' | 'PARCEL'
  /** How long (platform clock, ms) this robot stood idle at the shop although an order was waiting for it, in a row */
  idleWithWorkSince: number | null = null
  longestIdleWithWork = 0
  atStopSince: number | null = null
  longestAtStop = 0
  lastDeliveryAt = 0
  longestGap = 0

  constructor(
    platform: { state: PlatformState; demo: DemoOrders },
    id: string,
    name: string,
    key: string,
    shop: Point,
    roll: () => number,
    companyId: string,
    kind: 'FOOD' | 'PARCEL',
  ) {
    this.companyId = companyId
    this.kind = kind
    this.platform = platform
    this.id = id
    this.name = name
    this.key = key
    this.roll = roll
    this.position = { ...shop }
    this.home = { ...shop }
  }

  get atShop(): boolean {
    return metres(this.position, this.home) <= AT_SHOP_METRES
  }

  get inProblem(): boolean {
    return PROBLEM.includes(this.status)
  }

  // ---- driving

  advance(seconds: number): void {
    const path = this.path
    if (!path || !MOVING.includes(this.status)) {
      this.charge(seconds)
      return
    }
    const before = this.travelled
    const limit =
      this.status === 'returning' || this.nextStop >= this.stopDistances.length
        ? path.length
        : Math.min(Math.max(this.stopDistances[this.nextStop]!, before), path.length)
    this.travelled = Math.min(Math.max(this.travelled + WALKING_METRES_PER_SECOND * seconds, 0), limit)
    this.position = path.pointAt(this.travelled)
    this.battery = Math.min(Math.max(this.battery - (this.travelled - before) * DRAIN_PER_METRE, 0), 100)
    this.checkArrival()
  }

  charge(seconds: number): void {
    if (this.status !== 'available' && this.status !== 'charging') return
    if (this.trip || !this.atShop || this.battery >= 100) return
    this.battery = Math.min(this.battery + CHARGE_PER_SECOND * seconds, 100)
    this.status = this.battery >= 100 ? 'available' : 'charging'
  }

  private checkArrival(): void {
    const path = this.path!
    if (this.status === 'returning') {
      if (this.travelled >= path.length) this.arriveHome()
      return
    }
    if (this.nextStop >= this.stopDistances.length || this.travelled < this.stopDistances[this.nextStop]!) return
    this.travelled = this.stopDistances[this.nextStop]!
    this.position = path.pointAt(this.travelled)
    this.events.push('ARRIVED')
    this.status = this.trip!.stops[this.nextStop]!.kind === 'PICKUP' ? 'loading' : 'atDropoff'
  }

  batteryNeededFor(next: Trip): number {
    const path = new Path(next.route)
    return Math.min(Math.max(2 * path.length * DRAIN_PER_METRE + 5, ENOUGH_TO_WORK), 100)
  }

  private startTrip(next: Trip): void {
    this.trip = next
    if (next.stops[0]?.kind === 'PICKUP') this.home = { lat: next.stops[0].lat, lng: next.stops[0].lng }
    const path = new Path(next.route)
    this.path = path
    this.travelled = 0
    this.position = path.points[0]!
    this.nextStop = 0
    this.stopDistances = next.stops.map((stop) => path.distanceNear(stop))
    this.status = next.stops[0]?.kind === 'PICKUP' ? 'toPickup' : 'onRoute'
  }

  private returnHome(): void {
    // No router in the test: the way back is the straight line, as in the app without a route
    this.path = new Path([
      [this.position.lng, this.position.lat],
      [this.home.lng, this.home.lat],
    ])
    this.travelled = 0
    this.stopDistances = []
    this.nextStop = 0
    this.status = 'returning'
  }

  private arriveHome(): void {
    if (this.trip) {
      // A trip that was cut short is over too: the robot never drives it again, so the platform must offer a new one
      this.finished.add(this.trip.id)
      if (this.deliveredTripId === this.trip.id) this.deliveredTrips++
    }
    this.trip = null
    this.path = null
    this.travelled = 0
    this.position = { ...this.home }
    this.loaded = false
    this.lidOpen = false
    this.locked = true
    this.status = this.battery >= 100 ? 'available' : 'charging'
  }

  // ---- the shop and the customer

  private markLoaded(): void {
    if (this.status !== 'loading') return
    this.loaded = true
    this.lidOpen = false
    this.locked = true
    this.nextStop++
    this.status = 'onRoute'
  }

  private closeLids(): void {
    let delivered = false
    if (this.lidOpen) {
      this.lidOpen = false
      this.locked = true
      if (this.status === 'atDropoff' && this.loaded) {
        this.loaded = false
        delivered = true
      }
    }
    if (delivered) {
      this.deliveredTripId = this.trip?.id ?? null
      this.nextStop++
      if (this.nextStop >= (this.trip?.stops.length ?? 0)) this.returnHome()
      else this.status = 'onRoute'
    }
  }

  // ---- problems

  private enterProblem(problem: Status): void {
    if (!PROBLEM.includes(this.status)) this.beforeProblem = this.status
    this.status = problem
  }

  report(event: 'TILTED' | 'STUCK' | 'SHAKEN'): void {
    this.enterProblem(event === 'SHAKEN' ? 'alarm' : 'stuck')
    this.events.push(event)
    this.problems++
  }

  /** Something happens to a robot that is on its way, not to one that stands at its own shop */
  maybeProblem(): void {
    if (this.inProblem) return
    const idle = this.status === 'available' || this.status === 'charging'
    if (idle && this.atShop) return
    if (this.roll() >= 0.2) return
    this.report(this.roll() < 0.5 ? 'TILTED' : 'STUCK')
  }

  private recover(): void {
    if (!this.inProblem) return
    this.status = this.beforeProblem ?? 'available'
    this.beforeProblem = null
  }

  // ---- the platform

  private async call(query: string, variables: Record<string, unknown> = {}): Promise<Record<string, any>> {
    const answer = await handleRobotGraphql(this.platform.state, this.key, { query, variables }, this.platform.demo)
    if (answer.errors) throw new Error(answer.errors.map((error) => error.message).join('; '))
    return answer.data ?? {}
  }

  private telemetry(event?: string) {
    return {
      lat: this.position.lat,
      lng: this.position.lng,
      battery: this.battery,
      compartments: [{ index: 0, lidOpen: this.lidOpen, locked: this.locked }],
      temperature: 18,
      ...(event ? { event } : {}),
    }
  }

  private execute(command: { type: string }): void {
    switch (command.type) {
      case 'UNLOCK':
        this.locked = false
        this.lidOpen = true
        break
      case 'LOCK':
        if (this.status === 'loading') this.markLoaded()
        if (this.status === 'atDropoff') this.closeLids()
        this.lidOpen = false
        this.locked = true
        break
      case 'RETURN':
        this.beforeProblem = null
        this.returnHome()
        break
      case 'RESUME':
        this.recover()
        break
      default:
        break
    }
  }

  /** One round of the app: report, do what the platform says, ask for work */
  async sync(): Promise<void> {
    const events = this.events.splice(0)
    const report = 'mutation ReportTelemetry($input: TelemetryInput!) { reportTelemetry(input: $input) }'
    if (events.length === 0) await this.call(report, { input: this.telemetry() })
    else for (const event of events) await this.call(report, { input: this.telemetry(event) })

    if (this.loaded !== this.reportedCargo) {
      await this.call('mutation ReportCondition($input: ConditionInput!) { reportCondition(input: $input) }', {
        input: { hasCargo: this.loaded },
      })
      this.reportedCargo = this.loaded
    }

    const pending = (await this.call('query PendingRobotCommands { pendingRobotCommands { id type compartmentIndex } }'))
      .pendingRobotCommands as { id: string; type: string }[]
    for (const command of pending) {
      // A robot in trouble cannot load or hand over an order: the platform keeps the command until the robot can do it
      if (this.inProblem && (command.type === 'LOCK' || command.type === 'UNLOCK')) continue
      this.execute(command)
      await this.call('mutation AckRobotCommand($id: ID!) { ackRobotCommand(id: $id) }', { id: command.id })
    }

    if (PROBLEM.includes(this.status)) return
    if (!this.trip && this.battery < ENOUGH_TO_WORK && !this.atShop) {
      this.returnHome()
    } else if ((this.status === 'available' || this.status === 'charging') && !this.trip && this.battery >= ENOUGH_TO_WORK) {
      const next = (await this.call('query MyActiveTrip { myActiveTrip { id route stops { kind orderId lat lng } } }'))
        .myActiveTrip as Trip | null
      if (next && !this.finished.has(next.id) && this.battery >= this.batteryNeededFor(next)) this.startTrip(next)
    }
  }
}

// ---------------------------------------------------------------- the day

const HOUR_MS = 3_600_000
/** The demo app syncs every 2 s; one step of the test is 2.5 s of the platform clock */
const STEP_MS = 2_500
const DAY_STEPS = Math.round((24 * HOUR_MS) / STEP_MS)
/** The platform simulator ticks every 5 s (main.ts) */
const TICK_EVERY_STEPS = 2
/** The robot app looks for trouble every 30 s (RobotSimulator.problemEvery) */
const PROBLEM_EVERY_STEPS = 12
/** A technician needs between 2 and 25 minutes */
const TECHNICIAN_MIN_MS = 2 * 60_000
const TECHNICIAN_SPAN_MS = 23 * 60_000

interface Day {
  state: PlatformState
  demo: DemoOrders
  robots: ModelRobot[]
  clock: () => Date
  /** The orders that were delivered, by robot, with how long the customer waited */
  waits: number[]
  deliveredPerHour: Map<string, number[]>
  placed: number
  minBattery: number
  offlineSamples: number
  noPlaceSamples: number
  recovered: number
  longestStuck: number
  maxOrders: number
  maxCommands: number
}

async function playDay(seed: number, options: { robotsPerCompany?: ('FOOD' | 'PARCEL')[] } = {}): Promise<Day> {
  let now = new Date('2026-10-17T08:00:00Z')
  const clock = () => now
  const platformDice = dice(seed)
  const testDice = dice(seed + 1)
  const { state, demo } = createPlatformSimulator({
    token: 'day',
    companies: DEMO_COMPANIES,
    now: clock,
    demo: { random: platformDice },
  })

  const kinds = options.robotsPerCompany ?? ['FOOD', 'FOOD', 'PARCEL']
  const robots: ModelRobot[] = []
  for (const company of DEMO_COMPANIES) {
    const shop = demo.shopOf(company.id)
    kinds.forEach((kind, i) => {
      const { robot, apiKey } = state.registerRobot({ companyId: company.id, modelKind: kind, name: `${company.name} ${kind} ${i + 1}` })
      robots.push(new ModelRobot({ state, demo }, robot.id, robot.name, apiKey, shop, testDice, company.id, kind))
    })
  }

  const day: Day = {
    state,
    demo,
    robots,
    clock,
    waits: [],
    deliveredPerHour: new Map(robots.map((robot) => [robot.id, Array<number>(24).fill(0)])),
    placed: 0,
    minBattery: 100,
    offlineSamples: 0,
    noPlaceSamples: 0,
    recovered: 0,
    longestStuck: 0,
    maxOrders: 0,
    maxCommands: 0,
  }

  const seen = new Set<string>()
  const startedAt = now.getTime()
  const technicianAt = new Map<string, number>()

  for (let step = 1; step <= DAY_STEPS; step++) {
    now = new Date(startedAt + step * STEP_MS)
    if (step % TICK_EVERY_STEPS === 0) demo.tick()

    for (const [index, robot] of robots.entries()) {
      robot.advance((STEP_MS / 1000) * TIME_FACTOR)
      if ((step + index) % PROBLEM_EVERY_STEPS === 0) robot.maybeProblem()
      await robot.sync()
      day.minBattery = Math.min(day.minBattery, robot.battery)

      // The shop and the customer answer within seconds: no stop (loading, at the customer) may last minutes
      if (robot.status === 'loading' || robot.status === 'atDropoff') {
        robot.atStopSince ??= now.getTime()
        robot.longestAtStop = Math.max(robot.longestAtStop, now.getTime() - robot.atStopSince)
      } else {
        robot.atStopSince = null
      }

      // A robot that is well, charged and at home, with an order waiting for it, must take that order at once
      const work = demo.orders.some(
        (order) =>
          order.companyId === robot.companyId &&
          order.kind === robot.kind &&
          (order.status === 'PLACED' || (order.robotId === robot.id && order.status !== 'DELIVERED')),
      )
      const idle = !robot.trip && !robot.inProblem && (robot.status === 'available' || robot.status === 'charging')
      if (idle && work && robot.battery >= 30) {
        robot.idleWithWorkSince ??= now.getTime()
        robot.longestIdleWithWork = Math.max(robot.longestIdleWithWork, now.getTime() - robot.idleWithWorkSince)
      } else {
        robot.idleWithWorkSince = null
      }

      // A technician looks at a robot in trouble after a while: back to the shop, or on to the customer
      if (robot.inProblem) {
        robot.problemSince ??= now.getTime()
        day.longestStuck = Math.max(day.longestStuck, now.getTime() - robot.problemSince)
        if (!technicianAt.has(robot.id)) {
          technicianAt.set(robot.id, now.getTime() + TECHNICIAN_MIN_MS + Math.floor(testDice() * TECHNICIAN_SPAN_MS))
        } else if (now.getTime() >= technicianAt.get(robot.id)!) {
          demo.recover(state.robot(robot.id) as Robot, testDice() < 0.5 ? 'RETURN' : 'CONTINUE')
          technicianAt.delete(robot.id)
          day.recovered++
        }
      } else {
        robot.problemSince = null
      }
    }

    for (const order of demo.orders) {
      day.placed = Math.max(day.placed, order.number)
      if (order.status === 'DELIVERED' && !seen.has(order.id)) {
        seen.add(order.id)
        day.waits.push(Date.parse(order.deliveredAt!) - Date.parse(order.placedAt))
        const hour = Math.min(23, Math.floor((now.getTime() - startedAt) / HOUR_MS))
        const slots = order.robotId ? day.deliveredPerHour.get(order.robotId) : undefined
        if (slots) slots[hour]!++
        const deliverer = robots.find((robot) => robot.id === order.robotId)
        if (deliverer) {
          deliverer.longestGap = Math.max(deliverer.longestGap, now.getTime() - (deliverer.lastDeliveryAt || startedAt))
          deliverer.lastDeliveryAt = now.getTime()
        }
      }
    }
    day.maxOrders = Math.max(day.maxOrders, demo.orders.length)
    day.maxCommands = Math.max(day.maxCommands, (demo as unknown as { commands: unknown[] }).commands.length)

    // What the seller sees, every half minute: every robot online, and where it is (every robot has a GPS)
    if (step % PROBLEM_EVERY_STEPS === 0) {
      const live = state.live(robots.map((robot) => robot.id))
      day.offlineSamples += live.filter((item) => !item.online).length
      for (const condition of state.conditions(robots.map((robot) => robot.id))) {
        if (!condition.location) day.noPlaceSamples++
      }
    }
  }
  return day
}

describe('a whole day of the demo, sped up', () => {
  test('nine robots work for 24 hours: they keep delivering, problems get solved and nothing runs dry or piles up', async (t) => {
    const day = await playDay(2026)
    const delivered = day.robots.map((robot) => robot.deliveredTrips)
    const total = delivered.reduce((sum, count) => sum + count, 0)
    const sorted = [...day.waits].sort((a, b) => a - b)
    const longest = sorted[sorted.length - 1]!
    const median = sorted[Math.floor(sorted.length / 2)]!
    const p95 = sorted[Math.floor(sorted.length * 0.95)]!
    t.diagnostic(
      `${total} orders delivered by ${day.robots.length} robots (${Math.min(...delivered)} to ${Math.max(...delivered)} each), ` +
        `${day.robots.reduce((sum, robot) => sum + robot.problems, 0)} problems, ${day.recovered} solved, ` +
        `wait median ${Math.round(median / 60_000)} / 95% ${Math.round(p95 / 60_000)} / longest ${Math.round(longest / 60_000)} min, lowest battery ${day.minBattery.toFixed(1)}%, ` +
        `longest gap ${Math.round(Math.max(...day.robots.map((robot) => robot.longestGap)) / 60_000)} min, ` +
        `longest idle with work ${Math.round(Math.max(...day.robots.map((robot) => robot.longestIdleWithWork)) / 1000)} s`,
    )

    // 1. Not one order and then a stop: a robot that is well and has work takes it at once, all day. (A robot that waits
    //    for a technician, or for its battery, does not count: it is not idle, it has a reason.)
    for (const robot of day.robots) {
      assert.ok(robot.deliveredTrips >= 40, `${robot.name} delivered only ${robot.deliveredTrips} orders in a day`)
      assert.ok(
        robot.longestIdleWithWork <= 60_000,
        `${robot.name} stood idle for ${Math.round(robot.longestIdleWithWork / 1000)} s with an order waiting for it`,
      )
      assert.ok(robot.longestAtStop <= 3 * 60_000, `${robot.name} waited ${Math.round(robot.longestAtStop / 60_000)} minutes at a stop`)
      // The longest time between two deliveries: a few problems in a row, each waiting for a technician, but never hours
      assert.ok(
        robot.longestGap <= 3 * HOUR_MS,
        `${robot.name} went ${Math.round(robot.longestGap / 60_000)} minutes without a delivery`,
      )
    }

    // 2. Nobody waits for ever. Robots get stuck all day here (the demo setting: a chance every half minute on the road) and
    //    a technician needs up to 25 minutes, so a wait of an hour happens; an order that starves does not.
    assert.ok(median <= 30 * 60_000, `half of the customers waited more than ${Math.round(median / 60_000)} minutes`)
    assert.ok(p95 <= 120 * 60_000, `one in twenty customers waited more than ${Math.round(p95 / 60_000)} minutes`)
    assert.ok(longest <= 4 * HOUR_MS, `an order waited ${Math.round(longest / 60_000)} minutes`)
    const open = day.demo.orders.filter((order: DemoOrder) => order.status !== 'DELIVERED')
    for (const order of open) {
      const waited = day.clock().getTime() - Date.parse(order.placedAt)
      assert.ok(waited <= 4 * HOUR_MS, `order ${order.number} (${order.status}) has been waiting ${Math.round(waited / 60_000)} minutes`)
    }

    // 3. Problems happened, and every one of them was solved: the technician says "back to the shop" or "go on", the robot
    //    does it, and none of them stayed stuck longer than the technician needed
    const problems = day.robots.reduce((sum, robot) => sum + robot.problems, 0)
    assert.ok(problems >= 200, `only ${problems} problems in a day: the test does not test recovery`)
    const stillStuck = day.robots.filter((robot) => robot.inProblem).length
    assert.equal(day.recovered + stillStuck, problems, `${problems} problems, ${day.recovered} solved and ${stillStuck} waiting`)
    assert.ok(
      day.longestStuck <= TECHNICIAN_MIN_MS + TECHNICIAN_SPAN_MS + 60_000,
      `a robot stayed stuck for ${Math.round(day.longestStuck / 60_000)} minutes`,
    )

    // 4. Nothing ran dry, and the robots are still charged or on their way at the end
    assert.ok(day.minBattery >= 1, `a battery went down to ${day.minBattery}%`)
    for (const robot of day.robots) {
      assert.ok(robot.battery >= 5, `${robot.name} ended the day with ${robot.battery.toFixed(1)}%`)
    }

    // 5. Nothing piles up in memory: the made-up orders and commands stay a handful
    assert.ok(day.maxOrders <= 20 + 3 * 2 * DEMO_COMPANIES.length, `${day.maxOrders} orders were kept at once`)
    assert.ok(day.maxCommands <= 1000, `${day.maxCommands} commands were kept at once`)

    // 6. What the seller sees: every robot online all day, and always a place (every robot has a GPS)
    assert.equal(day.offlineSamples, 0, `robots were offline in ${day.offlineSamples} samples`)
    assert.equal(day.noPlaceSamples, 0, `robots had no place in ${day.noPlaceSamples} samples`)

    // 7. At the end of the day, a robot that is not on a trip has nothing in it (the seller must not see food in an empty robot)
    for (const robot of day.robots) {
      const condition = day.state.conditions([robot.id])[0]!
      if (!robot.trip && !robot.inProblem) assert.equal(condition.hasCargo, false, `${robot.name} still seems to carry something`)
    }
  })

  test('the same holds for a company with one robot only, and for a different day', async (t) => {
    const day = await playDay(7, { robotsPerCompany: ['FOOD'] })
    const delivered = day.robots.map((robot) => robot.deliveredTrips)
    t.diagnostic(`${delivered.reduce((sum, count) => sum + count, 0)} orders delivered by ${day.robots.length} robots, ${day.recovered} problems solved`)
    for (const robot of day.robots) {
      assert.ok(robot.deliveredTrips >= 40, `${robot.name} delivered only ${robot.deliveredTrips} orders`)
      assert.ok(robot.longestIdleWithWork <= 60_000, `${robot.name} stood idle for ${Math.round(robot.longestIdleWithWork / 1000)} s with an order waiting`)
      assert.ok(robot.longestAtStop <= 3 * 60_000, `${robot.name} waited ${Math.round(robot.longestAtStop / 60_000)} minutes at a stop`)
      assert.ok(robot.longestGap <= 3 * HOUR_MS, `${robot.name} went ${Math.round(robot.longestGap / 60_000)} minutes without a delivery`)
    }
    assert.equal(day.offlineSamples, 0)
    assert.equal(day.noPlaceSamples, 0)
    assert.ok(day.minBattery >= 1)
  })
})
