import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import CloseDefectDialog from '../CloseDefectDialog.vue'

const store = vi.hoisted(() => ({ close: vi.fn() }))
vi.mock('@/stores/defects', () => ({ useDefectsStore: () => store }))
vi.mock('vue-i18n', async importOriginal => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key) }),
}))

/** The Nuxt UI parts are stubbed: this checks what the dialog decides, not how an input is drawn */
const AppDialog = { template: '<div><slot /></div>' }
const SelectField = {
  props: ['modelValue', 'options'],
  emits: ['update:modelValue'],
  template:
    '<select :value="modelValue" @change="$emit(\'update:modelValue\', $event.target.value)"><option v-for="o in options" :key="o.value" :value="o.value">{{ o.label }}</option></select>',
}
const UButton = { props: ['disabled', 'loading'], template: '<button :disabled="disabled"><slot /></button>' }
const UAlert = { props: ['title'], template: '<div>{{ title }}</div>' }
const stubs = {
  AppDialog,
  SelectField,
  UButton,
  UAlert,
  UFormField: { template: '<div><slot /></div>' },
  UInput: { template: '<input />' },
  UCheckbox: { template: '<input type="checkbox" />' },
}

/** A defect of a robot with this many open defects (this one included), with or without food in the robot */
const defect = (open: number, cargo: boolean, removed = false) =>
  ({
    id: 'd1',
    checklistDone: removed ? ['cargo_removed'] : [],
    condition: { hasCargo: cargo },
    company: { name: 'Demozaak' },
    robot: { openDefectIds: Array.from({ length: open }, (_, index) => `d${index + 1}`) },
  }) as never

const mountDialog = (props: { defect: never }) => mount(CloseDefectDialog, { props, global: { stubs } })

beforeEach(() => {
  store.close.mockReset().mockResolvedValue({ id: 'd1', status: 'CLOSED' })
})

describe('CloseDefectDialog', () => {
  it('the only open defect of a robot with food aboard: the robot goes on, so what happens with the food must be chosen', async () => {
    const wrapper = mountDialog({ defect: defect(1, true) })
    expect(wrapper.find('[data-testid="close-others"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="close-next"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="close-submit"]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-testid="close-cargo"]').exists()).toBe(true)
  })

  it('a robot with other open defects: only this defect is closed, the robot stays defective, and the food waits for the last one', async () => {
    const wrapper = mountDialog({ defect: defect(3, true) })
    expect(wrapper.get('[data-testid="close-others"]').text()).toBe('closeDefect.othersOpen:{"n":2}')
    expect(wrapper.find('[data-testid="close-after"]').exists()).toBe(false)
    // No choice about the food yet, and nothing blocks the closing
    expect(wrapper.find('[data-testid="close-next"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="close-submit"]').attributes('disabled')).toBeUndefined()

    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(store.close).toHaveBeenCalledWith('d1', { resolution: 'REPAIRED' })
    expect(wrapper.emitted('closed')).toHaveLength(1)
  })

  it('without food and without other defects it says that the robot is back online', () => {
    const wrapper = mountDialog({ defect: defect(1, false) })
    expect(wrapper.get('[data-testid="close-after"]').text()).toBe('closeDefect.after:{"company":"Demozaak"}')
    expect(wrapper.find('[data-testid="close-others"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="close-cargo-section"]').exists()).toBe(false)
  })

  it('a list that does not know the other defects of the robot counts as a robot with one defect', () => {
    const plain = { ...(defect(1, false) as object), robot: {} } as never
    const wrapper = mountDialog({ defect: plain })
    expect(wrapper.find('[data-testid="close-others"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="close-after"]').exists()).toBe(true)
  })
})
