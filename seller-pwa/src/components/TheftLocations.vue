<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import type { Dossier } from '@/api/types'
import RobotMap from '@/components/RobotMap.vue'
import { formatDateTime } from '@/lib/dossier-document'

const props = defineProps<{ dossiers: Dossier[] }>()
const { t, locale } = useI18n()
const route = useRoute()
const router = useRouter()

function selectIncident(id: string) {
  void router.replace({ query: { ...route.query, incident: id } })
}
const points = computed(() => props.dossiers.flatMap(dossier => {
  const [longitude, latitude] = dossier.location?.geometry?.coordinates ?? []
  if (dossier.kind !== 'THEFT' || dossier.locationConfirmed !== true || longitude === undefined || latitude === undefined ||
      !Number.isFinite(longitude) || !Number.isFinite(latitude) || Math.abs(longitude) > 180 || Math.abs(latitude) > 90) return []
  return [{ dossier, point: { longitude, latitude } }]
}))
const incidentPoints = computed(() => points.value.map(item => item.point))
const selected = computed(() => points.value.find(item => item.dossier.id === route.query.incident) ?? points.value[0])
const nearbyReports = computed(() => {
  const point = selected.value?.point
  if (!point) return 0
  return points.value.filter(item => {
    const north = (item.point.latitude - point.latitude) * 111_000
    const east = (item.point.longitude - point.longitude) * 111_000 * Math.cos(point.latitude * Math.PI / 180)
    return Math.hypot(north, east) <= 300
  }).length
})
</script>

<template>
  <section class="flex flex-col gap-4 rounded-2xl border border-default bg-default p-4 md:p-6" data-testid="theft-locations">
    <h2 class="text-card font-semibold">{{ t('dossier.theftMap.title') }}</h2>
    <p class="text-small text-muted">{{ t('dossier.theftMap.intro') }}</p>
    <p v-if="!selected">{{ t('dossier.theftMap.empty') }}</p>
    <div v-else class="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,320px)]">
      <div class="flex min-w-0 flex-col gap-2">
        <RobotMap :point="selected.point" :label="t('dossier.theftMap.title')" :incidents="incidentPoints" />
        <p class="text-small">{{ t('dossier.theftMap.nearby', { n: nearbyReports }) }}</p>
      </div>
      <ul class="max-h-72 overflow-y-auto divide-y divide-default">
        <li v-for="item in points" :key="item.dossier.id" class="flex flex-wrap items-center justify-between gap-2 py-2">
          <button type="button" class="min-w-0 text-left focus-visible:outline-primary" :aria-pressed="selected.dossier.id === item.dossier.id" data-testid="theft-map-location" @click="selectIncident(item.dossier.id)">
            <span class="block font-medium" :class="{ 'text-(--figma-primary-text)': selected.dossier.id === item.dossier.id }">{{ item.dossier.reference }}</span>
            <span class="block break-words text-caption text-muted">{{ item.dossier.place || item.dossier.location?.address || item.dossier.companyName }}</span>
            <span class="block text-caption text-muted">{{ formatDateTime(item.dossier.occurredAt, locale) }}</span>
          </button>
          <UButton size="xs" variant="outline" :to="{ name: 'dossier', params: { id: item.dossier.id }, query: { ...route.query, incident: item.dossier.id } }">{{ t('dossier.open') }}</UButton>
        </li>
      </ul>
    </div>
  </section>
</template>
