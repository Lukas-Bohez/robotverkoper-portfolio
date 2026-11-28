import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { ADMIN, TECH, codeOf, createTestApp, domainCodeOf, gql, type TestContext } from './utils/test-app.js'
import {
  CREATE_DOSSIER,
  DOSSIER,
  DOSSIERS,
  REPLACE_ROBOT,
  UPDATE_DOSSIER,
} from './utils/operations.js'
import { MARKSE, addAccount, addStockRobot, createRobot, reportDefect, setCondition } from './utils/helpers.js'

interface Dossier {
  id: string
  reference: string
  version: number
  kind: string
  status: string
  robotName: string
  robotSerial: string
  modelName: string | null
  companyName: string
  occurredAt: string
  place: string | null
  location: { address: string; geometry: { coordinates: [number, number] } } | null
  description: string
  items: { description: string; quantity: number; value: number | null }[]
  outcomeNote: string
  policeReference: string | null
  history: { by: string; kind: string; note: string | null }[]
  reportedBy: string
  defectId: string | null
  robot: { id: string; name: string } | null
  company: { id: string; name: string } | null
  defect: { id: string; summary: string; status: string; severity: string } | null
  replacement: { id: string; name: string } | null
}

let ctx: TestContext

beforeAll(async () => {
  ctx = await createTestApp()
})
afterAll(() => ctx.close())
beforeEach(async () => {
  await ctx.reset()
  await addAccount(ctx, TECH, 'technician')
})

const make = (robotId: string, input: Record<string, unknown>, as = ADMIN) =>
  gql<{ createDossier: Dossier }>(ctx.app, CREATE_DOSSIER, { robotId, input }, as)
const change = (id: string, input: Record<string, unknown>, as = ADMIN) =>
  gql<{ updateDossier: Dossier }>(ctx.app, UPDATE_DOSSIER, { id, input }, as)
const list = async (variables: Record<string, unknown> = {}, as = ADMIN) =>
  (await gql<{ dossiers: Dossier[] }>(ctx.app, DOSSIERS, variables, as)).data!.dossiers

describe('the dossier of a stolen robot', () => {
  it('is made in one go: the robot as it was, a defect to replace it with, and a number to quote', async () => {
    const robot = await createRobot(ctx, 'Food Robot 2')
    const made = await make(robot.id, {
      kind: 'THEFT',
      place: 'Parking van de Colruyt, Kortrijk',
      description: 'De robot werd van het fietspad meegenomen.',
      summary: 'Robot gestolen',
    })
    expect(made.errors).toBeUndefined()
    const dossier = made.data!.createDossier

    expect(dossier.reference).toMatch(/^DOS-\d{4}-0001$/)
    expect(dossier).toMatchObject({
      kind: 'THEFT',
      status: 'OPEN',
      robotName: 'Food Robot 2',
      robotSerial: robot.serial,
      modelName: expect.any(String),
      companyName: expect.any(String),
      place: 'Parking van de Colruyt, Kortrijk',
      description: 'De robot werd van het fietspad meegenomen.',
      reportedBy: ADMIN,
      robot: { id: robot.id, name: 'Food Robot 2' },
    })
    // Replacing the robot goes through a defect: one was opened, with the text of the person, and it is serious
    expect(dossier.defectId).toBeTruthy()
    expect(dossier.defect).toMatchObject({ id: dossier.defectId, summary: 'Robot gestolen', severity: 'HIGH' })
    expect(dossier.history).toEqual([{ by: ADMIN, kind: 'created', note: null }])
  })

  it('requires the reporter to confirm the same location the robot still reports', async () => {
    const robot = await createRobot(ctx)
    await setCondition(ctx, robot.id, { location: MARKSE })
    const confirmedPoint = { type: 'Point', coordinates: [MARKSE.longitude, MARKSE.latitude] }
    const stale = await make(robot.id, {
      kind: 'THEFT',
      locationConfirmed: true,
      confirmedPoint: { ...confirmedPoint, coordinates: [3, 50] },
    })
    expect(domainCodeOf(stale)).toBe('incident_location_changed')
    expect(await list()).toHaveLength(0)

    const confirmed = await make(robot.id, { kind: 'THEFT', locationConfirmed: true, confirmedPoint })
    expect(confirmed.errors).toBeUndefined()
    expect(confirmed.data?.createDossier).toMatchObject({ locationConfirmed: true })
  })

  it('uses the defect that is open already, and does not open a second one', async () => {
    const robot = await createRobot(ctx)
    const defect = await reportDefect(ctx, robot.id, 'Sensor vast')
    const made = await make(robot.id, { kind: 'THEFT', summary: 'Robot gestolen' })
    expect(made.data!.createDossier.defectId).toBe(defect.id)
    expect(made.data!.createDossier.defect?.summary).toBe('Sensor vast')
  })

  it('numbers the dossiers of the year one after the other', async () => {
    const first = await createRobot(ctx, 'Robot A')
    const second = await createRobot(ctx, 'Robot B')
    const a = (await make(first.id, { kind: 'THEFT' })).data!.createDossier
    const b = (await make(second.id, { kind: 'THEFT' })).data!.createDossier
    expect(a.reference.endsWith('-0001')).toBe(true)
    expect(b.reference.endsWith('-0002')).toBe(true)
  })

  it('still has an answer when the robot is replaced: the dossier keeps its words, and names the new robot', async () => {
    const robot = await createRobot(ctx, 'Food Robot 2')
    const dossier = (await make(robot.id, { kind: 'THEFT', summary: 'Robot gestolen' })).data!.createDossier

    // The robot is replaced through the defect of the dossier: the same flow as for any robot
    await addStockRobot(ctx)
    const replacement = await gql(ctx.app, REPLACE_ROBOT, { defectId: dossier.defectId, input: { code: 'RBT-000417', name: 'Bot B' } })
    expect(replacement.errors).toBeUndefined()
    const after = (await gql<{ dossier: Dossier }>(ctx.app, DOSSIER, { id: dossier.id })).data!.dossier
    expect(after.robotName).toBe('Food Robot 2')
    expect(after.replacement?.name).toBe('Bot B')
    expect(after.defect?.status).toBe('REPLACED')
  })
})

describe('the dossier of lost goods', () => {
  it('takes what was aboard from the platform, and where the robot was heard', async () => {
    const robot = await createRobot(ctx)
    await setCondition(ctx, robot.id, {
      hasCargo: true,
      cargoSummary: 'Bestelling #12 (eten)',
      location: MARKSE,
    })
    const dossier = (await make(robot.id, { kind: 'LOSS' })).data!.createDossier

    expect(dossier.items).toEqual([{ description: 'Bestelling #12 (eten)', quantity: 1, value: null }])
    expect(dossier.location?.geometry.coordinates).toEqual([MARKSE.longitude, MARKSE.latitude])
    // Need to know: the platform says "Locatie", not the street of the customer
    expect(dossier.location?.address).toBe('Locatie')
    // The robot itself is still there: no defect is opened for a loss of goods
    expect(dossier.defectId).toBeNull()
  })

  it('always has a place: the last GPS of the robot, or where it was when its defect was reported', async () => {
    const robot = await createRobot(ctx)
    await setCondition(ctx, robot.id, { location: MARKSE })
    const defect = await reportDefect(ctx, robot.id, 'Robot stolen')
    // The platform loses the place of the robot (no GPS fix any more): the place of the defect is where it was last
    await setCondition(ctx, robot.id, { location: null })
    const dossier = (await make(robot.id, { kind: 'THEFT' })).data!.createDossier
    expect(dossier.defectId).toBe(defect.id)
    expect(dossier.location?.geometry.coordinates).toEqual([MARKSE.longitude, MARKSE.latitude])
  })

  it('is linked to the defect that the platform opened for the order that was taken out', async () => {
    const robot = await createRobot(ctx)
    const defect = await reportDefect(ctx, robot.id, 'De bestelling is uit de robot gehaald')
    const dossier = (await make(robot.id, { kind: 'LOSS', description: 'Iemand opende het vak.' })).data!.createDossier
    expect(dossier.defectId).toBe(defect.id)
  })

  it('keeps the lines that the person typed, with a count and a value', async () => {
    const robot = await createRobot(ctx)
    const dossier = (
      await make(robot.id, {
        kind: 'LOSS',
        items: [
          { description: "2 pizza's", quantity: 2, value: 21.5 },
          { description: 'Een pakket met een telefoon' },
        ],
      })
    ).data!.createDossier
    expect(dossier.items).toEqual([
      { description: "2 pizza's", quantity: 2, value: 21.5 },
      { description: 'Een pakket met een telefoon', quantity: 1, value: null },
    ])
  })
})

describe('changing a dossier', () => {
  it('rejects edits based on an older version and keeps the winning update', async () => {
    const robot = await createRobot(ctx)
    const dossier = (await make(robot.id, { kind: 'LOSS' })).data!.createDossier
    expect(dossier.version).toBe(0)
    const updates = await Promise.all([
      change(dossier.id, { expectedVersion: dossier.version, description: 'Eerste melding' }),
      change(dossier.id, { expectedVersion: dossier.version, description: 'Tweede melding' }, TECH),
    ])
    const [winner] = updates.filter((result) => result.data?.updateDossier)
    expect(updates.filter((result) => result.data?.updateDossier)).toHaveLength(1)
    const loser = updates.find((result) => result.errors?.length)!
    expect(domainCodeOf(loser)).toBe('dossier_changed')
    const latest = (await gql<{ dossier: Dossier }>(ctx.app, DOSSIER, { id: dossier.id })).data!.dossier
    expect(latest).toMatchObject({ version: 1, description: winner!.data!.updateDossier.description })
    expect(latest.history).toHaveLength(2)
  })

  it('says in the history what changed, by whom: a status, or something else', async () => {
    const robot = await createRobot(ctx)
    const dossier = (await make(robot.id, { kind: 'THEFT' })).data!.createDossier

    const recovered = (await change(dossier.id, { status: 'RECOVERED', outcomeNote: 'Teruggevonden door de politie.' })).data!
      .updateDossier
    expect(recovered.status).toBe('RECOVERED')
    expect(recovered.outcomeNote).toBe('Teruggevonden door de politie.')
    expect(recovered.history.map((event) => [event.kind, event.note])).toEqual([
      ['created', null],
      ['status', 'RECOVERED'],
    ])

    const edited = (await change(dossier.id, { policeReference: 'PV.KO.2026.12345', place: 'Kortrijk' }, TECH)).data!.updateDossier
    expect(edited).toMatchObject({ policeReference: 'PV.KO.2026.12345', place: 'Kortrijk' })
    expect(edited.history.at(-1)).toEqual({ by: TECH, kind: 'updated', note: null })
  })

  it('closes a dossier with the whole form the website sends', async () => {
    const robot = await createRobot(ctx)
    const dossier = (await make(robot.id, { kind: 'THEFT', summary: 'Robot gestolen' })).data!.createDossier
    const closed = await change(dossier.id, {
      status: 'CLOSED',
      outcomeNote: '',
      place: '',
      policeReference: '',
      description: '',
      items: dossier.items.map((item) => ({ ...item })),
    })
    expect(closed.errors).toBeUndefined()
    expect(closed.data!.updateDossier.status).toBe('CLOSED')
    expect(closed.data!.updateDossier.history.at(-1)).toMatchObject({ kind: 'status', note: 'CLOSED' })
  })

  it('closes and reopens a dossier, each with a line in the history, and keeps what was written', async () => {
    const robot = await createRobot(ctx)
    const dossier = (await make(robot.id, { kind: 'THEFT', summary: 'Robot gestolen', description: 'Weg.' })).data!.createDossier
    await change(dossier.id, { outcomeNote: 'Politie verwittigd.' })
    const closed = (await change(dossier.id, { status: 'CLOSED' })).data!.updateDossier
    expect(closed.status).toBe('CLOSED')
    const reopened = (await change(dossier.id, { status: 'OPEN' })).data!.updateDossier
    expect(reopened.status).toBe('OPEN')
    expect(reopened.outcomeNote).toBe('Politie verwittigd.')
    expect(reopened.description).toBe('Weg.')
    expect(reopened.history.map((event) => [event.kind, event.note])).toEqual([
      ['created', null],
      ['updated', null],
      ['status', 'CLOSED'],
      ['status', 'OPEN'],
    ])
    // Closing twice does not write a second line
    await change(dossier.id, { status: 'CLOSED' })
    const again = (await change(dossier.id, { status: 'CLOSED' })).data!.updateDossier
    expect(again.history.filter((event) => event.note === 'CLOSED')).toHaveLength(2)
    expect((await list({ status: 'CLOSED' })).map((d) => d.id)).toEqual([dossier.id])
    expect(await list({ status: 'OPEN' })).toEqual([])
  })

  it('does not write a line in the history when nothing changed', async () => {
    const robot = await createRobot(ctx)
    const dossier = (await make(robot.id, { kind: 'THEFT', description: 'Weg.' })).data!.createDossier
    const same = (await change(dossier.id, { description: 'Weg.', status: 'OPEN' })).data!.updateDossier
    expect(same.history).toHaveLength(1)
  })

  it('takes the place and the police number away with an empty text, and replaces the lines', async () => {
    const robot = await createRobot(ctx)
    const dossier = (
      await make(robot.id, { kind: 'LOSS', place: 'Kortrijk', policeReference: 'PV1', items: [{ description: 'Een doos', quantity: 1 }] })
    ).data!.createDossier
    const changed = (await change(dossier.id, { place: '', policeReference: '', items: [{ description: 'Twee dozen', quantity: 2, value: 10 }] })).data!
      .updateDossier
    expect(changed.place).toBeNull()
    expect(changed.policeReference).toBeNull()
    expect(changed.items).toEqual([{ description: 'Twee dozen', quantity: 2, value: 10 }])
  })
})

describe('finding dossiers', () => {
  it('lists them newest first, and filters on the status, the robot and the defect', async () => {
    const one = await createRobot(ctx, 'Robot A')
    const two = await createRobot(ctx, 'Robot B')
    const a = (await make(one.id, { kind: 'THEFT' })).data!.createDossier
    const b = (await make(two.id, { kind: 'LOSS' })).data!.createDossier
    await change(a.id, { status: 'NOT_RECOVERED' })

    expect((await list()).map((dossier) => dossier.id)).toEqual([b.id, a.id])
    expect((await list({ status: 'NOT_RECOVERED' })).map((dossier) => dossier.id)).toEqual([a.id])
    expect((await list({ robotId: two.id })).map((dossier) => dossier.id)).toEqual([b.id])
    expect((await list({ defectId: a.defectId })).map((dossier) => dossier.id)).toEqual([a.id])
    expect(await list({ status: 'CLOSED' })).toEqual([])
  })

  it('is read by id, and says so when there is none', async () => {
    const robot = await createRobot(ctx)
    const made = (await make(robot.id, { kind: 'THEFT' })).data!.createDossier
    expect((await gql<{ dossier: Dossier }>(ctx.app, DOSSIER, { id: made.id })).data!.dossier.reference).toBe(made.reference)
    expect(domainCodeOf(await gql(ctx.app, DOSSIER, { id: '65f000000000000000000000' }))).toBe('dossier_not_found')
    expect(domainCodeOf(await gql(ctx.app, DOSSIER, { id: 'nope' }))).toBe('invalid_id')
  })
})

describe('what is refused', () => {
  it('a robot that does not exist', async () => {
    expect(domainCodeOf(await make('nope', { kind: 'THEFT' }))).toBe('robot_not_found')
  })

  it('too many lines, a line without words, a count of nought, a value below nought, a status that does not exist', async () => {
    const robot = await createRobot(ctx)
    const lines = Array.from({ length: 31 }, (_, index) => ({ description: `Ding ${index}`, quantity: 1 }))
    expect((await make(robot.id, { kind: 'LOSS', items: lines })).errors).toBeDefined()
    expect((await make(robot.id, { kind: 'LOSS', items: [{ description: '' }] })).errors).toBeDefined()
    expect((await make(robot.id, { kind: 'LOSS', items: [{ description: 'Doos', quantity: 0 }] })).errors).toBeDefined()
    expect((await make(robot.id, { kind: 'LOSS', items: [{ description: 'Doos', value: -1 }] })).errors).toBeDefined()
    expect((await make(robot.id, { kind: 'WANDERING' })).errors).toBeDefined()
    const dossier = (await make(robot.id, { kind: 'LOSS' })).data!.createDossier
    expect((await change(dossier.id, { status: 'LOST' })).errors).toBeDefined()
  })

  it('nobody without a login, and nobody without a role', async () => {
    const robot = await createRobot(ctx)
    expect(codeOf(await gql(ctx.app, DOSSIERS, {}, null))).toBe('UNAUTHENTICATED')
    expect(codeOf(await gql(ctx.app, DOSSIERS, {}, 'niemand@example.com'))).toBe('FORBIDDEN')
    expect(codeOf(await make(robot.id, { kind: 'THEFT' }, 'niemand@example.com'))).toBe('FORBIDDEN')
  })
})
