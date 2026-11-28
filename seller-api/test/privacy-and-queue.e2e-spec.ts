import { DataSource } from 'typeorm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { Defect } from '../src/defects/entities/defect.entity.js'
import { createTestApp, gql, type TestContext } from './utils/test-app.js'
import {
  CALL_TECHNICIAN,
  CLOSE_DEFECT,
  CREATE_ROBOT,
  DEFECT,
  DEFECTS,
  REPORT_DEFECT,
} from './utils/operations.js'

let ctx: TestContext

beforeAll(async () => {
  ctx = await createTestApp()
})
afterAll(() => ctx.close())
beforeEach(() => ctx.reset())

async function newRobot(name = 'Food Robot 2') {
  const created = await gql<{ createRobot: { robot: { id: string } } }>(ctx.app, CREATE_ROBOT, {
    companyId: 'c-demo',
    input: { name, modelId: 'model-food' },
  })
  return created.data!.createRobot.robot.id
}

type Shown = {
  id: string
  summary: string
  condition: { hasCargo: boolean; cargoSummary: string | null } | null
  location: { address: string } | null
  callRequestedAt: string | null
}
const shown = async (id: string) =>
  (await gql<{ defect: Shown }>(ctx.app, DEFECT, { id })).data!.defect
const open = async () =>
  (await gql<{ defects: Shown[] }>(ctx.app, DEFECTS, { onlyOpen: true })).data!.defects

/** What a platform may send about a robot with an order: the customer, the street, the dishes */
const NOSY = {
  hasCargo: true,
  cargoSummary: '1× Hamburger, 1× Gelato voor Arthur Wouters',
  location: {
    country: 'BE',
    address: 'Onderweg naar Oefenweg 14',
    longitude: 3.25,
    latitude: 50.82,
  },
}

describe('need to know: nothing about the customer reaches the technician', () => {
  it('leaves out names, streets and dishes, whatever the platform sends', async () => {
    const id = await newRobot()
    await ctx.platform.simulateCondition(id, NOSY)
    const reported = await gql<{ reportDefect: Shown }>(ctx.app, REPORT_DEFECT, {
      robotId: id,
      input: { summary: 'Vast', severity: 'MEDIUM' },
    })
    const defect = reported.data!.reportDefect
    expect(defect.condition).toMatchObject({ hasCargo: true, cargoSummary: 'Lading aan boord' })
    expect(defect.location?.address).toBe('Locatie')
    const text = JSON.stringify([await shown(defect.id), await open()])
    expect(text).not.toMatch(/Arthur|Wouters|Oefenweg|Hamburger|Gelato/)
  })

  it('keeps the number and the kind of the order, which a technician may know', async () => {
    const id = await newRobot()
    await ctx.platform.simulateCondition(id, {
      hasCargo: true,
      cargoSummary: 'Bestelling #7 (eten)',
      location: { country: 'BE', address: 'Onderweg', longitude: 3.25, latitude: 50.82 },
    })
    const reported = await gql<{ reportDefect: Shown }>(ctx.app, REPORT_DEFECT, {
      robotId: id,
      input: { summary: 'Vast', severity: 'MEDIUM' },
    })
    expect(reported.data!.reportDefect.condition?.cargoSummary).toBe('Bestelling #7 (eten)')
    expect(reported.data!.reportDefect.location?.address).toBe('Onderweg')
  })

  it('also cleans what an older version stored in a defect', async () => {
    const id = await newRobot()
    await ctx.platform.simulateCondition(id, {
      hasCargo: true,
      cargoSummary: 'Bestelling #1 (eten)',
    })
    const reported = await gql<{ reportDefect: Shown }>(ctx.app, REPORT_DEFECT, {
      robotId: id,
      input: { summary: 'Vast', severity: 'MEDIUM' },
    })
    const repository = ctx.app.get(DataSource).getMongoRepository(Defect)
    const stored = (await repository.find())[0]!
    stored.condition = {
      ...stored.condition!,
      hasCargo: true,
      cargoSummary: 'Gelato voor Arthur Wouters',
      location: {
        country: 'BE',
        address: 'Oefenweg 14',
        geometry: { type: 'Point', coordinates: [3.2, 50.8] },
      },
    }
    stored.location = {
      country: 'BE',
      address: 'Oefenweg 14',
      geometry: { type: 'Point', coordinates: [3.2, 50.8] },
    }
    await repository.save(stored)
    await ctx.platform.simulateCondition(id, { hasCargo: false })
    // Closed: the moment of reporting is kept, but cleaned
    await gql(ctx.app, CLOSE_DEFECT, {
      id: reported.data!.reportDefect.id,
      input: { resolution: 'FALSE_ALARM' },
    })
    const text = JSON.stringify(await shown(reported.data!.reportDefect.id))
    expect(text).not.toMatch(/Arthur|Wouters|Oefenweg|Gelato/)
    expect(text).toContain('Lading aan boord')
  })
})

describe('what a technician sees of the cargo is how the robot is now', () => {
  it('says no food any more once the robot delivered, while the defect is open', async () => {
    const id = await newRobot()
    await ctx.platform.simulateCondition(id, {
      hasCargo: true,
      cargoSummary: 'Bestelling #3 (eten)',
    })
    const reported = await gql<{ reportDefect: Shown }>(ctx.app, REPORT_DEFECT, {
      robotId: id,
      input: { summary: 'Vast', severity: 'MEDIUM' },
    })
    expect((await shown(reported.data!.reportDefect.id)).condition?.hasCargo).toBe(true)

    await ctx.platform.simulateCondition(id, { hasCargo: false, cargoSummary: null })
    const now = await shown(reported.data!.reportDefect.id)
    expect(now.condition?.hasCargo).toBe(false)
    expect((await open())[0]!.condition?.hasCargo).toBe(false)
  })
})

describe('the priority queue of the technicians', () => {
  it('puts a defect a technician was called for in front of the others', async () => {
    const ids: string[] = []
    for (const name of ['Robot 1', 'Robot 2', 'Robot 3']) {
      const id = await newRobot(name)
      const reported = await gql<{ reportDefect: Shown }>(ctx.app, REPORT_DEFECT, {
        robotId: id,
        input: { summary: name, severity: 'LOW' },
      })
      ids.push(reported.data!.reportDefect.id)
    }
    expect((await open()).map((d) => d.summary)).toEqual(['Robot 1', 'Robot 2', 'Robot 3']) // oldest first

    await gql(ctx.app, CALL_TECHNICIAN, { id: ids[2] })
    expect((await open()).map((d) => d.summary)).toEqual(['Robot 3', 'Robot 1', 'Robot 2'])

    // Two calls: the one that waits longest is first
    await gql(ctx.app, CALL_TECHNICIAN, { id: ids[1] })
    expect((await open()).map((d) => d.summary)).toEqual(['Robot 3', 'Robot 2', 'Robot 1'])
  })

  it('puts food on board in front of a defect without, and a worse one before a lighter one', async () => {
    const a = await newRobot('Without food')
    const b = await newRobot('With food')
    const c = await newRobot('Serious')
    await gql(ctx.app, REPORT_DEFECT, {
      robotId: a,
      input: { summary: 'Without food', severity: 'MEDIUM' },
    })
    await ctx.platform.simulateCondition(b, {
      hasCargo: true,
      cargoSummary: 'Bestelling #1 (eten)',
    })
    await gql(ctx.app, REPORT_DEFECT, {
      robotId: b,
      input: { summary: 'With food', severity: 'LOW' },
    })
    await gql(ctx.app, REPORT_DEFECT, {
      robotId: c,
      input: { summary: 'Serious', severity: 'HIGH' },
    })
    expect((await open()).map((d) => d.summary)).toEqual(['With food', 'Serious', 'Without food'])
  })
})
