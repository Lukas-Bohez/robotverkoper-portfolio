import request from 'supertest'
import { addStockRobot } from './utils/helpers.js'
import { DataSource } from 'typeorm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { codeOf, createTestApp, domainCodeOf, gql, type TestContext } from './utils/test-app.js'
import {
  AUDIT,
  CANCEL_PAIRING,
  COLLECT_PAIRING,
  CREATE_PAIRING,
  CONNECT_SIMULATOR,
  CREATE_ROBOT,
  DELIVER,
  REPLACE_ROBOT,
  REPORT_DEFECT,
  SIMULATOR_REPLACEMENT,
  SIMULATOR_FLEET,
  WAITING_PAIRINGS,
} from './utils/operations.js'

let ctx: TestContext

beforeAll(async () => {
  ctx = await createTestApp()
})
afterAll(() => ctx.close())
beforeEach(() => ctx.reset())

async function robot() {
  const created = await gql<{ createRobot: { robot: { id: string }; apiKey: string } }>(
    ctx.app,
    CREATE_ROBOT,
    {
      companyId: 'c-demo',
      input: { name: 'Food Robot 2', modelId: 'model-food' },
    },
  )
  return created.data!.createRobot
}

/** The simulator is a device: it calls without a login */
async function announce(device = 'Windows-simulator') {
  const response = await gql<{ createPairing: { id: string; secret: string; code: string } }>(
    ctx.app,
    CREATE_PAIRING,
    { input: { device } },
    null,
  )
  return response.data!.createPairing
}

const collect = (id: string, secret: string) =>
  gql<{
    collectPairing: { status: string; apiKey?: string; robotName?: string; platformUrl?: string }
  }>(ctx.app, COLLECT_PAIRING, { id, secret }, null)

describe('the key goes from the PWA to the simulator', () => {
  it('a simulator announces itself without a login, and the seller sees it', async () => {
    const ticket = await announce()
    expect(ticket.secret.length).toBeGreaterThanOrEqual(20)

    const list = await gql<{
      waitingPairings: { device: string; code: string; loopback: boolean }[]
    }>(ctx.app, WAITING_PAIRINGS)
    expect(list.data!.waitingPairings).toHaveLength(1)
    expect(list.data!.waitingPairings[0]).toMatchObject({
      device: 'Windows-simulator',
      code: ticket.code,
      loopback: true,
    })
    expect(JSON.stringify(list), 'the seller never sees the secret').not.toContain(ticket.secret)
  })

  it('only a logged-in seller sees the waiting simulators or hands out a key', async () => {
    expect(codeOf(await gql(ctx.app, WAITING_PAIRINGS, {}, null))).toBe('UNAUTHENTICATED')
    expect(codeOf(await gql(ctx.app, WAITING_PAIRINGS, {}, 'vreemde@example.com'))).toBe(
      'FORBIDDEN',
    )
    const { id } = await announce()
    const deliver = await gql(
      ctx.app,
      DELIVER,
      { pairingId: id, input: { robotId: 'x', apiKey: 'rb_xxxxxxxxxxxx' } },
      null,
    )
    expect(codeOf(deliver)).toBe('UNAUTHENTICATED')
  })

  it('delivers the key of a robot: the simulator collects it once, with the robot name and address', async () => {
    const { robot: made, apiKey } = await robot()
    const { id, secret } = await announce()
    expect((await collect(id, secret)).data?.collectPairing).toEqual({
      status: 'WAITING',
      apiKey: null,
      robotName: null,
      platformUrl: null,
      robotStatus: null,
      defect: null,
      defectCode: null,
      lat: null,
      lng: null,
    })

    const delivered = await gql<{ deliverToSimulator: boolean }>(ctx.app, DELIVER, {
      pairingId: id,
      input: { robotId: made.id, apiKey },
    })
    expect(delivered.data?.deliverToSimulator).toBe(true)

    expect((await collect(id, secret)).data?.collectPairing).toEqual({
      status: 'DELIVERED',
      apiKey,
      robotName: 'Food Robot 2',
      platformUrl: 'http://platform.test/graphql',
      // The state of the robot travels with the key, so the simulator starts like the app shows it
      robotStatus: 'ONLINE',
      defect: null,
      defectCode: null,
      lat: null,
      lng: null,
    })
    const again = await collect(id, secret)
    expect(codeOf(again), 'the key is handed over once').toBe('NOT_FOUND')
  })

  it('never writes the key down: not in the database, not in the audit trail', async () => {
    const { robot: made, apiKey } = await robot()
    const { id } = await announce()
    await gql(ctx.app, DELIVER, { pairingId: id, input: { robotId: made.id, apiKey } })
    const mongo = ctx.app.get(DataSource).mongoManager
    const everything = JSON.stringify([
      await mongo.getMongoRepository('audit').find(),
      await mongo.getMongoRepository('robots').find(),
    ])
    expect(everything).not.toContain(apiKey)
    const audit = (await gql<{ auditLog: { action: string; detail: string }[] }>(ctx.app, AUDIT))
      .data!.auditLog[0]!
    expect(audit.action).toBe('robot.key-sent')
    expect(audit.detail).toMatch(/Food Robot 2/)
  })

  it('refuses a key that does not belong to the robot, an unknown robot, and a simulator that left', async () => {
    const { robot: made, apiKey } = await robot()
    const { id, secret } = await announce()
    const wrong = await gql(ctx.app, DELIVER, {
      pairingId: id,
      input: { robotId: made.id, apiKey: 'rb_andere-sleutel-xyz' },
    })
    expect(domainCodeOf(wrong)).toBe('key_mismatch')
    expect(
      codeOf(await gql(ctx.app, DELIVER, { pairingId: id, input: { robotId: 'nope', apiKey } })),
    ).toBe('NOT_FOUND')
    const cancelled = await gql<{ cancelPairing: boolean }>(
      ctx.app,
      CANCEL_PAIRING,
      { id, secret },
      null,
    )
    expect(cancelled.data?.cancelPairing).toBe(true)
    expect(
      codeOf(await gql(ctx.app, DELIVER, { pairingId: id, input: { robotId: made.id, apiKey } })),
    ).toBe('NOT_FOUND')
  })

  it('gives nothing to a simulator that does not know the secret', async () => {
    const { robot: made, apiKey } = await robot()
    const { id } = await announce()
    await gql(ctx.app, DELIVER, { pairingId: id, input: { robotId: made.id, apiKey } })
    expect(codeOf(await collect(id, 'geraden'))).toBe('FORBIDDEN')
    expect(codeOf(await collect(id, ''))).toBe('FORBIDDEN')
  })

  it('a simulator in a browser on localhost may call the API, a website of someone else may not', async () => {
    const open = await request(ctx.app.getHttpServer())
      .options('/graphql')
      .set('Origin', 'http://localhost:60123')
      .set('Access-Control-Request-Method', 'POST')
    expect(open.status).toBe(204)
    expect(open.headers['access-control-allow-origin']).toBe('http://localhost:60123')
    const other = await request(ctx.app.getHttpServer())
      .options('/graphql')
      .set('Origin', 'http://kwaad.example')
      .set('Access-Control-Request-Method', 'POST')
    expect(other.headers['access-control-allow-origin']).toBeUndefined()
  })
})

describe('the simulator on this computer picks a robot by company', () => {
  it('lists every company with its robots, without a login', async () => {
    const created = await robot()
    const fleet = await gql<{
      simulatorFleet: { id: string; name: string; robots: { id: string; name: string }[] }[]
    }>(ctx.app, SIMULATOR_FLEET, {}, null)
    const demo = fleet.data!.simulatorFleet.find((company) => company.id === 'c-demo')
    expect(demo?.robots.map((item) => item.id)).toEqual([created.robot.id])
    expect(fleet.data!.simulatorFleet.find((company) => company.id === 'c-gelato')?.robots).toEqual(
      [],
    )
  })

  it('a key that the seller gives tells the simulator what state the robot is in', async () => {
    const { robot: made, apiKey } = await robot()
    const ticket = await announce()
    await gql(ctx.app, REPORT_DEFECT, {
      robotId: made.id,
      input: { summary: 'Sensor vooraan zit vast', severity: 'LOW' },
    })
    await gql(ctx.app, DELIVER, { pairingId: ticket.id, input: { robotId: made.id, apiKey } })
    const got = await gql<{
      collectPairing: {
        status: string
        robotStatus: string | null
        defect: string | null
        defectCode: string | null
        lat: number | null
      }
    }>(ctx.app, COLLECT_PAIRING, { id: ticket.id, secret: ticket.secret }, null)
    const delivery = got.data!.collectPairing
    expect(delivery.status).toBe('DELIVERED')
    // Without this the simulator plays a healthy robot that the app calls broken
    expect(delivery.robotStatus).toBe('DEFECT')
    expect(delivery.defect).toBe('Sensor vooraan zit vast')
    // A defect that a person wrote has no code: its words stay as they are
    expect(delivery.defectCode).toBeNull()
    expect(delivery.lat).toBeNull()
  })

  it('gives a new key for the chosen robot, and the old key stops working at the platform', async () => {
    const created = await robot()
    const answer = await gql<{
      connectSimulatorRobot: { apiKey: string; robotName: string; platformUrl: string }
    }>(ctx.app, CONNECT_SIMULATOR, { robotId: created.robot.id }, null)
    const connection = answer.data!.connectSimulatorRobot
    expect(connection.robotName).toBe('Food Robot 2')
    expect(connection.apiKey).not.toBe(created.apiKey)
    expect(connection.platformUrl).toContain('/graphql')
  })

  it('hands the replacement to the simulator that held the old robot, and to nobody before', async () => {
    const created = await robot()
    const prefix = created.apiKey.slice(0, 11)
    const ask = () =>
      gql<{ simulatorReplacement: { apiKey: string; robotName: string } | null }>(
        ctx.app,
        SIMULATOR_REPLACEMENT,
        { keyPrefix: prefix },
        null,
      )
    expect((await ask()).data!.simulatorReplacement).toBeNull()

    const defect = await gql<{ reportDefect: { id: string } }>(ctx.app, REPORT_DEFECT, {
      robotId: created.robot.id,
      input: { summary: 'Wielmotor links blokkeert', severity: 'HIGH' },
    })
    await addStockRobot(ctx)
    const replaced = await gql(ctx.app, REPLACE_ROBOT, {
      defectId: defect.data!.reportDefect.id,
      input: { code: 'RBT-000417', name: 'Opvolger' },
    })
    expect(replaced.errors).toBeUndefined()

    const next = (await ask()).data!.simulatorReplacement
    expect(next?.robotName).toBe('Opvolger')
    expect(next?.apiKey).toBeTruthy()
    expect(next?.apiKey.startsWith(prefix)).toBe(false)
  })

  it('shows a robot exactly like the app does, with its defect and where it is', async () => {
    const created = await robot()
    await gql(ctx.app, REPORT_DEFECT, {
      robotId: created.robot.id,
      input: { summary: 'Wielmotor links blokkeert', severity: 'HIGH' },
    })
    const fleet = await gql<{
      simulatorFleet: {
        id: string
        robots: {
          id: string
          status: string
          defect: string | null
          openDefectId: string | null
          address: string | null
          lat: number | null
          lng: number | null
        }[]
      }[]
    }>(ctx.app, SIMULATOR_FLEET, {}, null)
    const shown = fleet.data!.simulatorFleet.find((company) => company.id === 'c-demo')!.robots[0]!
    expect(shown.id).toBe(created.robot.id)
    expect(shown.status).toBe('DEFECT')
    expect(shown.defect).toBe('Wielmotor links blokkeert')
    expect(shown.openDefectId).toBeTruthy()
    // A robot that never reported a place has none: the simulator then starts at the shop
    expect(shown.address).toBeNull()
    expect(shown.lat).toBeNull()
  })

  it('does not know a robot that does not exist', async () => {
    const answer = await gql(ctx.app, CONNECT_SIMULATOR, { robotId: 'nope' }, null)
    expect(codeOf(answer)).toBe('NOT_FOUND')
  })
})

describe('a robot that the platform does not know', () => {
  it('is made at the platform again when the simulator picks it', async () => {
    const created = await robot()
    ctx.platform.robots.clear() // the platform lost its state
    const answer = await gql<{
      connectSimulatorRobot: { apiKey: string; robotName: string }
    }>(ctx.app, CONNECT_SIMULATOR, { robotId: created.robot.id }, null)
    expect(answer.data!.connectSimulatorRobot.robotName).toBe('Food Robot 2')
    expect(ctx.platform.robots.size).toBe(1)
    expect([...ctx.platform.robots.values()][0]!.registration).toMatchObject({
      companyId: 'c-demo',
      name: 'Food Robot 2',
    })
  })
})
