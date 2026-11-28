import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'
import AppDialog from '../AppDialog.vue'

it('traps focus between the visible controls and restores it on close', async () => {
  const trigger = document.createElement('button')
  document.body.append(trigger)
  trigger.focus()
  const wrapper = mount(AppDialog, {
    attachTo: document.body,
    props: { title: 'Robot' },
    slots: {
      default: '<button id="first">First</button><div hidden><button data-autofocus>Hidden</button></div><button disabled>Disabled</button><button id="last">Last</button>',
    },
  })

  try {
    const first = wrapper.get('#first').element as HTMLElement
    const last = wrapper.get('#last').element as HTMLElement
    for (const item of [first, last]) {
      item.getClientRects = () => [item.getBoundingClientRect()] as unknown as DOMRectList
    }
    first.focus()
    await wrapper.get('[role="dialog"]').trigger('keydown', { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(last)
    await wrapper.get('[role="dialog"]').trigger('keydown', { key: 'Tab' })
    expect(document.activeElement).toBe(first)
    await wrapper.get('[role="dialog"]').trigger('keydown', { key: 'Escape' })
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
    expect(document.activeElement).toBe(trigger)
  } finally {
    if (wrapper.exists()) wrapper.unmount()
    trigger.remove()
  }
})
