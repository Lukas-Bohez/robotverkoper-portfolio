import { createI18n } from 'vue-i18n'
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import nl from '@/locales/nl.json'
import { MAX_ITEMS, emptyRow, type ItemRow } from '@/lib/dossier-form'
import DossierItemsEditor from '../DossierItemsEditor.vue'

/** The Nuxt UI parts are stubbed: this checks the list (add, remove, what is in each row), not how an input is drawn */
const field = { props: ['label'], template: '<div data-testid="field"><span v-if="label" data-testid="field-label">{{ label }}</span><slot /></div>' }
const input = { props: ['modelValue'], template: '<input :value="modelValue" @input="$emit(\'update:modelValue\', $event.target.value)" />' }
const button = { template: '<button type="button"><slot /></button>' }
const stubs = { UFormField: field, FormField: field, UInput: input, Input: input, UButton: button, Button: button }
const i18n = createI18n({ legacy: false, locale: 'nl', messages: { nl } })

const mountEditor = (rows: ItemRow[]) =>
  mount(DossierItemsEditor, { props: { modelValue: rows, label: 'Wat is er verloren?', hint: 'Laat leeg om…' }, global: { stubs, plugins: [i18n] } })

describe('DossierItemsEditor', () => {
  it('shows a row for each line, with the label and the hint above', () => {
    const wrapper = mountEditor([{ description: 'Pizza', quantity: '2', value: '24' }, emptyRow()])
    expect(wrapper.get('legend').text()).toBe('Wat is er verloren?')
    expect(wrapper.text()).toContain('Laat leeg om…')
    expect(wrapper.findAll('[data-testid="item-row"]')).toHaveLength(2)
    expect((wrapper.findAll('[data-testid="item-description"]')[0]!.element as HTMLInputElement).value).toBe('Pizza')
  })

  it('names the columns once, above the first row', () => {
    const wrapper = mountEditor([emptyRow(), emptyRow()])
    expect(wrapper.findAll('[data-testid="field-label"]').map(label => label.text())).toEqual(['Omschrijving', 'Aantal', 'Waarde in euro (samen)'])
  })

  it('adds an empty row', async () => {
    const wrapper = mountEditor([])
    await wrapper.get('[data-testid="item-add"]').trigger('click')
    expect(wrapper.emitted('update:modelValue')![0]).toEqual([[emptyRow()]])
  })

  it('takes a row away without touching the others', async () => {
    const rows = [
      { description: 'Pizza', quantity: '1', value: '' },
      { description: 'Drankje', quantity: '1', value: '' },
    ]
    const wrapper = mountEditor(rows)
    await wrapper.findAll('[data-testid="item-remove"]')[0]!.trigger('click')
    expect(wrapper.emitted('update:modelValue')![0]).toEqual([[rows[1]]])
  })

  it('does not allow more rows than a dossier can hold', () => {
    const full = mountEditor(Array.from({ length: MAX_ITEMS }, () => emptyRow()))
    expect(full.get('[data-testid="item-add"]').attributes('disabled')).toBeDefined()
    const room = mountEditor(Array.from({ length: MAX_ITEMS - 1 }, () => emptyRow()))
    expect(room.get('[data-testid="item-add"]').attributes('disabled')).toBeUndefined()
  })
})
