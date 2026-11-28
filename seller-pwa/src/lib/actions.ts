import type { DropdownMenuItem } from '@nuxt/ui'
import type { RouteLocationRaw } from 'vue-router'

/** One thing a person can do with a row or a page. A screen lists them all; the ⋯ menu shows the ones that apply. */
export interface MenuAction {
  key: string
  label: string
  /** An icon of the Lucide set, for example `i-lucide-qr-code` */
  icon?: string
  /** A link to another screen, instead of a handler */
  to?: RouteLocationRaw
  onSelect?: () => void
  /** Red, and last: archive, put out of service */
  danger?: boolean
  /** The action is only there when this is true (a right the person has, a state the row is in). Default: always. */
  when?: boolean
  disabled?: boolean
}

/**
 * The actions that apply, as the groups of a dropdown menu: the normal ones first in the order they were given, the
 * dangerous ones in a group of their own under a line. An empty list means: no menu at all.
 */
export function menuGroups(actions: readonly MenuAction[]): DropdownMenuItem[][] {
  const applicable = actions.filter(action => action.when !== false)
  const toItem = (action: MenuAction): DropdownMenuItem => ({
    label: action.label,
    icon: action.icon,
    to: action.to,
    onSelect: action.onSelect ? () => action.onSelect?.() : undefined,
    color: action.danger ? 'error' : undefined,
    disabled: action.disabled,
  })
  const normal = applicable.filter(action => !action.danger).map(toItem)
  const danger = applicable.filter(action => action.danger).map(toItem)
  return [normal, danger].filter(group => group.length > 0)
}

/** How many actions the menu would show: a row without any gets no ⋯ button */
export function menuSize(actions: readonly MenuAction[]): number {
  return actions.filter(action => action.when !== false).length
}
