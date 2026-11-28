import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { DefectWatcher } from '../src/defects/defect-watcher.js'
import { createTestApp, domainCodeOf, gql, type TestContext } from './utils/test-app.js'
import {
  CLOSE_DEFECT,
  CREATE_ROBOT,
  DEFECTS,
  REPORT_DEFECT,
  SIMULATOR_FLEET,
} from './utils/operations.js'

let ctx: TestContext

beforeAll(async () => {
  ctx = await createTestApp()
})
afterAll(() => ctx.close())
beforeEach(() => ctx.reset())

async function newRobot() {
  const created = await gql<{ createRobot: { robot: { id: string } } }>(ctx.app, CREATE_ROBOT, {
    companyId: 'c-demo',
    input: { name: 'Food Robot 2', modelId: 'model-food' },
  })
  return created.data!.createRobot.robot.id
}

const openDefects = async () =>
  (
    await gql<{ defects: { id: string; summary: string; severity: string; reportedBy: string }[] }>(
      ctx.app,
      DEFECTS,
      { onlyOpen: true },
    )
  ).data!.defects

describe('a problem of a robot shows up on the website by itself', () => {
  it('opens a defect when the platform says the robot is stuck, once, and again for another problem', async () => {
    const watcher = ctx.app.get(DefectWatcher)
    const id = await newRobot()
    expect(await watcher.scan()).toBe(0) // all fine

    await ctx.platform.simulateCondition(id, {
      errorCode: 'E-STUCK',
      errorText: 'De robot zit vast',
    })
    expect(await watcher.scan()).toBe(1)
    const [defect] = await openDefects()
    expect(defect).toMatchObject({
      summary: 'De robot zit vast',
      severity: 'MEDIUM',
      reportedBy: 'robot',
    })
    // The website says it in its own language: the code is what it translates
    const shown = await gql<{ defects: { id: string; problemCode: string | null }[] }>(
      ctx.app,
      DEFECTS,
      { onlyOpen: true },
    )
    expect(shown.data!.defects[0]!.problemCode).toBe('E-STUCK')

    // Looking again does not make a second defect for the same problem
    expect(await watcher.scan()).toBe(0)
    expect(await openDefects()).toHaveLength(1)
  })

  it('gives the simulator the code of the problem, so the app can say it in its own language', async () => {
    const watcher = ctx.app.get(DefectWatcher)
    const id = await newRobot()
    await ctx.platform.simulateCondition(id, {
      errorCode: 'E-STUCK',
      errorText: 'De robot zit vast',
    })
    await watcher.scan()

    const fleet = await gql<{
      simulatorFleet: {
        id: string
        robots: { id: string; defect: string | null; defectCode: string | null }[]
      }[]
    }>(ctx.app, SIMULATOR_FLEET, {}, null)
    const shown = fleet
      .data!.simulatorFleet.flatMap((company) => company.robots)
      .find((robot) => robot.id === id)
    expect(shown).toMatchObject({ defect: 'De robot zit vast', defectCode: 'E-STUCK' })
  })

  it('a defect that a person wrote has no code: its words stay as they are', async () => {
    const id = await newRobot()
    await ctx.platform.simulateCondition(id, {
      errorCode: 'E-STUCK',
      errorText: 'De robot zit vast',
    })
    await gql(ctx.app, REPORT_DEFECT, {
      robotId: id,
      input: { summary: 'Wielmotor links blokkeert', severity: 'LOW' },
    })
    const shown = await gql<{ defects: { summary: string; problemCode: string | null }[] }>(
      ctx.app,
      DEFECTS,
      { onlyOpen: true },
    )
    expect(shown.data!.defects).toHaveLength(1)
    expect(shown.data!.defects[0]).toMatchObject({
      summary: 'Wielmotor links blokkeert',
      problemCode: null,
    })
  })

  it('takes a tilt or a taken package seriously', async () => {
    const watcher = ctx.app.get(DefectWatcher)
    const id = await newRobot()
    await ctx.platform.simulateCondition(id, {
      tilted: true,
      tiltDegrees: 45,
      errorCode: 'E-TILT',
      errorText: 'De robot is gekanteld',
    })
    await watcher.scan()
    expect((await openDefects())[0]).toMatchObject({
      summary: 'De robot is gekanteld',
      severity: 'HIGH',
    })
  })

  it('closing the defect cleans the problem at the platform and sends the robot home; a new problem is a new defect', async () => {
    const watcher = ctx.app.get(DefectWatcher)
    const id = await newRobot()
    await ctx.platform.simulateCondition(id, {
      errorCode: 'E-STUCK',
      errorText: 'De robot zit vast',
    })
    await watcher.scan()
    const [defect] = await openDefects()

    const closed = await gql(ctx.app, CLOSE_DEFECT, {
      id: defect!.id,
      input: { resolution: 'FALSE_ALARM' },
    })
    expect(closed.errors).toBeUndefined()
    expect(ctx.platform.recovered).toContain(id)
    expect(await watcher.scan()).toBe(0)
    expect(await openDefects()).toHaveLength(0)

    await ctx.platform.simulateCondition(id, {
      errorCode: 'E-SHAKE',
      errorText: 'De robot wordt geschud',
    })
    expect(await watcher.scan()).toBe(1)
    expect(await openDefects()).toHaveLength(1)
  })

  it('does not open a defect again for a problem the platform still shows after the defect was closed', async () => {
    const watcher = ctx.app.get(DefectWatcher)
    const id = await newRobot()
    // A platform that cannot clean the condition by itself keeps the error
    const original = ctx.platform.recoverRobot.bind(ctx.platform)
    ctx.platform.recoverRobot = () => Promise.resolve()
    try {
      await ctx.platform.simulateCondition(id, {
        errorCode: 'E-STUCK',
        errorText: 'De robot zit vast',
      })
      await watcher.scan()
      const [defect] = await openDefects()
      await gql(ctx.app, CLOSE_DEFECT, { id: defect!.id, input: { resolution: 'REPAIRED' } })
      expect(await watcher.scan()).toBe(0)
      expect(await openDefects()).toHaveLength(0)
    } finally {
      ctx.platform.recoverRobot = original
    }
  })
})

describe('what the robot does after the repair', () => {
  /** A robot with food in it that tilted, and the defect the watcher opened for it */
  async function tiltedWithFood() {
    const watcher = ctx.app.get(DefectWatcher)
    const id = await newRobot()
    await ctx.platform.simulateCondition(id, {
      hasCargo: true,
      cargoSummary: 'Bestelling #1',
      tilted: true,
      errorCode: 'E-TILT',
      errorText: 'De robot is gekanteld',
    })
    await watcher.scan()
    return { id, defect: (await openDefects())[0]! }
  }

  const close = (id: string, input: Record<string, unknown>) =>
    gql(ctx.app, CLOSE_DEFECT, { id, input: { resolution: 'REPAIRED', ...input } })

  it('wants a choice while there is food aboard: it is taken out, or the robot goes back or on', async () => {
    const { defect } = await tiltedWithFood()
    const refused = await close(defect.id, {})
    expect(domainCodeOf(refused)).toBe('cargo_still_aboard')
    expect(await openDefects()).toHaveLength(1)
  })

  it('lets the technician send the robot on to the customer', async () => {
    const { id, defect } = await tiltedWithFood()
    expect((await close(defect.id, { next: 'CONTINUE_DELIVERY' })).errors).toBeUndefined()
    expect(ctx.platform.recoveredNext[id]).toBe('CONTINUE')
  })

  it('lets the technician send the robot back to the shop when the food is no longer fit to eat', async () => {
    const { id, defect } = await tiltedWithFood()
    expect((await close(defect.id, { next: 'RETURN_TO_SHOP' })).errors).toBeUndefined()
    expect(ctx.platform.recoveredNext[id]).toBe('RETURN')
  })

  it('takes "the food is out" from the closing itself, so it can be ticked wherever the defect is closed', async () => {
    const { id, defect } = await tiltedWithFood()
    // Even when the technician also says "continue": without food there is nothing to deliver
    expect(
      (await close(defect.id, { cargoRemoved: true, next: 'CONTINUE_DELIVERY' })).errors,
    ).toBeUndefined()
    expect(ctx.platform.recoveredNext[id]).toBe('RETURN')
  })

  it('needs no choice when the robot has no food in it any more, whatever it said when it was reported', async () => {
    const { id, defect } = await tiltedWithFood()
    await ctx.platform.simulateCondition(id, { hasCargo: false, cargoSummary: null })
    expect((await close(defect.id, {})).errors).toBeUndefined()
    expect(ctx.platform.recoveredNext[id]).toBe('RETURN')
  })

  it('lets a false alarm go on with the delivery', async () => {
    const { id, defect } = await tiltedWithFood()
    expect((await close(defect.id, { resolution: 'FALSE_ALARM' })).errors).toBeUndefined()
    expect(ctx.platform.recoveredNext[id]).toBe('CONTINUE')
  })
})

describe('a robot that says it is repaired closes its defects by itself', () => {
  const STUCK = { errorCode: 'E-STUCK', errorText: 'De robot zit vast' }
  const FINE = { errorCode: null, errorText: null, tilted: false, tiltDegrees: null }
  const one = async (id: string) =>
    (
      await gql<{ defect: { id: string; status: string; resolution: string | null; resolvedBy: string | null; resolutionNote: string | null } }>(
        ctx.app,
        `query ($id: ID!) { defect(id: $id) { id status resolution resolvedBy resolutionNote } }`,
        { id },
      )
    ).data!.defect

  it('closes the defect that the problem of the robot opened, as soon as the robot is fine again', async () => {
    const watcher = ctx.app.get(DefectWatcher)
    const id = await newRobot()
    await ctx.platform.simulateCondition(id, STUCK)
    expect(await watcher.scan()).toBe(1)
    const [defect] = await openDefects()

    // The technician presses the button on the robot: the robot reports a clean condition
    const told = ctx.platform.recovered.length
    await ctx.platform.simulateCondition(id, FINE)
    await watcher.scan()

    expect(await openDefects()).toHaveLength(0)
    expect(await one(defect!.id)).toMatchObject({ status: 'CLOSED', resolution: 'REPAIRED', resolvedBy: 'robot' })
    // The platform is not told: it knows, the robot said it
    expect(ctx.platform.recovered).toHaveLength(told)
  })

  it('closes every open defect of the robot: also the one that was typed in', async () => {
    const watcher = ctx.app.get(DefectWatcher)
    const id = await newRobot()
    await ctx.platform.simulateCondition(id, STUCK)
    await watcher.scan()
    const [first] = await openDefects()
    // The first is closed on the website and reopened, and a second one is typed in: two open defects of one robot
    await gql(ctx.app, CLOSE_DEFECT, { id: first!.id, input: { resolution: 'REPAIRED' } })
    const second = await gql<{ reportDefect: { id: string } }>(ctx.app, REPORT_DEFECT, {
      robotId: id,
      input: { summary: 'Het deksel hangt', severity: 'LOW' },
    })
    expect(second.errors).toBeUndefined()
    await gql(ctx.app, `mutation ($id: ID!) { reopenDefect(id: $id) { id } }`, { id: first!.id })
    expect(await openDefects()).toHaveLength(2)

    await ctx.platform.simulateCondition(id, FINE)
    await watcher.scan()

    expect(await openDefects()).toHaveLength(0)
    expect((await one(first!.id)).status).toBe('CLOSED')
    expect((await one(second.data!.reportDefect.id)).status).toBe('CLOSED')
  })

  it('leaves a defect that somebody typed in for a robot that never had a problem alone', async () => {
    const watcher = ctx.app.get(DefectWatcher)
    const id = await newRobot()
    const typed = await gql<{ reportDefect: { id: string } }>(ctx.app, REPORT_DEFECT, {
      robotId: id,
      input: { summary: 'De klep piept', severity: 'LOW' },
    })
    await ctx.platform.simulateCondition(id, FINE)
    await watcher.scan()
    expect((await one(typed.data!.reportDefect.id)).status).toBe('OPEN')
  })

  it('does nothing when the platform says nothing about the robot', async () => {
    const watcher = ctx.app.get(DefectWatcher)
    const id = await newRobot()
    await ctx.platform.simulateCondition(id, STUCK)
    await watcher.scan()
    ctx.platform.conditions.delete(id)
    await watcher.scan()
    expect(await openDefects()).toHaveLength(1)
  })
})
