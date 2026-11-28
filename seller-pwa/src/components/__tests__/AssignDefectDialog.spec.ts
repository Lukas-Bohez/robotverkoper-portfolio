import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { ApolloError } from '@apollo/client/core'
import { GraphQLError } from 'graphql'
import AssignDefectDialog from '../AssignDefectDialog.vue'

const store = vi.hoisted(() => ({
  technicians: vi.fn(),
  find: vi.fn(),
  assign: vi.fn(),
  callTechnician: vi.fn(),
}))
vi.mock('@/stores/defects', () => ({ useDefectsStore: () => store }))
vi.mock('vue-i18n', async importOriginal => ({
  ...(await importOriginal<typeof import('vue-i18n')>()),
  useI18n: () => ({ t: (key: string) => key }),
}))

const AppDialog = { template: '<div><slot /></div>' }
const UButton = { props: ['disabled', 'loading'], template: '<button :disabled="disabled"><slot /></button>' }
const stubs = { AppDialog, UButton, UBadge: { template: '<span><slot /></span>' }, USkeleton: true, UAlert: true }

const defect = (extra = {}) => ({ id: 'd1', robot: { name: 'Food Robot 1' }, assignedTo: null, ...extra }) as never

async function open(props: Record<string, unknown>) {
  const wrapper = mount(AssignDefectDialog, { props: props as never, global: { stubs } })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  store.technicians.mockReset().mockResolvedValue([
    { email: 'bob@x.test', openDefects: 0, capabilities: [] },
    { email: 'eva@x.test', openDefects: 2, capabilities: ['robots:replace'] },
  ])
  store.assign.mockReset().mockResolvedValue({ id: 'd1', assignedTo: 'eva@x.test' })
  store.find.mockReset()
  store.callTechnician.mockReset().mockResolvedValue({ id: 'd1', callRequestedAt: 'now' })
})

describe('AssignDefectDialog', () => {
  it('assigns the chosen technician', async () => {
    const wrapper = await open({ defect: defect() })
    await wrapper.get('input[value="eva@x.test"]').setValue(true)
    expect(wrapper.findAll('[data-testid="assign-candidate"]')[1]!.text()).toContain('rights.robots_replace')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(store.assign).toHaveBeenCalledWith('d1', 'eva@x.test', null)
    expect(store.callTechnician).not.toHaveBeenCalled()
    expect(wrapper.emitted('assigned')).toHaveLength(1)
  })

  it('when calling: gives the defect to the chosen technician first, then calls', async () => {
    const wrapper = await open({ defect: defect(), call: true })
    const choices = wrapper.findAll<HTMLInputElement>('input[type="radio"]').map(input => input.element.value)
    expect(choices).toEqual(['any', 'bob@x.test', 'eva@x.test'])
    await wrapper.get('input[value="eva@x.test"]').setValue(true)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(store.assign).toHaveBeenCalledWith('d1', 'eva@x.test', null)
    expect(store.callTechnician).toHaveBeenCalledWith('d1')
    expect(store.assign.mock.invocationCallOrder[0]).toBeLessThan(store.callTechnician.mock.invocationCallOrder[0]!)
    expect(wrapper.emitted('assigned')).toHaveLength(1)
  })

  it('when calling with the choice left open: nobody is assigned, every technician is called', async () => {
    const wrapper = await open({ defect: defect(), call: true })
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(store.assign).not.toHaveBeenCalled()
    expect(store.callTechnician).toHaveBeenCalledWith('d1')
  })

  it('when calling the technician the defect already has: only calls', async () => {
    const wrapper = await open({ defect: defect({ assignedTo: 'bob@x.test' }), call: true })
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(store.assign).not.toHaveBeenCalled()
    expect(store.callTechnician).toHaveBeenCalledWith('d1')
  })

  it('does not call when giving the defect to the technician failed', async () => {
    store.assign.mockRejectedValue(new Error('nope'))
    const wrapper = await open({ defect: defect(), call: true })
    await wrapper.get('input[value="bob@x.test"]').setValue(true)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(store.callTechnician).not.toHaveBeenCalled()
    expect(wrapper.emitted('assigned')).toBeUndefined()
  })

  it('rechecks a stale assignment and waits for an explicit new choice', async () => {
    store.assign.mockRejectedValueOnce(new ApolloError({
      graphQLErrors: [new GraphQLError('changed', { extensions: { domainCode: 'assignment_changed' } })],
    }))
    store.find.mockResolvedValue({ id: 'd1', status: 'ASSIGNED', assignedTo: 'bob@x.test' })
    const wrapper = await open({ defect: defect() })
    await wrapper.get('input[value="eva@x.test"]').setValue(true)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(wrapper.get('[data-testid="assign-submit"]').attributes('disabled')).toBeDefined()
    await wrapper.get('[data-testid="assign-refresh"]').trigger('click')
    await flushPromises()
    expect(store.find).toHaveBeenCalledWith('d1')
    expect(wrapper.get('[data-testid="assign-submit"]').attributes('disabled')).toBeDefined()
    expect(store.assign).toHaveBeenCalledTimes(1)

    await wrapper.get('input[value="eva@x.test"]').setValue(true)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(store.assign).toHaveBeenLastCalledWith('d1', 'eva@x.test', 'bob@x.test')
  })

  it('retries only the call when assignment succeeded before a call failure', async () => {
    store.callTechnician.mockRejectedValueOnce(new Error('call failed'))
    const wrapper = await open({ defect: defect(), call: true })
    await wrapper.get('input[value="eva@x.test"]').setValue(true)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(store.assign).toHaveBeenCalledTimes(1)
    expect(store.callTechnician).toHaveBeenCalledTimes(2)
    expect(wrapper.emitted('assigned')).toHaveLength(1)
  })
})
