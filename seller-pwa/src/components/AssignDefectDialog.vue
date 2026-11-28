<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Defect, Technician } from '@/api/types'
import AppDialog from '@/components/AppDialog.vue'
import { permissionKey } from '@/lib/format'
import { isOpenStatus } from '@/lib/status'
import { useAction, useLoad } from '@/composables/useLoad'
import { useDefectsStore } from '@/stores/defects'

/** Compare the dispatch candidates before confirming who receives the defect. */
const props = defineProps<{ defect: Defect; call?: boolean }>()
const emit = defineEmits<{ close: []; assigned: [defect: Defect] }>()

const { t } = useI18n()
const defects = useDefectsStore()
const technicians = ref<Technician[]>([])
/** Calling can leave the choice open: then every technician hears it */
const ANY = 'any'
const expectedAssignee = ref(props.defect.assignedTo ?? null)
const chosen = ref(expectedAssignee.value ?? (props.call ? ANY : ''))
const closed = ref(false)
const action = useAction()

const { loading, error, run } = useLoad(async () => {
  technicians.value = await defects.technicians()
  if (!chosen.value) chosen.value = technicians.value[0]?.email ?? ''
}, () => t('defect.assign.loadError'))
onMounted(() => void run())

const unchanged = computed(() => !props.call && chosen.value === expectedAssignee.value)
const assignmentChanged = computed(() => action.code.value === 'assignment_changed')
const validChoice = computed(() => (props.call && chosen.value === ANY) || technicians.value.some(item => item.email === chosen.value))
const canSubmit = computed(() => !closed.value && !assignmentChanged.value && !unchanged.value && validChoice.value && !action.busy.value)

async function refreshAssignment() {
  if (action.busy.value) return
  const current = await action.run(() => defects.find(props.defect.id), t('defect.assign.loadError'))
  if (current === undefined) {
    action.code.value = 'assignment_changed'
    return
  }
  closed.value = !current || !isOpenStatus(current.status)
  if (closed.value || !current) return
  expectedAssignee.value = current.assignedTo ?? null
  chosen.value = expectedAssignee.value ?? (props.call ? ANY : '')
  await run()
}

async function submit() {
  if (!canSubmit.value) return

  if (chosen.value !== ANY && chosen.value !== expectedAssignee.value) {
    const assigned = await action.run(() => defects.assign(props.defect.id, chosen.value, expectedAssignee.value), t('defect.assign.error'))
    if (!assigned) return
    if (!props.call) {
      emit('assigned', assigned)
      return
    }
    expectedAssignee.value = assigned.assignedTo ?? chosen.value
  }

  const called = await action.run(() => defects.callTechnician(props.defect.id), t('call.error'))
  if (called) emit('assigned', called)
}
</script>

<template>
  <AppDialog
    :title="call ? t('call.chooseTitle') : t('defect.assign.title')"
    :description="call ? t('call.chooseHint', { robot: defect.robot.name }) : t('defect.assign.hint', { robot: defect.robot.name })"
    :testid="call ? 'call-dialog' : 'assign-dialog'"
    wide
    @close="emit('close')"
  >
    <div v-if="loading" class="flex flex-col gap-3" role="status" :aria-label="t('defect.assign.loading')">
      <USkeleton class="h-12 w-full" />
    </div>
    <div v-else-if="error" class="flex flex-col items-start gap-2">
      <UAlert color="error" variant="subtle" :title="error" data-testid="assign-load-error" />
      <UButton color="neutral" variant="outline" @click="run()">{{ t('dispatch.reloadCandidates') }}</UButton>
    </div>
    <form v-else class="flex flex-col gap-4" @submit.prevent="submit">
      <p v-if="closed" class="text-small text-muted" role="status">{{ t('dispatch.closed') }}</p>
      <p v-else-if="technicians.length === 0 && !call" class="text-small text-muted" data-testid="assign-none">{{ t('defect.assign.none') }}</p>
      <fieldset v-else class="flex min-w-0 flex-col gap-2" :disabled="action.busy.value">
        <legend class="mb-2 text-small font-medium">{{ t('defect.assign.label') }}</legend>
        <label v-if="call" class="flex cursor-pointer items-center gap-2 rounded-xl border border-default p-3 has-checked:border-primary has-checked:bg-primary/10">
          <input v-model="chosen" type="radio" name="technician" :value="ANY" class="size-4 accent-primary" data-testid="assign-any">
          <span class="text-small">{{ t('call.any') }}</span>
        </label>
        <label
          v-for="item in technicians"
          :key="item.email"
          class="flex cursor-pointer items-start gap-2 rounded-xl border border-default p-3 has-checked:border-primary has-checked:bg-primary/10"
          data-testid="assign-candidate"
        >
          <input v-model="chosen" type="radio" name="technician" :value="item.email" class="mt-1 size-4 shrink-0 accent-primary">
          <span class="flex min-w-0 flex-1 flex-col gap-2">
            <span class="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span class="wrap-anywhere text-small font-medium">{{ item.email }}</span>
              <UBadge v-if="expectedAssignee === item.email" color="primary" variant="subtle">{{ t('dispatch.currentAssignee') }}</UBadge>
            </span>
            <span class="text-caption text-muted">{{ t('dispatch.workload', { n: item.openDefects }, item.openDefects) }}</span>
            <span v-if="item.capabilities.length" class="flex flex-wrap gap-1">
              <UBadge v-for="capability in item.capabilities" :key="capability" color="neutral" variant="subtle">
                {{ t(`rights.${permissionKey(capability)}`) }}
              </UBadge>
            </span>
          </span>
        </label>
        <p v-if="technicians.length" class="text-caption text-muted">{{ t('dispatch.distanceUnavailable') }}</p>
      </fieldset>
      <UAlert v-if="action.error.value" color="error" variant="subtle" :title="action.error.value" data-testid="assign-error" />
      <UButton v-if="assignmentChanged" color="neutral" variant="outline" class="self-start" :loading="action.busy.value" data-testid="assign-refresh" @click="refreshAssignment">
        {{ t('dispatch.refreshAssignment') }}
      </UButton>
      <div class="flex flex-col gap-2 md:flex-row md:gap-4">
        <UButton type="submit" class="justify-center" :loading="action.busy.value" :disabled="!canSubmit" data-testid="assign-submit">
          {{ call ? t('call.submit') : t('defect.assign.submit') }}
        </UButton>
        <UButton color="neutral" variant="outline" class="justify-center" data-testid="assign-cancel" @click="emit('close')">
          {{ t('common.cancel') }}
        </UButton>
      </div>
    </form>
  </AppDialog>
</template>
