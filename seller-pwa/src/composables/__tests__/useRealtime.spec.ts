import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent } from 'vue'
import { useDefectRealtime, useDefectsRealtime } from '../useRealtime'

const subscription = vi.hoisted(() => ({
  result: (_value: unknown) => {},
  error: () => {},
}))
vi.mock('@vue/apollo-composable', () => ({
  useSubscription: () => ({
    onResult: (callback: typeof subscription.result) => { subscription.result = callback },
    onError: (callback: typeof subscription.error) => { subscription.error = callback },
  }),
}))
vi.mock('@/stores/place', () => ({ usePlaceStore: () => ({ variables: {} }) }))

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

it('stops fallback polling when list subscriptions resume and debounces their updates', () => {
  const reload = vi.fn()
  const wrapper = mount(defineComponent({ setup() { useDefectsRealtime(reload); return () => null } }))
  try {
    subscription.error()
    vi.advanceTimersByTime(10_000)
    expect(reload).toHaveBeenCalledTimes(1)
    subscription.result({})
    subscription.result({})
    vi.advanceTimersByTime(300)
    expect(reload).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(20_000)
    expect(reload).toHaveBeenCalledTimes(2)
    subscription.error()
    vi.advanceTimersByTime(10_000)
    expect(reload).toHaveBeenCalledTimes(3)
    wrapper.unmount()
    vi.advanceTimersByTime(20_000)
    expect(reload).toHaveBeenCalledTimes(3)
  } finally { if (wrapper.exists()) wrapper.unmount() }
})

it('stops detail polling on successful subscription data and resumes it after another failure', () => {
  const reload = vi.fn()
  const update = vi.fn()
  const wrapper = mount(defineComponent({
    setup() { useDefectRealtime('defect-1', update, reload); return () => null },
  }))
  try {
    subscription.error()
    vi.advanceTimersByTime(10_000)
    expect(reload).toHaveBeenCalledTimes(1)
    const defect = { id: 'defect-1' }
    subscription.result({ data: { defectUpdated: defect } })
    expect(update).toHaveBeenCalledWith(defect)
    vi.advanceTimersByTime(20_000)
    expect(reload).toHaveBeenCalledTimes(1)
    subscription.error()
    vi.advanceTimersByTime(10_000)
    expect(reload).toHaveBeenCalledTimes(2)
    wrapper.unmount()
    vi.advanceTimersByTime(20_000)
    expect(reload).toHaveBeenCalledTimes(2)
  } finally { if (wrapper.exists()) wrapper.unmount() }
})
