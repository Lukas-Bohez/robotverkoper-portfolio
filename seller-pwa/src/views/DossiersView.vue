<script setup lang="ts">
import { computed, onMounted, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import type { Dossier, DossierStatus } from '@/api/types'
import ActionMenu from '@/components/ActionMenu.vue'
import TheftLocations from '@/components/TheftLocations.vue'
import PageTitle from '@/components/PageTitle.vue'
import SelectField from '@/components/SelectField.vue'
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
const route = useRoute()
const router = useRouter()

type Filter = 'ALL' | 'MAP' | DossierStatus
const STATUSES: DossierStatus[] = ['OPEN', 'RECOVERED', 'NOT_RECOVERED', 'CLOSED']
const filter = useTabQuery<Filter>(['ALL', ...STATUSES, 'MAP'], 'ALL')

const hasLoaded = ref(false)
const { loading, error, run } = useLoad(async () => {
  await dossiers.load()
  hasLoaded.value = true
}, () => t('dossier.loadError'))
onMounted(() => void run())
useDossiersRealtime(() => run(true))

function replaceFilter(name: 'q' | 'year', value: string) {
  void router.replace({ query: { ...route.query, [name]: value || undefined } })
}

const search = computed({
  get: () => typeof route.query.q === 'string' ? route.query.q : '',
  set: (value: string) => replaceFilter('q', value),
})
const searchField = useTemplateRef('searchField')

function clearSearch() {
  searchField.value?.inputRef?.focus()
  search.value = ''
}

const statusDossiers = computed(() => filter.value === 'ALL'
  ? dossiers.items
  : dossiers.items.filter(dossier => dossier.status === filter.value))
const incidentYear = (dossier: Dossier) => String(new Date(dossier.occurredAt).getFullYear())
const closedYears = computed(() => filter.value === 'CLOSED'
  ? [...new Set(statusDossiers.value.map(incidentYear))].sort((a, b) => Number(b) - Number(a))
  : [])
const showYears = computed(() => closedYears.value.length > 1)
const year = computed({
  get: () => typeof route.query.year === 'string' && showYears.value && closedYears.value.includes(route.query.year)
    ? route.query.year
    : '',
  set: (value: string) => replaceFilter('year', value),
})
const yearOptions = computed(() => [
  { value: '', label: t('dossier.filters.allYears') },
  ...closedYears.value.map(value => ({ value, label: value })),
])

const searchable = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const searchTerms = computed(() => searchable(search.value).trim().split(/\s+/).filter(Boolean))
const visibleDossiers = computed(() => statusDossiers.value.filter(dossier => {
  if (year.value && incidentYear(dossier) !== year.value) return false
  if (!searchTerms.value.length) return true
  const fields = searchable([dossier.reference, dossier.robotName, dossier.companyName].join(' '))
  return searchTerms.value.every(term => fields.includes(term))
}))

const detailLink = (dossier: Dossier) => ({ name: 'dossier', params: { id: dossier.id }, query: route.query })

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
    { key: 'open', label: t('dossier.open'), icon: 'i-lucide-eye', to: detailLink(dossier) },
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
    <UAlert v-if="error" color="error" variant="subtle" :title="error" data-testid="dossiers-error">
      <template #actions>
        <UButton size="sm" data-testid="dossiers-retry" @click="run(hasLoaded)">{{ t('dossier.detail.retry') }}</UButton>
      </template>
    </UAlert>
    <TheftLocations v-if="!loading && hasLoaded && filter === 'MAP'" :dossiers="dossiers.items" />
    <template v-else-if="!loading && hasLoaded">
      <div class="flex flex-col gap-3 sm:flex-row sm:items-end">
        <UFormField :label="t('dossier.filters.searchLabel')" name="dossier-search" class="w-full sm:max-w-sm">
          <UInput
            ref="searchField"
            v-model="search"
            type="search"
            icon="i-lucide-search"
            :placeholder="t('dossier.filters.search')"
            :ui="{ base: 'h-12 [&::-webkit-search-cancel-button]:hidden' }"
            class="w-full"
            data-testid="dossier-search"
          >
            <template v-if="search" #trailing>
              <UButton
                variant="ghost"
                color="neutral"
                size="sm"
                type="button"
                icon="i-lucide-x"
                :aria-label="t('dossier.filters.clearSearch')"
                data-testid="dossier-clear-search"
                @click="clearSearch"
              />
            </template>
          </UInput>
        </UFormField>
        <SelectField
          v-if="showYears"
          v-model="year"
          :label="t('dossier.filters.incidentYear')"
          :options="yearOptions"
          data-testid="dossier-year"
        />
      </div>
      <p v-if="visibleDossiers.length === 0" role="status" class="text-small text-muted" data-testid="dossiers-empty">
        {{ searchTerms.length ? t('dossier.filters.noMatches') : filter === 'ALL' ? t('dossier.empty') : t('dossier.emptyFiltered') }}
      </p>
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
              <tr v-for="dossier in visibleDossiers" :key="dossier.id" data-testid="dossier-row">
                <td class="font-medium whitespace-nowrap">
                  <RouterLink :to="detailLink(dossier)" data-testid="dossier-link">{{ dossier.reference }}</RouterLink>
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
          <li v-for="dossier in visibleDossiers" :key="dossier.id" class="flex flex-col gap-2 rounded-2xl border border-default bg-default p-4" data-testid="dossier-card">
            <div class="flex items-center justify-between gap-2">
              <RouterLink :to="detailLink(dossier)" class="min-w-0 wrap-anywhere text-body" data-testid="dossier-card-link">{{ dossier.reference }}</RouterLink>
              <ActionMenu :actions="rowActions(dossier)" :label="t('common.actionsFor', { name: dossier.reference })" testid="dossier-card-menu" />
            </div>
            <UBadge :color="dossierStatusColor(dossier.status)" variant="subtle" class="w-fit">{{ t(`dossier.status.${dossier.status}`) }}</UBadge>
            <span class="text-small">{{ t(`dossier.kind.${dossier.kind}`) }} · {{ dossier.robotName }}</span>
            <span class="text-caption text-muted">{{ dossier.companyName }} · {{ formatDateTime(dossier.occurredAt, locale) }}</span>
          </li>
        </ul>
        <p class="text-caption text-muted">{{ t('dossier.footnote') }}</p>
      </template>
    </template>
  </section>
</template>
