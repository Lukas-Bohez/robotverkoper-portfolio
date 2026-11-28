<script setup lang="ts">
import { computed, reactive } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Defect } from '@/api/types'
import AppDialog from '@/components/AppDialog.vue'
import SelectField from '@/components/SelectField.vue'
import { useAction } from '@/composables/useLoad'
import { hasCargo } from '@/lib/defects'
import { useDefectsStore } from '@/stores/defects'

/**
 * Popup P4: closes a defect. How was it solved (a list, not a text field) and what did the technician do. When there
 * is food in the robot the technician says what happens with it: it is taken out (tick it here, wherever the defect is
 * closed), or it stays aboard and the robot goes back to the shop (not fit to eat any more) or on to the customer.
 */
const props = defineProps<{ defect: Defect }>()
const emit = defineEmits<{ close: []; closed: [defect: Defect] }>()

const { t } = useI18n()
const defects = useDefectsStore()
const { busy, error, run } = useAction()

type Resolution = 'REPAIRED' | 'FALSE_ALARM'
type Next = 'RETURN_TO_SHOP' | 'CONTINUE_DELIVERY'
const form = reactive({ resolution: 'REPAIRED' as Resolution, note: '', cargoRemoved: false, next: '' as Next | '' })

const options = computed(() => [
  { value: 'REPAIRED', label: t('closeDefect.repaired') },
  { value: 'FALSE_ALARM', label: t('closeDefect.falseAlarm') },
])

/** The other open defects of this robot: this one is closed on its own, and the robot stays defective until the last one is closed */
const others = computed(() => Math.max(0, (props.defect.robot.openDefectIds?.length ?? 1) - 1))

/** There is food in the robot (as far as is known) and the technician did not take it out yet */
const cargoAboard = computed(() => hasCargo(props.defect) && !props.defect.checklistDone.includes('cargo_removed') && !form.cargoRemoved)

/** What happens with the food is decided with the last defect: only then does the robot go on its way */
const needsChoice = computed(() => cargoAboard.value && others.value === 0)

const nextOptions = computed(() => [
  { value: 'RETURN_TO_SHOP', label: t('closeDefect.nextReturn') },
  { value: 'CONTINUE_DELIVERY', label: t('closeDefect.nextContinue') },
])

/** A repair with food still aboard needs the choice. A false alarm needs none: the robot was fine and goes on. */
const blocked = computed(() => form.resolution === 'REPAIRED' && needsChoice.value && !form.next)

async function onSubmit() {
  if (blocked.value) return
  const closed = await run(
    () =>
      defects.close(props.defect.id, {
        resolution: form.resolution,
        ...(form.note.trim() ? { note: form.note.trim() } : {}),
        ...(form.cargoRemoved ? { cargoRemoved: true } : {}),
        ...(needsChoice.value && form.next ? { next: form.next } : {}),
      }),
    t('closeDefect.error'),
  )
  if (closed) emit('closed', closed)
}
</script>

<template>
  <AppDialog :title="t('closeDefect.title')" testid="close-defect-dialog" @close="emit('close')">
    <form class="flex flex-col gap-4" @submit.prevent="onSubmit">
      <SelectField v-model="form.resolution" :label="t('closeDefect.how')" :options="options" data-testid="close-resolution" />
      <UFormField :label="t('closeDefect.note')" name="note">
        <UInput v-model="form.note" maxlength="300" class="w-full" size="xl" data-testid="close-note" />
      </UFormField>
      <section v-if="hasCargo(defect) && !defect.checklistDone.includes('cargo_removed')" class="flex flex-col gap-3 rounded-lg border border-default p-4" data-testid="close-cargo-section">
        <UCheckbox v-model="form.cargoRemoved" :label="t('closeDefect.cargoRemoved')" data-testid="close-cargo-removed" />
        <SelectField
          v-if="needsChoice"
          v-model="form.next"
          :label="t('closeDefect.nextTitle')"
          :options="nextOptions"
          :placeholder="t('closeDefect.nextPlaceholder')"
          data-testid="close-next"
        />
      </section>
      <UAlert v-if="blocked" color="warning" variant="subtle" :title="t('closeDefect.cargoFirst')" data-testid="close-cargo" />
      <UAlert v-else-if="others > 0" color="warning" variant="subtle" :title="t('closeDefect.othersOpen', { n: others })" data-testid="close-others" />
      <UAlert v-else color="success" variant="subtle" :title="t('closeDefect.after', { company: defect.company.name })" data-testid="close-after" />
      <UAlert v-if="error" color="error" variant="subtle" :title="error" data-testid="close-error" />
      <div class="flex flex-col gap-2 md:flex-row md:gap-4">
        <UButton type="submit" class="justify-center" :loading="busy" :disabled="blocked" data-testid="close-submit">
          {{ t('closeDefect.submit') }}
        </UButton>
        <UButton color="neutral" variant="outline" class="justify-center" data-testid="close-cancel" @click="emit('close')">
          {{ t('common.cancel') }}
        </UButton>
      </div>
    </form>
  </AppDialog>
</template>
