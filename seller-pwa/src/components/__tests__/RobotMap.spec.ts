import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import RobotMap from '../RobotMap.vue'

const mapbox = vi.hoisted(() => ({
  events: new Map<string, (event: { error?: { status: number } }) => void>(),
  create: vi.fn(), remove: vi.fn(), resize: vi.fn(),
  pending: false,
  release: null as null | (() => void),
}))
vi.mock('mapbox-gl', async () => {
  if (mapbox.pending) await new Promise<void>(resolve => { mapbox.release = resolve })
  return { default: {
    Map: class {
      constructor() { mapbox.create() }
      addControl() {}
      on(name: string, callback: (event: { error?: { status: number } }) => void) { mapbox.events.set(name, callback) }
      remove() { mapbox.remove() }
      resize() { mapbox.resize() }
      addSource() {}
      addLayer() {}
    },
    Marker: class {
      setLngLat() { return this }
      addTo() { return this }
    },
    NavigationControl: class {},
  } }
})
vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))
const options = {
  props: { point: { latitude: 50.8, longitude: 3.2 }, label: 'Kortrijk' },
  global: { stubs: { UIcon: true } },
}
beforeEach(() => {
  vi.stubEnv('VITE_MAPBOX_TOKEN', 'pk.test')
  vi.clearAllMocks()
  mapbox.events.clear()
})
afterEach(() => vi.unstubAllEnvs())

it('explains when the token is missing instead of showing an empty map', async () => {
  vi.stubEnv('VITE_MAPBOX_TOKEN', '')
  const wrapper = mount(RobotMap, options)
  await flushPromises()
  expect(wrapper.text()).toContain('map.missingToken')
  expect(wrapper.text()).toContain('Kortrijk')
  expect(mapbox.create).not.toHaveBeenCalled()
  wrapper.unmount()
})

it.each([401, 403])('shows a readable fallback for HTTP %i and disposes of the map', async status => {
  const wrapper = mount(RobotMap, options)
  await flushPromises()
  expect(mapbox.create).toHaveBeenCalledOnce()
  mapbox.events.get('error')?.({ error: { status } })
  await flushPromises()
  expect(wrapper.text()).toContain('map.unavailable')
  expect(wrapper.text()).toContain('Kortrijk')
  wrapper.unmount()
  expect(mapbox.remove).toHaveBeenCalledOnce()
})
