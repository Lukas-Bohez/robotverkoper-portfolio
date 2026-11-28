<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import type { DossierKind, Robot } from '@/api/types'
import DossierItemsEditor from '@/components/DossierItemsEditor.vue'
import RobotCondition from '@/components/RobotCondition.vue'
import PageTitle from '@/components/PageTitle.vue'
import SelectField from '@/components/SelectField.vue'
import { useAction, useLoad } from '@/composables/useLoad'
import { isoFromLocalInput, itemsOf, localInputValue, type ItemRow } from '@/lib/dossier-form'
import { shortDate, timeOfDay } from '@/lib/format'
import { useDossiersStore } from '@/stores/dossiers'
import { useRobotsStore } from '@/stores/robots'

/**
 * Reports the theft of a robot or the loss of goods (issue #2 of the customer): the form makes the dossier. For a
 * theft the API opens a defect as well, so that the robot can be replaced at once.
 */
const { t, locale } = useI18n()
const route = useRoute()
const router = useRouter()
const robots = useRobotsStore()
const dossiers = useDossiersStore()

const id = computed(() => String(route.params.id ?? ''))
const robot = ref<Robot | null>(null)
const { loading, error: loadError, run } = useLoad(async () => {
  robot.value = await robots.find(id.value)
}, () => t('dossier.new.loadError'))
onMounted(() => void run())

const form = reactive({
  kind: 'THEFT' as DossierKind,
  occurredAt: localInputValue(new Date()),
  place: '',
  locationConfirmation: '',
  description: '',
  policeReference: '',
})
const rows = ref<ItemRow[]>([])
const { busy, error, code, run: submit } = useAction()

const KINDS: DossierKind[] = ['THEFT', 'LOSS']
const kinds = computed(() => KINDS.map(value => ({ value, label: t(`dossier.kind.${value}`) })))
const knownLocation = computed(() => robot.value?.condition?.location ?? robot.value?.location)
const telemetryAt = computed(() => robot.value?.condition?.lastSeenAt ?? robot.value?.lastSeenAt)
const confirmationOptions = computed(() => [
  { value: 'yes', label: t('incident.matches') },
  { value: 'no', label: t('incident.doesNotMatch') },
])
const canSubmit = computed(() => form.description.trim().length >= 3 && form.occurredAt !== '' && (!knownLocation.value || form.locationConfirmation !== '') && !busy.value)

async function onSubmit() {
  const current = robot.value
  if (!current || !canSubmit.value) return
  const items = itemsOf(rows.value)
  const [longitude, latitude] = knownLocation.value?.geometry.coordinates ?? []
  const confirmed = form.locationConfirmation === 'yes'
  const confirmedPoint = confirmed && longitude != null && latitude != null
    ? { type: 'Point', coordinates: [longitude, latitude] }
    : undefined
  // What is empty is left out: the API refuses a place or a number of one letter, and fills in what was aboard when there are no items
  const dossier = await submit(
    () =>
      dossiers.create(current.id, {
        kind: form.kind,
        occurredAt: isoFromLocalInput(form.occurredAt),
        locationConfirmed: knownLocation.value ? confirmed : undefined,
        confirmedPoint,
        place: form.place.trim() || undefined,
        description: form.description.trim(),
        policeReference: form.policeReference.trim() || undefined,
        items: items.length > 0 ? items : undefined,
        summary: form.kind === 'THEFT' ? t('dossier.new.defectSummary') : undefined,
      }),
    t('dossier.new.error'),
  )
  if (dossier) await router.push({ name: 'dossier', params: { id: dossier.id } })
  if (code.value === 'incident_location_changed') {
    form.locationConfirmation = ''
    await run(true)
  }
}
</script>

<template>
  <div v-if="loading" class="flex flex-col gap-3" role="status" :aria-label="t('dossier.loading')" data-testid="new-dossier-loading">
    <USkeleton class="h-10 w-72" />
    <USkeleton class="h-64 w-full rounded-2xl" />
  </div>
  <UAlert v-else-if="loadError" color="error" variant="subtle" :title="loadError" data-testid="new-dossier-error" />
  <p v-else-if="!robot" data-testid="new-dossier-robot-missing">{{ t('robot.notFound') }}</p>
  <template v-else>
    <RouterLink :to="{ name: 'robot', params: { id: robot.id } }" class="text-small text-(--figma-primary-text)" data-testid="back">
      ← {{ robot.name }}
    </RouterLink>
    <PageTitle :title="t('dossier.new.title')" :subtitle="t('dossier.new.subtitle', { name: robot.name, serial: robot.serial })" />

    <div class="flex w-full max-w-[720px] flex-col gap-6 md:rounded-2xl md:border md:border-default md:bg-default md:p-8">
      <form class="flex flex-col gap-6" @submit.prevent="onSubmit">
        <SelectField v-model="form.kind" :label="t('dossier.new.kind')" :options="kinds" data-testid="dossier-kind" />
        <UAlert v-if="form.kind === 'THEFT'" color="warning" variant="subtle" :title="t('dossier.new.theftNote')" data-testid="dossier-theft-note" />

        <section class="flex flex-col gap-3 rounded-2xl border border-default p-4" data-testid="dossier-evidence">
          <h2 class="text-card font-semibold">{{ t('incident.evidence') }}</h2>
          <p>{{ knownLocation ? [knownLocation.address, ...knownLocation.geometry.coordinates.slice().reverse().map(value => value.toFixed(5))].join(' · ') : t('incident.locationMissing') }}</p>
          <p class="text-small text-muted">
            {{ t('dossier.doc.lastSeen') }} · {{ telemetryAt ? shortDate(telemetryAt, locale) + ' ' + timeOfDay(telemetryAt, locale) : t('dossier.doc.unknown') }}
          </p>
          <RobotCondition v-if="robot.condition" :condition="robot.condition" :battery="robot.battery" />
          <p v-else class="text-small text-muted">{{ t('condition.noneKnown') }}</p>
          <SelectField v-if="knownLocation" v-model="form.locationConfirmation" :label="t('incident.confirmLocation')" :options="confirmationOptions" :placeholder="t('incident.confirmLocation')" data-testid="dossier-location-confirmation" />
        </section>

        <UFormField :label="t('dossier.new.occurredAt')" :help="t('dossier.new.occurredHint')" name="occurredAt">
          <UInput v-model="form.occurredAt" type="datetime-local" required class="w-full" data-testid="dossier-occurred" />
        </UFormField>
        <UFormField :label="t('dossier.new.place')" :help="t('dossier.new.placeHint')" name="place">
          <UInput v-model="form.place" maxlength="200" class="w-full" data-testid="dossier-place" />
        </UFormField>
        <UFormField :label="t('dossier.new.description')" :help="t('dossier.new.descriptionHint')" name="description">
          <UTextarea v-model="form.description" required :rows="4" maxlength="2000" class="w-full" data-testid="dossier-description" />
        </UFormField>

        <DossierItemsEditor v-model="rows" :label="form.kind === 'THEFT' ? t('dossier.new.itemsTheft') : t('dossier.new.itemsLoss')" :hint="t('dossier.new.itemsHint')" />

        <UFormField :label="t('dossier.new.policeReference')" :help="t('dossier.new.policeHint')" name="policeReference">
          <UInput v-model="form.policeReference" maxlength="60" class="w-full" data-testid="dossier-police" />
        </UFormField>

        <UAlert v-if="error" color="error" variant="subtle" :title="error" data-testid="dossier-form-error" />
        <div class="flex flex-col gap-4 md:flex-row">
          <UButton type="submit" class="justify-center" :loading="busy" :disabled="!canSubmit" data-testid="dossier-submit">
            {{ t('dossier.new.submit') }}
          </UButton>
          <UButton :to="{ name: 'robot', params: { id: robot.id } }" class="justify-center" color="neutral" variant="outline" data-testid="dossier-cancel">
            {{ t('common.cancel') }}
          </UButton>
        </div>
      </form>
    </div>
  </template>
</template>
