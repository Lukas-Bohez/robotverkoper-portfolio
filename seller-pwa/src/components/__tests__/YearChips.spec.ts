import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import YearChips, { type YearFilter } from '../YearChips.vue'

const i18n = createI18n({ legacy: false, locale: 'en', messages: { en: { years: { label: 'Year', cold: 'Archive' } } } })
// A plain button per chip: this checks what a chip chooses, not how Nuxt UI draws it
const button = { template: '<button type="button" :aria-pressed="$attrs[\'aria-pressed\']"><slot /></button>' }

function mountChips(modelValue: YearFilter) {
  return mount(YearChips, {
    props: { modelValue, years: [2025, 2024], now: new Date('2026-10-30T12:00:00Z') },
    global: { plugins: [i18n], stubs: { UButton: button } },
  })
}

describe('YearChips', () => {
  it('lets the archive start before the oldest year chip, so nothing is in two places', async () => {
    const wrapper = mountChips({ year: 2026, cold: false })
    await wrapper.get('[data-testid="year-cold"]').trigger('click')
    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual([{ year: null, cold: true, before: 2024 }])
  })

  it('a year chip has no "before"', async () => {
    const wrapper = mountChips({ year: null, cold: true, before: 2024 })
    await wrapper.get('[data-testid="year-2025"]').trigger('click')
    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual([{ year: 2025, cold: true, before: null }])
  })

  it('starts the archive at this year when there are no older years', async () => {
    const wrapper = mount(YearChips, {
      props: { modelValue: { year: 2026, cold: false }, years: [], now: new Date('2026-10-30T12:00:00Z') },
      global: { plugins: [i18n], stubs: { UButton: button } },
    })
    await wrapper.get('[data-testid="year-cold"]').trigger('click')
    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual([{ year: null, cold: true, before: 2026 }])
  })
})
