<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import SelectField from '@/components/SelectField.vue'
import type { Matrix, RightRow } from '@/lib/roles'
import { has } from '@/lib/roles'

/**
 * The table of rights (screens 06 and 13): the rights are the rows, the roles the columns, and a cell is a checkbox.
 * A locked role (the administrator) shows everything ticked and cannot be changed. Used for the roles of a company and
 * for the roles of our own staff; the screen decides what a change does.
 */
export interface MatrixRole {
  id: string
  name: string
  locked: boolean
  /** "NL · EN · FR · DE": the languages in which the role has a name */
  languages: string
  /** The languages that still miss a name (a warning under the role) */
  missing: string[]
}

const props = defineProps<{
  roles: MatrixRole[]
  rows: RightRow[]
  matrix: Matrix
  rightLabel: (row: RightRow) => string
  groupLabel: (group: string) => string
  /** Show the key under the label (`tenant:manage`): handy for developers, hidden for customers */
  showKeys?: boolean
}>()
const emit = defineEmits<{ toggle: [roleId: string, key: string] }>()

const { t } = useI18n()
const compact = ref(false)
const selectedRole = ref('')
let desktop: MediaQueryList | undefined

function updateLayout() {
  compact.value = desktop?.matches === false
}

onMounted(() => {
  if (!window.matchMedia) return
  desktop = window.matchMedia('(min-width: 48rem)')
  updateLayout()
  desktop.addEventListener('change', updateLayout)
})
onBeforeUnmount(() => desktop?.removeEventListener('change', updateLayout))

const mobileRole = computed({
  get: () => props.roles.find(role => role.id === selectedRole.value)?.id ?? props.roles[0]?.id ?? '',
  set: id => (selectedRole.value = id),
})
const roleOptions = computed(() => props.roles.map(role => ({ value: role.id, label: role.name })))
const visibleRoles = computed(() => compact.value ? props.roles.filter(role => role.id === mobileRole.value) : props.roles)

/** The rows grouped, in order: a heading row, then its rights */
function groups(): { group: string; rows: RightRow[] }[] {
  const result: { group: string; rows: RightRow[] }[] = []
  for (const row of props.rows) {
    const last = result.at(-1)
    if (last && last.group === row.group) last.rows.push(row)
    else result.push({ group: row.group, rows: [row] })
  }
  return result
}
</script>

<template>
  <SelectField
    v-if="compact && roles.length > 1"
    v-model="mobileRole"
    :label="t('team.role')"
    :options="roleOptions"
    data-testid="matrix-role-select"
  />
  <div class="min-w-0 overflow-x-auto overscroll-x-contain rounded-2xl border border-default bg-default" data-testid="rights-matrix">
    <table class="w-full text-left text-small max-md:table-fixed md:min-w-[720px]">
      <thead>
        <tr class="align-top">
          <th scope="col" class="w-[56%] px-3 py-4 text-caption font-normal text-muted md:w-[40%] md:px-6">{{ t('matrix.right') }}</th>
          <th v-for="role in visibleRoles" :key="role.id" scope="col" class="wrap-anywhere px-2 py-4 text-center font-normal" data-testid="matrix-role">
            <div class="flex flex-col items-center gap-2">
              <span class="font-semibold" data-testid="matrix-role-name">{{ role.name }}</span>
              <span class="text-caption text-muted">{{ role.languages }}</span>
              <UBadge v-if="role.locked" color="neutral" variant="subtle" class="max-w-full">{{ t('matrix.locked') }}</UBadge>
              <UBadge v-else-if="role.missing.length" color="warning" variant="subtle" class="max-w-full" data-testid="matrix-missing">
                {{ t('matrix.missing', { languages: role.missing.map(code => code.toUpperCase()).join(' / ') }) }}
              </UBadge>
              <slot name="role-actions" :role="role" />
            </div>
          </th>
        </tr>
      </thead>
      <tbody>
        <template v-for="block in groups()" :key="block.group">
          <tr class="bg-elevated">
            <th scope="colgroup" :colspan="visibleRoles.length + 1" class="px-3 py-2 text-small font-semibold md:px-6" data-testid="matrix-group">
              {{ groupLabel(block.group) }}
            </th>
          </tr>
          <tr v-for="row in block.rows" :key="row.key" class="border-t border-default" data-testid="matrix-row" :data-right="row.key">
            <th scope="row" class="px-3 py-3 font-normal md:px-6">
              <div class="flex flex-wrap items-center gap-2">
                <div class="flex min-w-0 flex-col gap-0.5 wrap-anywhere">
                  <span>{{ rightLabel(row) }}</span>
                  <span v-if="showKeys" class="text-caption text-muted">{{ row.key }}</span>
                </div>
                <UBadge v-if="row.extra" color="primary" variant="subtle">{{ t('matrix.extra') }}</UBadge>
              </div>
            </th>
            <td v-for="role in visibleRoles" :key="role.id" class="px-2 py-3 text-center">
              <UCheckbox
                :model-value="role.locked || has(matrix, role.id, row.key)"
                :disabled="role.locked"
                :aria-label="t('matrix.cell', { right: rightLabel(row), role: role.name })"
                :data-testid="`cell-${role.id}-${row.key}`"
                class="justify-center"
                @update:model-value="emit('toggle', role.id, row.key)"
              />
            </td>
          </tr>
        </template>
      </tbody>
    </table>
  </div>
</template>
