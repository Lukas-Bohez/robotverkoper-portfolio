import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import { after, before, describe, test } from 'node:test'
import { createPlatformSimulator } from '../src/server.ts'
import { DEMO_COMPANIES } from '../src/seed.ts'
import { metres } from '../src/demo-orders.ts'
import { createRouter, type RouteFinder } from '../src/router.ts'

const TOKEN = 'test-token'
const COMPANY = DEMO_COMPANIES[0]!.id
let base = ''
let close: () => Promise<void>
let clock = new Date('2026-10-17T12:00:00Z')
let demo: ReturnType<typeof createPlatformSimulator>['demo']
/** The roads of the test: a bend between two places, and a record of what was asked */
const asked: string[] = []
const bendingRouter: RouteFinder = async (from, to) => {
  asked.push(`${from.lat.toFixed(4)},${from.lng.toFixed(4)} > ${to.lat.toFixed(4)},${to.lng.toFixed(4)}`)
  return [
    [from.lng + 0.0001, from.lat + 0.0001], // the road starts a little beside the shop
    [from.lng + 0.0003, to.lat],
    [to.lng - 0.0001, to.lat - 0.0001], // and ends a little beside the customer
  ]
}
const later = (ms: number) => {
  clock = new Date(clock.getTime() + ms)
}

before(async () => {
  const made = createPlatformSimulator({ token: TOKEN, companies: DEMO_COMPANIES, now: () => clock, router: bendingRouter })
  demo = made.demo
  await new Promise<void>((resolve) => made.server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(made.server.address() as AddressInfo).port}`
  close = () => new Promise((resolve) => made.server.close(() => resolve()))
})

after(() => close())

async function platform(method: string, path: string, body?: unknown) {
  const response = await fetch(base + path, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  return { status: response.status, json: (await response.json()) as any }
}

async function robotCall(apiKey: string, query: string, variables: unknown = {}) {
  const response = await fetch(`${base}/graphql`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': apiKey },
    body: JSON.stringify({ query, variables }),
  })
  return (await response.json()) as any
}

async function newRobot(kind: 'FOOD' | 'PARCEL', companyId = COMPANY) {
  const created = await platform('POST', '/robots', { companyId, modelKind: kind, name: `Robot ${kind}` })
  return created.json as { id: string; apiKey: string }
}

const TELEMETRY = 'mutation ReportTelemetry($input: TelemetryInput!) { reportTelemetry(input: $input) }'
const TRIP = 'query MyActiveTrip { myActiveTrip { id route stops { kind orderId lat lng } } }'
const PENDING = 'query PendingRobotCommands { pendingRobotCommands { id type compartmentIndex } }'
const ACK = 'mutation AckRobotCommand($id: ID!) { ackRobotCommand(id: $id) }'

function report(apiKey: string, where: { lat: number; lng: number }, extra: Record<string, unknown> = {}) {
  return robotCall(apiKey, TELEMETRY, {
    input: { ...where, battery: 80, compartments: [{ index: 0, lidOpen: false, locked: true }], ...extra },
  })
}

describe('the made-up customers and orders of the demo', () => {
  test('no robot, no order: a company without a robot has nothing to deliver with', async () => {
    assert.equal(demo.placeOrder(DEMO_COMPANIES[2]!.id), null)
    assert.equal((await platform('POST', '/robots', { companyId: 'nope', modelKind: 'FOOD', name: 'x' })).status, 404)
  })

  test('an order is for a customer of the company and for something its robot can carry', async () => {
    const robot = await newRobot('PARCEL', DEMO_COMPANIES[1]!.id)
    const order = demo.placeOrder(DEMO_COMPANIES[1]!.id)
    assert.ok(order)
    assert.equal(order.kind, 'PARCEL')
    assert.match(order.items, /^Pakket/)
    assert.ok(demo.customersOf(DEMO_COMPANIES[1]!.id).some((customer) => customer.id === order.customer.id))
    // A food robot of that company would not get a parcel
    const food = await newRobot('FOOD', DEMO_COMPANIES[1]!.id)
    assert.equal((await robotCall(food.apiKey, TRIP)).data.myActiveTrip, null)
    const trip = (await robotCall(robot.apiKey, TRIP)).data.myActiveTrip
    assert.equal(trip.stops[0].kind, 'PICKUP')
  })

  test('a robot gets a trip, and the order goes shop → customer → delivered with LOCK and UNLOCK', async () => {
    const robot = await newRobot('FOOD')
    const order = demo.placeOrder(COMPANY)!
    // placeOrder picks the kind from the company's robots, so make sure it is food for this test
    order.kind = 'FOOD'
    order.items = '2× Margherita'

    const trip = (await robotCall(robot.apiKey, TRIP)).data.myActiveTrip
    assert.equal(order.status, 'ASSIGNED')
    assert.equal(order.robotId, robot.id)
    assert.deepEqual(trip.stops.map((stop: any) => stop.kind), ['PICKUP', 'DROPOFF'])
    const [pickup, dropoff] = trip.stops
    // The road from the shop to the customer, and the stops are its two ends
    assert.equal(trip.route.length, 3)
    assert.deepEqual([pickup.lng, pickup.lat], trip.route[0])
    assert.deepEqual([dropoff.lng, dropoff.lat], trip.route[2])
    // Arrived at the shop: after a moment the shop loads (LOCK)
    await report(robot.apiKey, pickup, { event: 'ARRIVED' })
    assert.equal(order.status, 'LOADING')
    assert.deepEqual((await robotCall(robot.apiKey, PENDING)).data.pendingRobotCommands, [])
    later(5_000)
    const lock = (await robotCall(robot.apiKey, PENDING)).data.pendingRobotCommands
    assert.deepEqual(lock.map((command: any) => command.type), ['LOCK'])
    await robotCall(robot.apiKey, ACK, { id: lock[0].id })
    assert.equal(order.status, 'DELIVERING')

    // The seller sees what is inside
    const condition = (await platform('GET', `/robots/conditions?ids=${robot.id}`)).json[0]
    assert.equal(condition.hasCargo, false)
    await report(robot.apiKey, pickup)
    const underway = (await platform('GET', `/robots/conditions?ids=${robot.id}`)).json[0]
    assert.equal(underway.hasCargo, true)
    // Need to know: that there is food and which order, not whose it is, where it goes or what it is
    assert.equal(underway.cargoSummary, `Bestelling #${order.number} (eten)`)
    assert.doesNotMatch(JSON.stringify(underway), /Margherita|Klant|Demostraat/)
    assert.match(underway.location.address, /^(Bij de winkel|Onderweg|Bij een klant)$/)

    // At the customer: UNLOCK, then the customer opens and closes the lid: delivered
    await report(robot.apiKey, dropoff, { event: 'ARRIVED' })
    assert.equal(order.status, 'ARRIVED')
    // The demo runs at 10×, so the unlock comes after 300 ms (before the lock that follows the taking)
    later(1_000)
    const unlock = (await robotCall(robot.apiKey, PENDING)).data.pendingRobotCommands
    assert.deepEqual(unlock.map((command: any) => command.type), ['UNLOCK'])
    await robotCall(robot.apiKey, ACK, { id: unlock[0].id })
    await report(robot.apiKey, dropoff, { compartments: [{ index: 0, lidOpen: true, locked: false }] })
    assert.equal(order.status, 'ARRIVED')
    await report(robot.apiKey, dropoff)
    assert.equal(order.status, 'DELIVERED')
    assert.ok(order.deliveredAt)
    // Nothing is left to do for this robot
    assert.deepEqual((await robotCall(robot.apiKey, PENDING)).data.pendingRobotCommands, [])
    assert.equal((await robotCall(robot.apiKey, TRIP)).data.myActiveTrip, null)
  })

  test('when nobody closes the lid, the platform locks it again and the order counts as delivered', async () => {
    const robot = await newRobot('FOOD')
    const order = demo.placeOrder(COMPANY)!
    order.kind = 'FOOD'
    const trip = (await robotCall(robot.apiKey, TRIP)).data.myActiveTrip
    assert.equal(order.robotId, robot.id)
    const [pickup, dropoff] = trip.stops
    await report(robot.apiKey, pickup, { event: 'ARRIVED' })
    later(5_000)
    for (const command of (await robotCall(robot.apiKey, PENDING)).data.pendingRobotCommands) {
      await robotCall(robot.apiKey, ACK, { id: command.id })
    }
    await report(robot.apiKey, dropoff, { event: 'ARRIVED' })
    later(60_000)
    const due = (await robotCall(robot.apiKey, PENDING)).data.pendingRobotCommands
    assert.deepEqual(due.map((command: any) => command.type), ['UNLOCK', 'LOCK'])
    for (const command of due) await robotCall(robot.apiKey, ACK, { id: command.id })
    assert.equal(order.status, 'DELIVERED')
  })

  test('new orders come in over time, never more than a few per company, and a quiet robot gives its order back', async () => {
    const robot = await newRobot('FOOD', DEMO_COMPANIES[2]!.id)
    for (let i = 0; i < 6; i++) {
      later(31_000)
      demo.tick()
    }
    const open = demo.orders.filter((order) => order.companyId === DEMO_COMPANIES[2]!.id && order.status !== 'DELIVERED')
    assert.equal(open.length, 3)

    const trip = (await robotCall(robot.apiKey, TRIP)).data.myActiveTrip
    assert.ok(trip)
    const taken = open.find((order) => order.robotId === robot.id)!
    await report(robot.apiKey, trip.stops[0], { event: 'ARRIVED' })
    later(4 * 60_000) // the robot says nothing for four minutes
    demo.tick()
    assert.equal(taken.status, 'PLACED')
    assert.equal(taken.robotId, null)
  })

  test('a kind whose robot is not running does not block the other kind', async () => {
    // Gelato Bar has a food robot and a parcel robot, and neither of them reports: everything stays waiting
    const company = DEMO_COMPANIES[1]!.id
    for (let i = 0; i < 8; i++) {
      later(31_000)
      demo.tick()
    }
    const open = demo.orders.filter((order) => order.companyId === company && order.status !== 'DELIVERED')
    const of = (kind: string) => open.filter((order) => order.kind === kind).length
    // Three waiting parcels must not stop the food orders: the cap counts per kind
    assert.equal(of('FOOD'), 3)
    assert.ok(of('PARCEL') <= 3)
    assert.ok(open.length > 3)
  })

  test('a robot that stands at its shop with nothing to do charges there', async () => {
    const robot = await newRobot('FOOD', DEMO_COMPANIES[2]!.id)
    await report(robot.apiKey, { lat: 50.82, lng: 3.25 }) // battery 80, and it says it is online
    const live = async () => (await platform('GET', `/robots/live?ids=${robot.id}`)).json[0]
    assert.equal((await live()).battery, 80)
    demo.tick()
    assert.equal((await live()).battery, 82)
    // A robot that never reported has no battery to charge
    const quiet = await newRobot('FOOD', DEMO_COMPANIES[2]!.id)
    demo.tick()
    assert.equal((await platform('GET', `/robots/live?ids=${quiet.id}`)).json[0].battery, null)
  })

  test('the demo page and the overview are there for anyone on this computer', async () => {
    const page = await fetch(`${base}/demo`)
    assert.equal(page.status, 200)
    assert.match(await page.text(), /Demo-bestellingen/)
    const overview = (await (await fetch(`${base}/demo/orders`)).json()) as any
    assert.equal(overview.companies.length, DEMO_COMPANIES.length)
    assert.ok(overview.companies[0].customers.length >= 5)

    const placed = await fetch(`${base}/demo/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ companyId: COMPANY }),
    })
    assert.equal(placed.status, 201)
    const none = await fetch(`${base}/demo/orders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ companyId: 'nope' }),
    })
    assert.equal(none.status, 409)
  })

  test('there is no station: every robot of a company lives at its one shop and has several customers around it', () => {
    for (const company of DEMO_COMPANIES) {
      const shop = demo.shopOf(company.id)
      assert.equal(shop.address, 'Winkel')
      const customers = demo.customersOf(company.id)
      assert.ok(customers.length >= 5, 'several customers')
      assert.ok(customers.every((customer) => /^Klant \d$/.test(customer.name) && !('address' in customer)), 'anonymous')
      for (const customer of customers) {
        const away = metres(shop, customer)
        assert.ok(away >= 300 && away <= 900, `${customer.name} lives ${Math.round(away)} m from the shop`)
      }
    }
    // The shops of different companies are different places
    const shops = new Set(DEMO_COMPANIES.map((company) => JSON.stringify(demo.shopOf(company.id).lat)))
    assert.ok(shops.size > 1)
  })

  test('the trip leaves from the shop along the road, and the way back is asked for as well', async () => {
    const robot = await newRobot('FOOD', DEMO_COMPANIES[1]!.id)
    const order = demo.placeOrder(DEMO_COMPANIES[1]!.id)!
    order.kind = 'FOOD'
    asked.length = 0
    await robotCall(robot.apiKey, TRIP)
    const shop = demo.shopOf(DEMO_COMPANIES[1]!.id)
    assert.match(asked[0]!, new RegExp(`^${shop.lat.toFixed(4)},${shop.lng.toFixed(4)} > `))

    // The robot drives home along the roads too (query walkingRoute, as the robot app asks it)
    const route = await robotCall(
      robot.apiKey,
      'query WalkingRoute($a: Float!, $b: Float!, $c: Float!, $d: Float!) { walkingRoute(fromLat: $a, fromLng: $b, toLat: $c, toLng: $d) }',
      { a: 50.83, b: 3.26, c: shop.lat, d: shop.lng },
    )
    assert.equal(route.data.walkingRoute.length, 3)
    assert.equal(asked.at(-1)!.split(' > ')[1], `${shop.lat.toFixed(4)},${shop.lng.toFixed(4)}`)
  })

  test('without a road the robot drives a straight line', async () => {
    const robot = await newRobot('FOOD', DEMO_COMPANIES[2]!.id)
    // A router that finds nothing
    const quiet = createPlatformSimulator({ token: TOKEN, companies: DEMO_COMPANIES, router: async () => null })
    const made = quiet.state.registerRobot({ companyId: DEMO_COMPANIES[2]!.id, modelKind: 'FOOD', name: 'Straight' })
    const order = quiet.demo.placeOrder(DEMO_COMPANIES[2]!.id)!
    order.kind = 'FOOD'
    const trip = (await quiet.demo.tripFor(made.robot)) as { route: number[][] }
    assert.equal(trip.route.length, 2)
    assert.ok(robot.id)
  })

  test('the router asks Mapbox when it has a token, else the free router, and falls back when Mapbox fails', async () => {
    const urls: string[] = []
    const answer = (ok: boolean) =>
      ({ ok, json: async () => ({ routes: [{ geometry: { coordinates: [[3.2, 50.8], [3.21, 50.81]] } }] }) }) as Response
    const mapbox = createRouter({ token: 'pk.test', fetcher: async (url) => (urls.push(String(url)), answer(true)) })
    assert.deepEqual(await mapbox({ lat: 50.8, lng: 3.2 }, { lat: 50.81, lng: 3.21 }), [[3.2, 50.8], [3.21, 50.81]])
    assert.match(urls[0]!, /^https:\/\/api\.mapbox\.com\/directions\/v5\/mapbox\/walking\/3\.2,50\.8;3\.21,50\.81\?/)
    assert.match(urls[0]!, /access_token=pk\.test/)

    urls.length = 0
    const free = createRouter({ fetcher: async (url) => (urls.push(String(url)), answer(true)) })
    await free({ lat: 50.8, lng: 3.2 }, { lat: 50.81, lng: 3.21 })
    assert.match(urls[0]!, /routing\.openstreetmap\.de/)

    urls.length = 0
    const failing = createRouter({ token: 'pk.test', fetcher: async (url) => (urls.push(String(url)), answer(urls.length > 1)) })
    assert.ok(await failing({ lat: 50.8, lng: 3.2 }, { lat: 50.81, lng: 3.21 }))
    assert.equal(urls.length, 2, 'Mapbox first, then the free router')

    const down = createRouter({ fetcher: async () => { throw new Error('offline') } })
    assert.equal(await down({ lat: 50.8, lng: 3.2 }, { lat: 50.81, lng: 3.21 }), null)
  })

  test('a problem of the robot reaches the seller as an error in its condition, and solving it sends the robot home', async () => {
    const robot = await newRobot('FOOD', DEMO_COMPANIES[1]!.id)
    const where = { lat: 50.8293, lng: 3.2652 }
    const condition = async () => (await platform('GET', `/robots/conditions?ids=${robot.id}`)).json[0]

    await report(robot.apiKey, where, { event: 'TILTED' })
    assert.deepEqual(
      [(await condition()).tilted, (await condition()).errorCode, (await condition()).errorText],
      [true, 'E-TILT', 'De robot is gekanteld'],
    )
    await report(robot.apiKey, where, { event: 'STUCK' })
    assert.deepEqual([(await condition()).tilted, (await condition()).errorCode], [false, 'E-STUCK'])
    await report(robot.apiKey, where, { event: 'PACKAGE_TAKEN' })
    assert.equal((await condition()).errorCode, 'E-THEFT')
    // Reports without an event do not clear a problem
    await report(robot.apiKey, where)
    assert.equal((await condition()).errorCode, 'E-THEFT')

    // The order it carried goes back to the queue, the problem is gone, and the robot app is told to go home
    demo.placeOrder(DEMO_COMPANIES[1]!.id)!.kind = 'FOOD'
    await robotCall(robot.apiKey, TRIP)
    const order = demo.orders.find((candidate) => candidate.robotId === robot.id)!
    assert.ok(order, 'the robot took an order')
    assert.equal((await platform('POST', `/robots/${robot.id}/recover`, {})).status, 200)
    const after = await condition()
    assert.deepEqual([after.errorCode, after.errorText, after.tilted], [null, null, false])
    assert.equal(order.status, 'PLACED')
    const pending = (await robotCall(robot.apiKey, PENDING)).data.pendingRobotCommands
    assert.deepEqual(pending.map((command: any) => command.type), ['RETURN'])
    await robotCall(robot.apiKey, ACK, { id: pending[0].id })
    assert.deepEqual((await robotCall(robot.apiKey, PENDING)).data.pendingRobotCommands, [])
    assert.equal((await platform('POST', '/robots/nope/recover', {})).status, 404)
  })

  test('the robot says itself whether it carries something, and the seller sees only that', async () => {
    const robot = await newRobot('FOOD')
    const where = { lat: 50.8293, lng: 3.2652 }
    const condition = async () => (await platform('GET', `/robots/conditions?ids=${robot.id}`)).json[0]
    // A leftover of the seed says there is food; the robot, which knows better, says there is none
    await platform('PUT', `/robots/${robot.id}/condition`, { hasCargo: true, cargoSummary: 'iets' })
    const say = (input: object) => robotCall(robot.apiKey, 'mutation ReportCondition($input: ConditionInput!) { reportCondition(input: $input) }', { input })
    await say({ hasCargo: false })
    await report(robot.apiKey, where)
    assert.equal((await condition()).hasCargo, false)
    assert.equal((await condition()).cargoSummary, null)
    await say({ hasCargo: true })
    await report(robot.apiKey, where)
    assert.equal((await condition()).hasCargo, true)
    assert.equal((await condition()).cargoSummary, 'Lading aan boord')
  })

  test('after the repair the technician chooses: on to the customer (the order stays) or back to the shop (it waits for another robot)', async () => {
    const robot = await newRobot('FOOD', DEMO_COMPANIES[2]!.id)
    demo.placeOrder(DEMO_COMPANIES[2]!.id)!.kind = 'FOOD'
    await robotCall(robot.apiKey, TRIP)
    const order = demo.orders.find((candidate) => candidate.robotId === robot.id)!
    assert.ok(order, 'the robot took an order')

    await platform('POST', `/robots/${robot.id}/recover`, { next: 'CONTINUE' })
    assert.equal(order.robotId, robot.id)
    const resume = (await robotCall(robot.apiKey, PENDING)).data.pendingRobotCommands
    assert.deepEqual(resume.map((command: any) => command.type), ['RESUME'])
    await robotCall(robot.apiKey, ACK, { id: resume[0].id })

    await platform('POST', `/robots/${robot.id}/recover`, { next: 'RETURN' })
    assert.equal(order.status, 'PLACED')
    assert.deepEqual((await robotCall(robot.apiKey, PENDING)).data.pendingRobotCommands.map((command: any) => command.type), ['RETURN'])
  })

  test('an order that was given back and is handed out again is a new trip: a robot never takes a trip twice, so it needs a new id', async () => {
    const robot = await newRobot('FOOD', DEMO_COMPANIES[2]!.id)
    demo.placeOrder(DEMO_COMPANIES[2]!.id)!.kind = 'FOOD'
    const first = (await robotCall(robot.apiKey, TRIP)).data.myActiveTrip
    // The same trip is the same trip, as long as the robot has the order
    assert.equal((await robotCall(robot.apiKey, TRIP)).data.myActiveTrip.id, first.id)

    // The technician sends the robot home: the order is given back, and the same robot asks again
    await platform('POST', `/robots/${robot.id}/recover`, { next: 'RETURN' })
    const second = (await robotCall(robot.apiKey, TRIP)).data.myActiveTrip
    assert.ok(second, 'the order is offered again')
    assert.notEqual(second.id, first.id, 'a robot that finished the first trip would refuse a trip with the same id for ever')
    assert.equal(second.stops[0].orderId, first.stops[0].orderId, 'it is the same order')

    // And again: every new plan has an id of its own
    await platform('POST', `/robots/${robot.id}/recover`, { next: 'RETURN' })
    const third = (await robotCall(robot.apiKey, TRIP)).data.myActiveTrip
    assert.equal(new Set([first.id, second.id, third.id]).size, 3)
  })

  test('an old saved state with names, streets and dishes in it is cleaned when it is loaded', async () => {
    const old = createPlatformSimulator({ token: TOKEN, companies: DEMO_COMPANIES })
    const made = old.state.registerRobot({ companyId: COMPANY, modelKind: 'FOOD', name: 'Old' })
    old.state.setCondition(made.robot.id, {
      hasCargo: true,
      cargoSummary: '1× Hamburger, 1× Gelato voor Arthur Wouters',
      location: { country: 'BE', address: 'Onderweg naar Oefenweg 14', longitude: 3.2, latitude: 50.8 },
    })
    const restored = createPlatformSimulator({ token: TOKEN, restoreFrom: old.state.snapshot() })
    const condition = restored.state.conditions([made.robot.id])[0]!
    assert.equal(condition.cargoSummary, 'Lading aan boord')
    assert.equal(condition.location?.address, 'Locatie')
    assert.doesNotMatch(JSON.stringify(restored.state.snapshot()), /Arthur|Oefenweg|Hamburger/)
  })

  test('a delivered order is out of the robot: no food in it any more, whatever the robot says or does not say', async () => {
    const robot = await newRobot('FOOD', DEMO_COMPANIES[2]!.id)
    demo.placeOrder(DEMO_COMPANIES[2]!.id)!.kind = 'FOOD'
    const trip = (await robotCall(robot.apiKey, TRIP)).data.myActiveTrip
    const order = demo.orders.find((candidate) => candidate.robotId === robot.id)!
    const [pickup, dropoff] = trip.stops
    await report(robot.apiKey, pickup, { event: 'ARRIVED' })
    later(5_000)
    for (const command of (await robotCall(robot.apiKey, PENDING)).data.pendingRobotCommands) await robotCall(robot.apiKey, ACK, { id: command.id })
    await report(robot.apiKey, pickup)
    const condition = async () => (await platform('GET', `/robots/conditions?ids=${robot.id}`)).json[0]
    assert.equal((await condition()).hasCargo, true)
    await report(robot.apiKey, dropoff, { event: 'ARRIVED' })
    later(60_000)
    for (const command of (await robotCall(robot.apiKey, PENDING)).data.pendingRobotCommands) await robotCall(robot.apiKey, ACK, { id: command.id })
    assert.equal(order.status, 'DELIVERED')
    assert.equal((await condition()).hasCargo, false)
    assert.equal((await condition()).cargoSummary, null)
  })

  test('distances are in metres', () => {
    assert.ok(metres({ lat: 50.8, lng: 3.2 }, { lat: 50.801, lng: 3.2 }) > 100)
    assert.ok(metres({ lat: 50.8, lng: 3.2 }, { lat: 50.8, lng: 3.2 }) === 0)
  })
})
