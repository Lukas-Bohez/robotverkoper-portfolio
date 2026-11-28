import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import DefectStatus from '../DefectStatus.vue'

const StatusBadge = { props: ['kind', 'value'], template: '<span :data-kind="kind">{{ value }}</span>' }
const UBadge = { template: '<span data-testid="defect-called"><slot /></span>' }

function show(defect: { status: string; callRequestedAt?: string | null }) {
  return mount(DefectStatus, {
    props: { defect: defect as never },
    global: { stubs: { StatusBadge, UBadge }, mocks: { $t: (key: string) => key } },
  })
}

describe('DefectStatus', () => {
  it('says that a technician was called, for a defect nobody left for yet', () => {
    expect(show({ status: 'OPEN', callRequestedAt: '2026-10-26T10:00:00Z' }).find('[data-testid="defect-called"]').text()).toBe('defects.states.called')
    expect(show({ status: 'ASSIGNED', callRequestedAt: '2026-10-26T10:00:00Z' }).find('[data-testid="defect-called"]').exists()).toBe(true)
  })

  it('does not say it before anyone was called, nor once the technician is on the way or the defect is done', () => {
    expect(show({ status: 'OPEN' }).find('[data-testid="defect-called"]').exists()).toBe(false)
    expect(show({ status: 'EN_ROUTE', callRequestedAt: '2026-10-26T10:00:00Z' }).find('[data-testid="defect-called"]').exists()).toBe(false)
    expect(show({ status: 'CLOSED', callRequestedAt: '2026-10-26T10:00:00Z' }).find('[data-testid="defect-called"]').exists()).toBe(false)
  })
})
