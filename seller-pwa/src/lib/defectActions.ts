import type { Defect } from '@/api/types'
import type { MenuAction } from '@/lib/actions'
import { isOpenStatus } from '@/lib/status'

export type DefectDialogKind = 'assign' | 'call' | 'close' | 'reopen'

/** What the ⋯ menu of a defect needs from the screen: the words, the rights, and what happens when one is chosen */
export interface DefectActionContext {
  t: (key: string) => string
  can: (permission: string) => boolean
  /** The screen is the page of this defect itself: there is no "Details" to open */
  onDetailsPage?: boolean
  openDialog: (kind: DefectDialogKind, defect: Defect) => void
  removeCargo: (defect: Defect) => void
}

/** Food is in the robot and nobody said yet that it was taken out */
export function cargoAboard(defect: Pick<Defect, 'condition' | 'checklistDone'>): boolean {
  return defect.condition?.hasCargo === true && !defect.checklistDone.includes('cargo_removed')
}

/**
 * What can be done with one defect. Every screen that shows a defect (the list, the page of the defect, the page of
 * the robot) builds its ⋯ menu from this one list, so they all offer the same actions in the same order with the same
 * words: choose a technician, call a technician (also with a choice), take the food out, replace, close, reopen.
 */
export function defectActions(defect: Defect, ctx: DefectActionContext): MenuAction[] {
  const open = isOpenStatus(defect.status)
  const { t, can } = ctx
  return [
    {
      key: 'details',
      label: t('defects.details'),
      icon: 'i-lucide-eye',
      when: !ctx.onDetailsPage,
      to: { name: 'defect', params: { id: defect.id } },
    },
    {
      key: 'assign',
      label: defect.assignedTo ? t('defect.assign.change') : t('defect.assign.menu'),
      icon: 'i-lucide-user-round-plus',
      when: open && can('defects:call'),
      onSelect: () => ctx.openDialog('assign', defect),
    },
    {
      key: 'call',
      label: defect.callRequestedAt ? t('defect.callAgain') : t('call.button'),
      icon: 'i-lucide-phone-call',
      when: open && can('defects:call'),
      onSelect: () => ctx.openDialog('call', defect),
    },
    {
      key: 'cargo',
      label: t('defect.cargoOut'),
      icon: 'i-lucide-utensils',
      when: open && cargoAboard(defect) && can('defects:close'),
      onSelect: () => ctx.removeCargo(defect),
    },
    {
      key: 'replace',
      label: t('defect.replace'),
      icon: 'i-lucide-qr-code',
      when: open && can('robots:replace'),
      to: { name: 'replace', params: { id: defect.id } },
    },
    {
      key: 'close',
      label: t('defect.close'),
      icon: 'i-lucide-check',
      when: open && can('defects:close'),
      onSelect: () => ctx.openDialog('close', defect),
    },
    {
      key: 'reopen',
      label: t('defect.reopen'),
      icon: 'i-lucide-rotate-ccw',
      when: !open && defect.status === 'CLOSED' && can('defects:close'),
      onSelect: () => ctx.openDialog('reopen', defect),
    },
  ]
}
