import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  codeOf,
  createTestApp,
  domainCodeOf,
  gql,
  TECH,
  type TestContext,
} from './utils/test-app.js'
import { MY_PREFERENCES, SAVE_MY_PREFERENCES } from './utils/operations.js'

let ctx: TestContext

beforeAll(async () => {
  ctx = await createTestApp()
})
afterAll(() => ctx.close())
beforeEach(() => ctx.reset())

interface Look {
  brandColor: string | null
  colorMode: string
}

describe('the look of the app, per person', () => {
  it('starts with the colours of the design and the mode of the device', async () => {
    const { data } = await gql<{ myPreferences: Look }>(ctx.app, MY_PREFERENCES)
    expect(data?.myPreferences).toEqual({ brandColor: null, colorMode: 'SYSTEM' })
  })

  it('keeps a colour and a mode, and leaves what is not sent alone', async () => {
    const saved = await gql<{ saveMyPreferences: Look }>(ctx.app, SAVE_MY_PREFERENCES, {
      input: { brandColor: '#DB2777', colorMode: 'DARK' },
    })
    expect(saved.data?.saveMyPreferences).toEqual({ brandColor: '#db2777', colorMode: 'DARK' })

    // Only the mode changes: the colour stays as it was
    const mode = await gql<{ saveMyPreferences: Look }>(ctx.app, SAVE_MY_PREFERENCES, {
      input: { colorMode: 'LIGHT' },
    })
    expect(mode.data?.saveMyPreferences).toEqual({ brandColor: '#db2777', colorMode: 'LIGHT' })

    // The next visit (another device, the same login) reads exactly that
    const again = await gql<{ myPreferences: Look }>(ctx.app, MY_PREFERENCES)
    expect(again.data?.myPreferences).toEqual({ brandColor: '#db2777', colorMode: 'LIGHT' })
  })

  it('gives the colours of the design back when the colour is cleared', async () => {
    await gql(ctx.app, SAVE_MY_PREFERENCES, { input: { brandColor: '#4f46e5' } })
    const cleared = await gql<{ saveMyPreferences: Look }>(ctx.app, SAVE_MY_PREFERENCES, {
      input: { brandColor: null },
    })
    expect(cleared.data?.saveMyPreferences.brandColor).toBeNull()
  })

  it('refuses a colour that is not #rrggbb', async () => {
    const wrong = await gql(ctx.app, SAVE_MY_PREFERENCES, { input: { brandColor: 'rood' } })
    expect(codeOf(wrong)).toBe('BAD_REQUEST')
    expect(domainCodeOf(wrong)).toBe('invalid_colour')
  })

  it('keeps one preference per login, so a colleague keeps their own', async () => {
    await gql(ctx.app, SAVE_MY_PREFERENCES, {
      input: { brandColor: '#db2777', colorMode: 'DARK' },
    })
    const colleague = await gql<{ myPreferences: Look }>(ctx.app, MY_PREFERENCES, {}, TECH)
    expect(colleague.data?.myPreferences).toEqual({ brandColor: null, colorMode: 'SYSTEM' })
  })
})
