import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import ActionMenu from '../ActionMenu.vue'

/** The Nuxt UI parts are stubbed: this checks what the menu decides, not how Reka UI draws a popup */
const dropdown = {
  props: ['items'],
  template: '<div data-testid="menu" :data-groups="items.length"><slot /></div>',
}
const button = {
  props: ['icon', 'ariaLabel'],
  template: '<button type="button" :aria-label="ariaLabel" :data-icon="icon"><slot /></button>',
}
// Nuxt UI registers its parts under both names (UButton and Button), so both are stubbed
const stubs = { UDropdownMenu: dropdown, DropdownMenu: dropdown, UButton: button, Button: button }

describe('ActionMenu', () => {
  it('is a button with three dots that says what it is for', () => {
    const wrapper = mount(ActionMenu, {
      props: { label: 'Acties voor Food Robot 2', actions: [{ key: 'details', label: 'Details' }] },
      global: { stubs },
    })
    const button = wrapper.get('button')
    expect(button.attributes('aria-label')).toBe('Acties voor Food Robot 2')
    expect(button.attributes('data-icon')).toBe('i-lucide-ellipsis')
  })

  it('gives the menu one group for the normal actions and one for the dangerous ones', () => {
    const wrapper = mount(ActionMenu, {
      props: {
        label: 'Acties',
        actions: [
          { key: 'details', label: 'Details' },
          { key: 'archive', label: 'Archiveren', danger: true },
        ],
      },
      global: { stubs },
    })
    expect(wrapper.get('[data-testid="menu"]').attributes('data-groups')).toBe('2')
  })

  it('shows nothing at all when no action applies', () => {
    const wrapper = mount(ActionMenu, {
      props: { label: 'Acties', actions: [{ key: 'close', label: 'Sluiten', when: false }] },
      global: { stubs },
    })
    expect(wrapper.find('button').exists()).toBe(false)
    expect(wrapper.find('[data-testid="menu"]').exists()).toBe(false)
  })
})
