import type { RouteFinder, RoutePoint } from './router.ts'
import type { PlatformState, Robot } from './server.ts'

/**
 * Made-up customers and orders for the demo, so a robot has something to do. Nothing here is real: the
 * names and streets are invented and they live in memory only. The platform of the companies has the
 * real orders; this plays its side of the robot contract.
 *
 * A company has one shop and its robots live there: a robot leaves the shop with an order, delivers it to
 * a customer along real roads and comes back to the shop. There is no separate station.
 */
export interface DemoCustomer {
  id: string
  /** Anonymous: "Klant 3". The demo has no real names and no street addresses, only a place on the map. */
  name: string
  lat: number
  lng: number
}

export type DemoOrderStatus = 'PLACED' | 'ASSIGNED' | 'LOADING' | 'DELIVERING' | 'ARRIVED' | 'DELIVERED'

/** The trip of an order: the road from the shop to the customer, and where the robot stops */
export interface DemoTrip {
  id: string
  route: RoutePoint[]
  /** Where the robot loads (the start of the route: the shop, placed on the road) */
  pickup: { lat: number; lng: number }
  /** Where the robot hands over (the end of the route: the customer, placed on the road) */
  dropoff: { lat: number; lng: number }
}

export interface DemoOrder {
  id: string
  number: number
  companyId: string
  customer: DemoCustomer
  /** What a robot of this kind can carry */
  kind: 'FOOD' | 'PARCEL'
  items: string
  status: DemoOrderStatus
  robotId: string | null
  placedAt: string
  deliveredAt: string | null
  /** The compartment lid was open at the customer (it closing again means: taken) */
  lidWasOpen: boolean
  /** Worked out when a robot takes the order */
  trip: DemoTrip | null
}

interface DemoCommand {
  id: string
  robotId: string
  orderId: string
  type: 'LOCK' | 'UNLOCK' | 'RETURN' | 'RESUME'
  dueAt: number
  acked: boolean
}

export interface DemoOptions {
  now?: () => Date
  /** Pick a number from 0 up to (not including) 1; replaced by a fixed one in tests */
  random?: () => number
  /** Finds the road between two places; without it the robot drives a straight line */
  router?: RouteFinder
  /** The shop puts the order in after this long (ms) */
  loadMs?: number
  /** The customer opens the lid this long after the robot arrived (ms) */
  unlockMs?: number
  /** The customer is assumed to have taken the order this long after the lid opened (ms) */
  takeMs?: number
  /** Time between two new orders of one company (ms) */
  spacingMs?: number
  /** Most orders that wait or are on their way per company */
  maxOpen?: number
}

/** Where the shops are: a few spots in Kortrijk; a company always has the same one (one shop per company) */
const SHOPS = [
  { lat: 50.82473, lng: 3.24975 },
  { lat: 50.8293, lng: 3.2652 },
  { lat: 50.8205, lng: 3.2587 },
]

/** The point [metres] away from [origin] in the direction [bearing] degrees (0 = north, 90 = east) */
function around(origin: { lat: number; lng: number }, bearing: number, metres: number): { lat: number; lng: number } {
  const radians = (bearing * Math.PI) / 180
  return {
    lat: origin.lat + (Math.cos(radians) * metres) / 111_320,
    lng: origin.lng + (Math.sin(radians) * metres) / (111_320 * Math.cos((origin.lat * Math.PI) / 180)),
  }
}

/** The anonymous customers: a number and the direction and distance from the shop they live (no names, no streets) */
const CUSTOMERS = [
  { bearing: 10, metres: 450 },
  { bearing: 70, metres: 600 },
  { bearing: 130, metres: 380 },
  { bearing: 190, metres: 520 },
  { bearing: 250, metres: 700 },
  { bearing: 310, metres: 480 },
]

const FOOD = ['Margherita', 'Pepperoni', 'Hamburger', 'Frietjes', 'Salade', 'Tiramisu', 'Cola', 'Gelato']
const PARCELS = ['Pakket (kleding)', 'Pakket (boeken)', 'Pakket (elektronica)', 'Pakket (cadeau)']

/** A number from a text, so the same company always gets the same spot */
function hashOf(text: string): number {
  let hash = 0
  for (const char of text) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return hash
}

/** The distance in metres between two points (good enough for a town) */
export function metres(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const dLat = (b.lat - a.lat) * 111_320
  const dLng = (b.lng - a.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180)
  return Math.hypot(dLat, dLng)
}

/** What the platform records when the robot reports a problem (the seller side turns it into a defect) */
const PROBLEMS: Record<string, { tilted?: boolean; tiltDegrees?: number; errorCode: string; errorText: string }> = {
  TILTED: { tilted: true, tiltDegrees: 45, errorCode: 'E-TILT', errorText: 'De robot is gekanteld' },
  SHAKEN: { errorCode: 'E-SHAKE', errorText: 'De robot wordt geschud' },
  STUCK: { errorCode: 'E-STUCK', errorText: 'De robot zit vast' },
  PACKAGE_TAKEN: { errorCode: 'E-THEFT', errorText: 'De bestelling is uit de robot gehaald' },
}

const NEAR_METRES = 25
const KEEP_DELIVERED = 20
/** A robot that said nothing for this long gives its order back */
const SILENT_MS = 3 * 60_000
/** An idle robot charges at its shop: percent per tick (the demo ticks every 5 s) */
const CHARGE_PER_TICK = 2

export class DemoOrders {
  readonly orders: DemoOrder[] = []
  private readonly commands: DemoCommand[] = []
  private readonly lastPlaced = new Map<string, number>()
  /** How many trips were planned for an order: an order that was given back gets a trip with a new id */
  private readonly plannedTrips = new Map<string, number>()
  /** Robots that say themselves whether they carry something: then we do not guess it from the order */
  private readonly cargoReported = new Set<string>()
  private counter = 0
  private commandCounter = 0
  private readonly now: () => Date
  private readonly random: () => number
  private readonly router: RouteFinder | null
  private readonly loadMs: number
  private readonly unlockMs: number
  private readonly takeMs: number
  private readonly spacingMs: number
  private readonly maxOpen: number
  private readonly state: PlatformState

  constructor(state: PlatformState, options: DemoOptions = {}) {
    this.state = state
    this.now = options.now ?? (() => new Date())
    this.random = options.random ?? Math.random
    this.router = options.router ?? null
    // The demo runs at 10× like the simulator: a stop is a few seconds instead of half a minute
    this.loadMs = options.loadMs ?? 400
    this.unlockMs = options.unlockMs ?? 300
    this.takeMs = options.takeMs ?? 2_500
    this.spacingMs = options.spacingMs ?? 3_000
    this.maxOpen = options.maxOpen ?? 3
  }

  /** The shop of a company: where its robots live, leave from and come back to */
  shopOf(companyId: string): { lat: number; lng: number; address: string } {
    // The n-th company gets the n-th spot, so companies do not share a shop
    const index = [...this.state.companies.keys()].indexOf(companyId)
    const spot = SHOPS[(index >= 0 ? index : hashOf(companyId)) % SHOPS.length]!
    // No name and no street: the seller side only needs to know where the robot is
    return { lat: spot.lat, lng: spot.lng, address: 'Winkel' }
  }

  /** The customers of a company: made up, living around its shop */
  customersOf(companyId: string): DemoCustomer[] {
    const shop = this.shopOf(companyId)
    return CUSTOMERS.map((customer, i) => ({
      id: `cust-${i + 1}`,
      name: `Klant ${i + 1}`,
      ...around(shop, customer.bearing, customer.metres),
    }))
  }

  private pick<T>(list: readonly T[]): T {
    return list[Math.min(list.length - 1, Math.floor(this.random() * list.length))]!
  }

  /** One to three different dishes, one or two of each */
  private pickDishes(): string[] {
    const pool = [...FOOD]
    const count = 1 + Math.floor(this.random() * 3)
    return Array.from({ length: count }, () => {
      const dish = pool.splice(Math.min(pool.length - 1, Math.floor(this.random() * pool.length)), 1)[0]!
      return `${1 + Math.floor(this.random() * 2)}× ${dish}`
    })
  }

  private robotsOf(companyId: string): Robot[] {
    return [...this.state.robots.values()].filter((robot) => robot.companyId === companyId && !robot.retired)
  }

  private isOpen(order: DemoOrder): boolean {
    return order.status !== 'DELIVERED'
  }

  /** A customer of this company orders something that one of its robots can carry. Null when it has no robot. */
  placeOrder(companyId: string, wanted?: 'FOOD' | 'PARCEL'): DemoOrder | null {
    if (!this.state.companies.has(companyId)) return null
    const robots = this.robotsOf(companyId)
    if (robots.length === 0) return null
    const kind = wanted ?? this.pick(robots).modelKind
    const lines = kind === 'FOOD' ? this.pickDishes() : [this.pick(PARCELS)]
    const order: DemoOrder = {
      id: `order-${++this.counter}`,
      number: this.counter,
      companyId,
      customer: this.pick(this.customersOf(companyId)),
      kind,
      items: lines.join(', '),
      status: 'PLACED',
      robotId: null,
      placedAt: this.now().toISOString(),
      deliveredAt: null,
      lidWasOpen: false,
      trip: null,
    }
    this.orders.push(order)
    this.lastPlaced.set(companyId, this.now().getTime())
    return order
  }

  /** Every few seconds: new orders come in, idle robots charge, and an order whose robot went quiet is given back */
  tick(): void {
    const now = this.now().getTime()
    for (const order of this.orders) {
      if (!this.isOpen(order) || !order.robotId || order.status === 'PLACED') continue
      const robot = this.state.robots.get(order.robotId)
      const lastSeen = robot?.lastSeenAt ? Date.parse(robot.lastSeenAt) : 0
      if (!robot || robot.retired || now - lastSeen > SILENT_MS) this.giveBack(order)
    }
    this.chargeIdleRobots()
    for (const company of this.state.companies.values()) {
      const kinds = new Set(this.robotsOf(company.id).map((robot) => robot.modelKind))
      if (kinds.size === 0) continue
      const open = this.orders.filter((order) => order.companyId === company.id && this.isOpen(order))
      const openOf = (kind: string) => open.filter((order) => order.kind === kind).length
      // New orders go to the kind that waits the least. A kind whose robot is not running (three orders
      // waiting for a parcel robot that is switched off) must not block the food robots of that company.
      const kind = [...kinds].sort((a, b) => openOf(a) - openOf(b))[0]!
      const last = this.lastPlaced.get(company.id) ?? 0
      if (openOf(kind) < this.maxOpen && now - last >= this.spacingMs) this.placeOrder(company.id, kind)
    }
    const delivered = this.orders.filter((order) => !this.isOpen(order))
    for (const old of delivered.slice(0, Math.max(0, delivered.length - KEEP_DELIVERED))) {
      this.orders.splice(this.orders.indexOf(old), 1)
      this.plannedTrips.delete(old.id)
    }
  }

  /** A robot with nothing to do stands at its shop, where it charges; a robot that is on its way does not */
  private chargeIdleRobots(): void {
    const idle = [...this.state.robots.values()].filter(
      (robot) => !robot.retired && this.activeOrderOf(robot) === undefined,
    )
    for (const { id, online } of this.state.live(idle.map((robot) => robot.id))) {
      const robot = this.state.robots.get(id)
      if (robot && online) this.state.charge(robot, CHARGE_PER_TICK)
    }
  }

  private giveBack(order: DemoOrder): void {
    this.dropCommands(order)
    this.clearCargo(order)
    order.status = 'PLACED'
    order.robotId = null
    order.lidWasOpen = false
    order.trip = null
  }

  private dropCommands(order: DemoOrder): void {
    for (let i = this.commands.length - 1; i >= 0; i--) {
      if (this.commands[i]!.orderId === order.id) this.commands.splice(i, 1)
    }
  }

  private activeOrderOf(robot: Robot): DemoOrder | undefined {
    return this.orders.find((order) => order.robotId === robot.id && this.isOpen(order))
  }

  /** The road from the shop to the customer; a straight line when no road is found */
  private async planTrip(order: DemoOrder): Promise<DemoTrip> {
    const shop = this.shopOf(order.companyId)
    const customer = order.customer
    const found = this.router ? await this.router(shop, customer) : null
    const route: RoutePoint[] = found ?? [
      [shop.lng, shop.lat],
      [customer.lng, customer.lat],
    ]
    const first = route[0]!
    const last = route[route.length - 1]!
    // A robot remembers the trips that it finished and never takes one of them again. An order that was given back
    // (the robot went home after a problem) and is handed to the same robot again is a new trip: it needs a new id,
    // or the robot refuses it for ever while the order stays assigned to it.
    const planned = (this.plannedTrips.get(order.id) ?? 0) + 1
    this.plannedTrips.set(order.id, planned)
    return {
      id: planned === 1 ? `trip-${order.id}` : `trip-${order.id}-${planned}`,
      route,
      pickup: { lat: first[1], lng: first[0] },
      dropoff: { lat: last[1], lng: last[0] },
    }
  }

  /** The trip of a robot that asks for work: the order it carries, or the oldest one waiting for a robot like it */
  async tripFor(robot: Robot): Promise<Record<string, unknown> | null> {
    let order = this.activeOrderOf(robot)
    if (!order) {
      order = this.orders.find(
        (candidate) =>
          candidate.status === 'PLACED' && candidate.companyId === robot.companyId && candidate.kind === robot.modelKind,
      )
      if (!order) return null
      // Taken at once, so that a second robot that asks meanwhile gets another order
      order.status = 'ASSIGNED'
      order.robotId = robot.id
    }
    const claimed = order
    claimed.trip ??= await this.planTrip(claimed)
    const trip = claimed.trip
    return {
      id: trip.id,
      route: trip.route,
      stops: [
        { kind: 'PICKUP', orderId: claimed.id, lat: trip.pickup.lat, lng: trip.pickup.lng },
        { kind: 'DROPOFF', orderId: claimed.id, lat: trip.dropoff.lat, lng: trip.dropoff.lng },
      ],
    }
  }

  /** A way between two places for a robot that goes back to its shop (null: it drives a straight line) */
  async walkingRoute(from: { lat: number; lng: number }, to: { lat: number; lng: number }): Promise<RoutePoint[] | null> {
    return this.router ? this.router(from, to) : null
  }

  private schedule(robot: Robot, order: DemoOrder, type: DemoCommand['type'], afterMs: number): void {
    this.commands.push({
      id: `cmd-${++this.commandCounter}`,
      robotId: robot.id,
      orderId: order.id,
      type,
      dueAt: this.now().getTime() + afterMs,
      acked: false,
    })
  }

  /** The commands that are due and not yet done */
  pendingFor(robot: Robot): { id: string; type: string; compartmentIndex: number }[] {
    const now = this.now().getTime()
    return this.commands
      .filter((command) => command.robotId === robot.id && !command.acked && command.dueAt <= now)
      .map((command) => ({ id: command.id, type: command.type, compartmentIndex: 0 }))
  }

  /** The robot did what it was told */
  acknowledge(robot: Robot, commandId: string): boolean {
    const command = this.commands.find((candidate) => candidate.id === commandId && candidate.robotId === robot.id)
    if (!command) return false
    command.acked = true
    const order = this.orders.find((candidate) => candidate.id === command.orderId)
    if (!order) return true
    if (command.type === 'LOCK' && order.status === 'LOADING') order.status = 'DELIVERING'
    else if (command.type === 'LOCK' && order.status === 'ARRIVED') this.deliver(order)
    return true
  }

  private deliver(order: DemoOrder): void {
    order.status = 'DELIVERED'
    order.deliveredAt = this.now().toISOString()
    this.dropCommands(order)
    this.clearCargo(order)
  }

  /** The order is out of the robot (delivered, or given back): the seller must not see food in it any more */
  private clearCargo(order: DemoOrder): void {
    if (!order.robotId || !this.state.robots.has(order.robotId)) return
    try {
      this.state.setCondition(order.robotId, { hasCargo: false, cargoSummary: null })
    } catch {
      // A nicety for the seller side: never a reason to fail
    }
  }

  /** The robot tells its own condition (contract: reportCondition). What it says about its cargo is the truth. */
  noteCondition(robot: Robot, input: Record<string, unknown>): void {
    if (typeof input.hasCargo === 'boolean') this.cargoReported.add(robot.id)
  }

  /** What the robot reports: where it is, the lid, and the event that tells us it arrived */
  onTelemetry(robot: Robot, input: Record<string, unknown>): void {
    this.recordProblem(robot, input.event)
    const order = this.activeOrderOf(robot)
    const lat = Number(input.lat)
    const lng = Number(input.lng)
    const here = Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null
    const compartments = Array.isArray(input.compartments) ? (input.compartments as Record<string, unknown>[]) : []
    const lidOpen = compartments[0]?.lidOpen === true
    const locked = compartments[0]?.locked !== false

    if (order?.trip && here) {
      const { pickup, dropoff } = order.trip
      if (input.event === 'ARRIVED') {
        if (order.status === 'ASSIGNED') {
          order.status = 'LOADING'
          this.schedule(robot, order, 'LOCK', this.loadMs)
        } else if (order.status === 'DELIVERING') {
          order.status = 'ARRIVED'
          this.schedule(robot, order, 'UNLOCK', this.unlockMs)
          this.schedule(robot, order, 'LOCK', this.unlockMs + this.takeMs)
        }
      }
      // Someone at the shop closed the lid by hand and the robot drove off: no need to wait for our LOCK
      if (order.status === 'LOADING' && metres(here, pickup) > NEAR_METRES) {
        order.status = 'DELIVERING'
        this.dropCommands(order)
      }
      // The customer took the order (the lid went open and shut again), or the robot left on its own
      if (order.status === 'ARRIVED') {
        if (lidOpen) order.lidWasOpen = true
        if ((order.lidWasOpen && !lidOpen) || metres(here, dropoff) > NEAR_METRES * 2) this.deliver(order)
      }
    }
    this.describe(robot, here, lidOpen, locked)
  }

  /** A tilt, a shake, a stuck robot or a taken package is kept in the condition of the robot, where the seller reads it */
  private recordProblem(robot: Robot, event: unknown): void {
    const problem = typeof event === 'string' ? PROBLEMS[event] : undefined
    if (!problem) return
    try {
      this.state.setCondition(robot.id, { tilted: problem.tilted ?? false, tiltDegrees: problem.tiltDegrees ?? null, ...problem })
    } catch {
      // The robot must never fail because of what the seller sees
    }
  }

  /**
   * The problem is solved (a technician closed the defect): the condition is clean again. The technician chose what
   * the robot does: back to the shop (RETURN, its order waits for another robot) or on with the delivery (RESUME).
   */
  recover(robot: Robot, next: 'RETURN' | 'CONTINUE' = 'RETURN'): void {
    this.state.setCondition(robot.id, { tilted: false, tiltDegrees: null, errorCode: null, errorText: null })
    const order = this.activeOrderOf(robot)
    // On to the customer: the order stays with this robot. Back to the shop: the order waits for another robot.
    if (order && next === 'RETURN') this.giveBack(order)
    this.commands.push({
      id: `cmd-${++this.commandCounter}`,
      robotId: robot.id,
      orderId: '',
      type: next === 'CONTINUE' ? 'RESUME' : 'RETURN',
      dueAt: this.now().getTime(),
      acked: false,
    })
  }

  /**
   * What the seller side can see of this robot: where it is, whether it carries something, and the lid. Nothing
   * about the order itself: no customer, no address, no dishes ("need to know": a technician has to know that
   * there is food to take out, not whose it is).
   */
  private describe(robot: Robot, here: { lat: number; lng: number } | null, lidOpen: boolean, locked: boolean): void {
    const order = this.activeOrderOf(robot)
    const reported = this.cargoReported.has(robot.id)
    const guessed = order?.status === 'DELIVERING' || order?.status === 'ARRIVED'
    const carrying = reported ? robot.condition?.hasCargo === true : guessed
    const label = !order || order.status === 'LOADING' || order.status === 'ASSIGNED'
      ? 'Bij de winkel'
      : order.status === 'ARRIVED'
        ? 'Bij een klant'
        : 'Onderweg'
    const what = order ? `Bestelling #${order.number} (${order.kind === 'FOOD' ? 'eten' : 'pakket'})` : 'Lading aan boord'
    try {
      this.state.setCondition(robot.id, {
        ...(reported ? {} : { hasCargo: guessed }),
        cargoSummary: carrying ? what : null,
        lid: lidOpen ? 'OPEN' : locked ? 'LOCKED' : 'UNLOCKED',
        ...(here ? { location: { country: 'BE', address: label, longitude: here.lng, latitude: here.lat } } : {}),
      })
    } catch {
      // The condition is a nicety for the seller: the robot must never fail because of it
    }
  }

  /** Everything for the demo page: per company its shop, customers and orders (the newest first) */
  overview(): {
    companies: {
      id: string
      name: string
      shop: { address: string; lat: number; lng: number }
      customers: DemoCustomer[]
      robots: { id: string; name: string; kind: string; online: boolean; battery: number | null }[]
      orders: (Omit<DemoOrder, 'trip'> & { robotName: string | null })[]
    }[]
  } {
    const live = new Map(this.state.live([...this.state.robots.keys()]).map((item) => [item.id, item]))
    return {
      companies: [...this.state.companies.values()].map((company) => ({
        id: company.id,
        name: company.name,
        shop: this.shopOf(company.id),
        customers: this.customersOf(company.id),
        robots: this.robotsOf(company.id).map((robot) => ({
          id: robot.id,
          name: robot.name,
          kind: robot.modelKind,
          online: live.get(robot.id)?.online ?? false,
          battery: live.get(robot.id)?.battery ?? null,
        })),
        orders: this.orders
          .filter((order) => order.companyId === company.id)
          .map(({ trip: _trip, ...order }) => ({
            ...order,
            robotName: order.robotId ? (this.state.robots.get(order.robotId)?.name ?? null) : null,
          }))
          .reverse(),
      })),
    }
  }
}
