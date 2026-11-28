<script setup lang="ts">
import { ref } from 'vue'
import { useToast } from '@nuxt/ui/composables'
import { useI18n } from 'vue-i18n'
import type { Defect } from '@/api/types'
import AssignDefectDialog from '@/components/AssignDefectDialog.vue'
import CloseDefectDialog from '@/components/CloseDefectDialog.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import { useAction } from '@/composables/useLoad'
import type { DefectDialogKind } from '@/lib/defectActions'
import { useDefectsStore } from '@/stores/defects'

/**
 * The popups behind the actions of a defect (choose a technician, call one, close, reopen) and the quick action "food
 * taken out". One place for all of them, so the list of defects, the page of a defect and the page of a robot do exactly
 * the same thing when the same action is chosen. The screen calls `open(kind, defect)` or `removeCargo(defect)` and
 * hears about the result through `changed`.
 */
const emit = defineEmits<{ changed: [defect: Defect] }>()

const { t } = useI18n()
const defects = useDefectsStore()
const toast = useToast()
const action = useAction()

const kind = ref<DefectDialogKind | null>(null)
const target = ref<Defect | null>(null)
const reopenNote = ref('')

function open(next: DefectDialogKind, defect: Defect) {
  action.error.value = ''
  reopenNote.value = ''
  kind.value = next
  target.value = defect
}

function done(defect: Defect) {
  kind.value = null
  target.value = null
  emit('changed', defect)
}

async function reopen() {
  const defect = target.value
  if (!defect) return
  const reopened = await action.run(() => defects.reopen(defect.id, reopenNote.value), t('defect.reopenError'))
  if (reopened) done(reopened)
}

/** A quick action: no popup, a toast says how it went */
async function removeCargo(defect: Defect) {
  const updated = await action.run(() => defects.removeCargo(defect.id), t('defect.cargoOutError'))
  if (updated) {
    toast.add({ title: t('defect.cargoOutDone'), color: 'success' })
    emit('changed', updated)
  } else {
    toast.add({ title: action.error.value || t('defect.cargoOutError'), color: 'error' })
  }
}

defineExpose({ open, removeCargo })
</script>

<template>
  <template v-if="target">
    <AssignDefectDialog v-if="kind === 'assign' || kind === 'call'" :defect="target" :call="kind === 'call'" @close="kind = null" @assigned="done" />
    <CloseDefectDialog v-else-if="kind === 'close'" :defect="target" @close="kind = null" @closed="done" />
    <ConfirmDialog
      v-else-if="kind === 'reopen'"
      :title="t('defect.reopenTitle')"
      :message="t('defect.reopenMessage', { robot: target.robot.name })"
      :confirm-label="t('defect.reopen')"
      :busy="action.busy.value"
      :error="action.error.value"
      @confirm="reopen"
      @cancel="kind = null"
    >
      <UFormField :label="t('dispatch.reopenNote')">
        <UTextarea v-model="reopenNote" :maxlength="300" class="w-full" />
      </UFormField>
    </ConfirmDialog>
  </template>
</template>
