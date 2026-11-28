<script setup lang="ts">
import { computed, onMounted, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Dossier, DossierStatus } from '@/api/types'
import ActionMenu from '@/components/ActionMenu.vue'
import TheftLocations from '@/components/TheftLocations.vue'
import PageTitle from '@/components/PageTitle.vue'
import { useDossierFiles } from '@/composables/useDossierFiles'
import { useTabQuery } from '@/composables/useTabQuery'
import { useAction, useLoad } from '@/composables/useLoad'
import { useDossiersRealtime } from '@/composables/useRealtime'
import type { MenuAction } from '@/lib/actions'
import { dossierStatusColor, formatDateTime } from '@/lib/dossier-document'
import { useDossiersStore } from '@/stores/dossiers'
import { useMeStore } from '@/stores/me'

/** The dossiers of thefts and losses of all companies, newest first, with the files for the insurance and the police one click away */
const { t, locale } = useI18n()
const dossiers = useDossiersStore()
const files = useDossierFiles()
const me = useMeStore()
const closing = useAction()

type Filter = 'ALL' | 'MAP' | DossierStatus
const STATUSES: DossierStatus[] = ['OPEN', 'RECOVERED', 'NOT_RECOVERED', 'CLOSED']
const filter = useTabQuery<Filter>(['ALL', ...STATUSES, 'MAP'], 'ALL')

const { loading, error, run } = useLoad(
  () => dossiers.load(filter.value === 'ALL' || filter.value === 'MAP' ? {} : { status: filter.value }),
  () => t('dossier.loadError'),
)
onMounted(() => void run())
watch(filter, () => void run())
useDossiersRealtime(() => run(true))

const chips = computed(() => [
  { key: 'ALL' as Filter, label: t('dossier.filters.all') },
  ...STATUSES.map(status => ({ key: status as Filter, label: t(`dossier.status.${status}`) })),
  { key: 'MAP' as Filter, label: t('dossier.theftMap.tab') },
])

/** Closes or reopens a dossier from the list: the same as choosing the status on its page */
async function setStatus(dossier: Dossier, status: DossierStatus, failure: string) {
  if (closing.busy.value) return
  const changed = await closing.run(() => dossiers.update(dossier.id, { status, expectedVersion: dossier.version }), failure)
  if (changed || closing.code.value === 'dossier_changed') await run(true)
}

function rowActions(dossier: Dossier): MenuAction[] {
  return [
    { key: 'open', label: t('dossier.open'), icon: 'i-lucide-eye', to: { name: 'dossier', params: { id: dossier.id } } },
    { key: 'close', label: t('dossier.close'), icon: 'i-lucide-circle-check', when: dossier.status !== 'CLOSED' && me.can('defects:report'), onSelect: () => void setStatus(dossier, 'CLOSED', t('dossier.closeError')) },
    { key: 'reopen', label: t('dossier.reopen'), icon: 'i-lucide-rotate-ccw', when: dossier.status === 'CLOSED' && me.can('defects:report'), onSelect: () => void setStatus(dossier, 'OPEN', t('dossier.reopenError')) },
    { key: 'pdf', label: t('dossier.detail.downloadPdf'), icon: 'i-lucide-file-text', onSelect: () => void files.download(dossier, 'pdf') },
    { key: 'png', label: t('dossier.detail.downloadPng'), icon: 'i-lucide-image', onSelect: () => void files.download(dossier, 'png') },
  ]
}
</script>

<template>
  <PageTitle :title="t('dossier.title')" :subtitle="t('dossier.intro')" />

  <div class="flex flex-wrap gap-2" role="group" :aria-label="t('dossier.filters.label')" data-testid="dossier-chips">
    <UButton
      v-for="chip in chips"
      :key="chip.key"
      size="sm"
      :color="filter === chip.key ? 'primary' : 'neutral'"
      :variant="filter === chip.key ? 'subtle' : 'outline'"
      class="rounded-full"
      :aria-pressed="filter === chip.key"
      :data-testid="`dossier-filter-${chip.key.toLowerCase()}`"
      @click="filter = chip.key"
    >
      {{ chip.label }}
    </UButton>
  </div>

  <UAlert v-if="closing.error.value" color="error" variant="subtle" :title="closing.error.value" data-testid="dossiers-close-error" />
  <UAlert v-if="files.error.value" color="error" variant="subtle" :title="files.error.value" data-testid="dossiers-download-error" />

  <section class="flex flex-col gap-4">
    <div v-if="loading" class="flex flex-col gap-3" role="status" :aria-label="t('dossier.loading')" data-testid="dossiers-loading">
      <USkeleton v-for="n in 3" :key="n" class="h-16 w-full rounded-2xl" />
    </div>
    <UAlert v-else-if="error" color="error" variant="subtle" :title="error" data-testid="dossiers-error" />
    <TheftLocations v-else-if="filter === 'MAP'" :dossiers="dossiers.items" />
    <p v-else-if="dossiers.items.length === 0" data-testid="dossiers-empty">{{ filter === 'ALL' ? t('dossier.empty') : t('dossier.emptyFiltered') }}</p>
    <template v-else>
      <div class="table-card hidden md:block">
        <table data-testid="dossiers-table">
          <thead>
            <tr>
              <th scope="col">{{ t('dossier.columns.reference') }}</th>
              <th scope="col">{{ t('dossier.columns.robot') }}</th>
              <th scope="col">{{ t('dossier.columns.kind') }}</th>
              <th scope="col">{{ t('dossier.columns.when') }}</th>
              <th scope="col">{{ t('dossier.columns.status') }}</th>
              <th scope="col">{{ t('common.actions') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="dossier in dossiers.items" :key="dossier.id" data-testid="dossier-row">
              <td class="font-medium whitespace-nowrap">
                <RouterLink :to="{ name: 'dossier', params: { id: dossier.id } }" data-testid="dossier-link">{{ dossier.reference }}</RouterLink>
              </td>
              <td>
                {{ dossier.robotName }}
                <span class="block text-caption text-muted">{{ dossier.companyName }}</span>
              </td>
              <td>{{ t(`dossier.kind.${dossier.kind}`) }}</td>
              <td>{{ formatDateTime(dossier.occurredAt, locale) }}</td>
              <td><UBadge :color="dossierStatusColor(dossier.status)" variant="subtle">{{ t(`dossier.status.${dossier.status}`) }}</UBadge></td>
              <td><ActionMenu :actions="rowActions(dossier)" :label="t('common.actionsFor', { name: dossier.reference })" testid="dossier-menu" /></td>
            </tr>
          </tbody>
        </table>
      </div>

      <ul class="flex flex-col gap-4 md:hidden" data-testid="dossiers-cards">
        <li v-for="dossier in dossiers.items" :key="dossier.id" class="flex flex-col gap-2 rounded-2xl border border-default bg-default p-4" data-testid="dossier-card">
          <div class="flex items-center justify-between gap-2">
            <RouterLink :to="{ name: 'dossier', params: { id: dossier.id } }" class="text-body" data-testid="dossier-card-link">{{ dossier.reference }}</RouterLink>
            <ActionMenu :actions="rowActions(dossier)" :label="t('common.actionsFor', { name: dossier.reference })" testid="dossier-card-menu" />
          </div>
          <UBadge :color="dossierStatusColor(dossier.status)" variant="subtle" class="w-fit">{{ t(`dossier.status.${dossier.status}`) }}</UBadge>
          <span class="text-small">{{ t(`dossier.kind.${dossier.kind}`) }} · {{ dossier.robotName }}</span>
          <span class="text-caption text-muted">{{ dossier.companyName }} · {{ formatDateTime(dossier.occurredAt, locale) }}</span>
        </li>
      </ul>
      <p class="text-caption text-muted">{{ t('dossier.footnote') }}</p>
    </template>
  </section>
</template>
