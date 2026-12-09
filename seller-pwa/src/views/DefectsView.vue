<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { useDefectText } from '@/composables/useDefectText'
import type { Defect } from '@/api/types'
import ActionMenu from '@/components/ActionMenu.vue'
import EmailAddress from '@/components/EmailAddress.vue'
import DefectDialogs from '@/components/DefectDialogs.vue'
import DefectStatus from '@/components/DefectStatus.vue'
import PageTitle from '@/components/PageTitle.vue'
import YearChips, { type YearFilter } from '@/components/YearChips.vue'
import { useLoad } from '@/composables/useLoad'
import { useTabQuery } from '@/composables/useTabQuery'
import { useDefectsRealtime } from '@/composables/useRealtime'
import type { MenuAction } from '@/lib/actions'
import { defectActions } from '@/lib/defectActions'
import { distanceLabel } from '@/lib/format'
import { isOpenStatus } from '@/lib/status'
import { useArchiveStore } from '@/stores/archive'
import { useDefectsStore } from '@/stores/defects'
import { useMeStore } from '@/stores/me'
import { usePlaceStore } from '@/stores/place'

const { t, locale } = useI18n()
const route = useRoute()
const router = useRouter()
const defectText = useDefectText()
const me = useMeStore()
const defects = useDefectsStore()
const archive = useArchiveStore()
const place = usePlaceStore()

type StatusFilter = 'open' | 'enroute' | 'resolved'
const filter = useTabQuery<StatusFilter>(['open', 'enroute', 'resolved'], 'open')
const period = ref<YearFilter>({ year: new Date().getFullYear(), cold: false })
const companyFilter = computed(() => typeof route.query.company === 'string' ? route.query.company : '')
const matchesCompany = (item: Defect) => !companyFilter.value || item.company.id === companyFilter.value
const visibleDefects = computed(() => defects.items.filter(matchesCompany))
const filteredCompanyName = computed(() => companyFilter.value ? visibleDefects.value[0]?.company.name : undefined)

function clearCompanyFilter() {
  void router.push({ query: { ...route.query, company: undefined } })
}

/** The numbers on the chips come from the open defects, also while the resolved ones are shown */
const openDefects = ref<Defect[]>([])
const counts = computed(() => {
  const relevant = openDefects.value.filter(matchesCompany)
  return { open: relevant.length, enroute: relevant.filter(inTreatment).length }
})

const dialogs = ref<InstanceType<typeof DefectDialogs> | null>(null)

/** Someone is working on it: given to a technician, on the way, or on site */
const inTreatment = (defect: Defect) => ['ASSIGNED', 'EN_ROUTE', 'ON_SITE'].includes(defect.status)

const { loading, error, run } = useLoad(async () => {
  if (filter.value === 'resolved') {
    await defects.load({ onlyOpen: false, year: period.value.year, beforeYear: period.value.before, includeCold: period.value.cold })
    defects.items = defects.items.filter(defect => !isOpenStatus(defect.status))
  } else {
    await defects.load({ onlyOpen: true })
    openDefects.value = defects.items
    if (filter.value === 'enroute') defects.items = defects.items.filter(inTreatment)
  }
}, () => t('defects.loadError'))

onMounted(async () => {
  void place.locate().then(() => run(true))
  await Promise.all([run(), archive.loadYears().catch(() => undefined)])
})
watch([filter, period], () => void run())
useDefectsRealtime(() => run(true))

/** The same actions as on the page of a defect and of a robot (one list, see lib/defectActions) */
function rowActions(defect: Defect): MenuAction[] {
  return defectActions(defect, {
    t,
    can: me.can,
    openDialog: (kind, target) => dialogs.value?.open(kind, target),
    removeCargo: target => void dialogs.value?.removeCargo(target),
  })
}

const chips = computed(() => [
  { key: 'open' as const, label: counts.value.open ? t('defects.filters.openCount', { n: counts.value.open }) : t('defects.filters.open') },
  { key: 'enroute' as const, label: counts.value.enroute ? t('defects.filters.enrouteCount', { n: counts.value.enroute }) : t('defects.filters.enroute') },
  { key: 'resolved' as const, label: t('defects.filters.resolved') },
])

</script>

<template>
  <!-- Design 07: the defects of all companies. Everything that can be done with one sits behind its ⋯ menu. -->
  <PageTitle :title="t('defects.title')" :subtitle="t('defects.intro')" />

  <div v-if="companyFilter" class="flex flex-wrap items-center gap-2" data-testid="defects-company-filter">
    <UBadge color="neutral" variant="subtle">{{ filteredCompanyName ?? t('defects.companyFilter') }}</UBadge>
    <UButton color="neutral" variant="outline" size="sm" icon="i-lucide-x" data-testid="clear-company-filter" @click="clearCompanyFilter">{{ t('defects.clearCompanyFilter') }}</UButton>
  </div>
  <div class="flex flex-wrap items-center justify-between gap-4">
    <div class="flex flex-wrap gap-2" role="group" :aria-label="t('defects.filters.label')" data-testid="status-chips">
      <UButton
        v-for="chip in chips"
        :key="chip.key"
        size="sm"
        :color="filter === chip.key ? 'primary' : 'neutral'"
        :variant="filter === chip.key ? 'subtle' : 'outline'"
        class="rounded-full"
        :aria-pressed="filter === chip.key"
        :data-testid="`status-${chip.key}`"
        @click="filter = chip.key"
      >
        {{ chip.label }}
      </UButton>
    </div>
    <YearChips v-if="filter === 'resolved'" v-model="period" :years="archive.years" />
  </div>

  <div class="grid grid-cols-1 gap-8">
    <section class="flex flex-col gap-4">
      <div v-if="loading" class="flex flex-col gap-3" role="status" :aria-label="t('defects.loading')" data-testid="defects-loading">
        <USkeleton v-for="n in 3" :key="n" class="h-16 w-full rounded-2xl" />
      </div>
      <UAlert v-else-if="error" color="error" variant="subtle" :title="error" data-testid="defects-error" />
      <p v-else-if="visibleDefects.length === 0" data-testid="defects-empty">
        {{ companyFilter ? t('defects.emptyCompany') : filter === 'resolved' ? t('defects.emptyResolved') : t('defects.empty') }}
      </p>
      <template v-else>
        <div class="table-card hidden md:block">
          <table data-testid="defects-table">
            <thead>
              <tr>
                <th scope="col">{{ t('defects.robot') }}</th>
                <th scope="col">{{ t('defects.company') }}</th>
                <th scope="col">{{ t('defects.defect') }}</th>
                <th scope="col">{{ t('defects.status') }}</th>
                <th scope="col">{{ t('common.actions') }}</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="defect in visibleDefects" :key="defect.id" data-testid="defect-row">
                <td class="font-medium">
                  <RouterLink :to="{ name: 'defect', params: { id: defect.id }, query: route.query }" data-testid="defect-details">{{ defect.robot.name }}</RouterLink>
                </td>
                <td>{{ defect.company.name }}</td>
                <td>
                  <div class="flex flex-col items-start gap-1">
                    <UBadge color="warning" variant="subtle">{{ defectText(defect) }}</UBadge>
                    <UBadge v-if="defect.condition?.hasCargo && isOpenStatus(defect.status)" color="warning" variant="subtle" data-testid="defect-cargo">
                      {{ t('defects.cargo') }}
                    </UBadge>
                  </div>
                </td>
                <td>
                  <DefectStatus :defect="defect" />
                  <EmailAddress v-if="defect.assignedTo && isOpenStatus(defect.status)" :email="defect.assignedTo" class="mt-1 max-w-48 text-caption text-muted" data-testid="defect-assigned" />
                </td>
                <td>
                  <ActionMenu :actions="rowActions(defect)" :label="t('common.actionsFor', { name: defect.robot.name })" testid="defect-menu" />
                </td>
              </tr>
            </tbody>
          </table>
        </div>

        <ul class="flex flex-col gap-4 md:hidden" data-testid="defects-cards">
          <li v-for="defect in visibleDefects" :key="defect.id" class="flex flex-col gap-2 rounded-2xl border border-default bg-default p-4" data-testid="defect-card">
            <div class="flex items-center justify-between gap-2">
              <RouterLink :to="{ name: 'defect', params: { id: defect.id }, query: route.query }" class="min-w-0 wrap-anywhere text-body" data-testid="defect-card-link">{{ defect.robot.name }}</RouterLink>
              <ActionMenu :actions="rowActions(defect)" :label="t('common.actionsFor', { name: defect.robot.name })" testid="defect-card-menu" />
            </div>
            <DefectStatus :defect="defect" />
            <EmailAddress v-if="defect.assignedTo && isOpenStatus(defect.status)" :email="defect.assignedTo" class="text-caption text-muted" data-testid="defect-card-assigned" />
            <span class="text-small text-muted">
              {{ defect.company.name }}
              <template v-if="defect.distanceMeters != null"> · {{ distanceLabel(defect.distanceMeters, locale) }}</template>
            </span>
            <div class="flex flex-wrap gap-2">
              <UBadge color="warning" variant="subtle" class="max-w-full wrap-anywhere">{{ defectText(defect) }}</UBadge>
              <UBadge v-if="defect.condition?.hasCargo && isOpenStatus(defect.status)" color="warning" variant="subtle">{{ t('defects.cargo') }}</UBadge>
            </div>
          </li>
        </ul>
        <p class="text-caption text-muted">{{ t('defects.footnote') }}</p>
      </template>
    </section>
  </div>

  <DefectDialogs ref="dialogs" @changed="run(true)" />
</template>
