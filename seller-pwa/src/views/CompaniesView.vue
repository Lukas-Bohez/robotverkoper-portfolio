<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Company } from '@/api/types'
import ActionMenu from '@/components/ActionMenu.vue'
import BrandColourDialog from '@/components/BrandColourDialog.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import PageTitle from '@/components/PageTitle.vue'
import StatTile from '@/components/StatTile.vue'
import { useAction, useLoad } from '@/composables/useLoad'
import { useDefectsRealtime } from '@/composables/useRealtime'
import type { MenuAction } from '@/lib/actions'
import { shortDate } from '@/lib/format'
import { useCompaniesStore } from '@/stores/companies'
import { useMeStore } from '@/stores/me'

const { t, locale } = useI18n()
const me = useMeStore()
const companies = useCompaniesStore()

const showArchived = ref(false)
const search = ref('')
const archiving = ref<Company | null>(null)
const restoring = ref<string | null>(null)
const action = useAction()

const { loading, error, run } = useLoad(() => companies.load(showArchived.value), () => t('companies.loadError'))
onMounted(() => void run())
watch(showArchived, () => void run(true))
// The numbers of open defects follow the API
useDefectsRealtime(() => run(true))

const activeCompanies = computed(() => companies.items.filter(company => !company.deletedAt))
const activeRobots = computed(() => activeCompanies.value.reduce((sum, company) => sum + company.robotCount, 0))
const openDefects = computed(() => activeCompanies.value.reduce((sum, company) => sum + company.openDefects, 0))
const visibleCompanies = computed(() => {
  const query = search.value.trim().toLowerCase()
  return companies.items.filter(company =>
    (showArchived.value || !company.deletedAt) &&
    [company.name, company.subdomain].some(value => value.toLowerCase().includes(query)),
  )
})
const defectList = (company: Company) => ({ name: 'defects', query: { company: company.id } })

async function archive() {
  const company = archiving.value
  if (!company) return
  const done = await action.run(() => companies.remove(company.id), t('companies.archiveError'))
  if (done) archiving.value = null
}

async function restore(company: Company) {
  restoring.value = company.id
  await action.run(() => companies.restore(company.id), t('companies.restoreError'))
  restoring.value = null
  await run(true)
}

/** What can be done with one company: behind the ⋯ of its row or card, not as a row of buttons */
function companyActions(company: Company): MenuAction[] {
  const live = !company.deletedAt
  return [
    { key: 'brand', label: t('brand.button'), icon: 'i-lucide-palette', when: live && me.can('companies:brand'), onSelect: () => openBrand(company) },
    { key: 'roles', label: t('companies.openRoles'), icon: 'i-lucide-shield-check', when: live && me.can('company-roles:manage'), to: { name: 'company-roles', params: { id: company.id } } },
    { key: 'restore', label: t('common.restore'), icon: 'i-lucide-undo-2', when: !live && me.can('archive:restore'), disabled: restoring.value === company.id, onSelect: () => void restore(company) },
    { key: 'archive', label: t('companies.archive'), icon: 'i-lucide-archive', danger: true, when: live && me.can('companies:archive'), onSelect: () => (archiving.value = company) },
  ]
}

/** The company whose brand colour is being chosen (the colour lives at the platform, not in this browser) */
const brandOf = ref<Company | null>(null)

function openBrand(company: Company) {
  action.error.value = ''
  brandOf.value = company
}

async function saveBrand(colour: string | null) {
  const company = brandOf.value
  if (!company) return
  const done = await action.run(
    () => companies.setBrandColor(company.id, colour),
    t('brand.error'),
  )
  if (done) brandOf.value = null
}
</script>

<template>
  <!-- Design 02: title with "Nieuw bedrijf", a line of information and the table (cards on a phone) -->
  <PageTitle :title="t('companies.title')" :subtitle="t('companies.intro')">
    <template #actions>
      <UButton v-if="me.can('robots:read')" :to="{ name: 'warehouse' }" variant="outline" icon="i-lucide-package-open" data-testid="open-warehouse">{{ t('warehouse.title') }}</UButton>
      <UButton v-if="me.can('companies:create')" :to="{ name: 'company-new' }" class="justify-center" data-testid="new-company">{{ t('companies.newCompany') }}</UButton>
    </template>
  </PageTitle>

  <UAlert v-if="companies.source === 'CACHE'" color="warning" variant="subtle" :title="t('common.cache')" data-testid="companies-cache" />

  <div v-if="!loading && !error" class="grid grid-cols-3 gap-2 sm:gap-4" data-testid="companies-summary">
    <StatTile class="min-w-0 wrap-anywhere" :value="activeCompanies.length" :label="t('companies.activeCount')" />
    <StatTile class="min-w-0 wrap-anywhere" :value="activeRobots" :label="t('companies.robots')" />
    <StatTile class="min-w-0 wrap-anywhere" :value="openDefects" :label="t('companies.openDefects')" :tone="openDefects ? 'danger' : 'neutral'" />
  </div>
  <UAlert v-if="action.error.value" color="error" variant="subtle" :title="action.error.value" data-testid="companies-action-error" />

  <div v-if="loading" class="flex flex-col gap-3" role="status" :aria-label="t('companies.loading')" data-testid="companies-loading">
    <USkeleton v-for="n in 3" :key="n" class="h-16 w-full rounded-2xl" />
  </div>
  <UAlert v-else-if="error" color="error" variant="subtle" :title="error" data-testid="companies-error" />
  <section v-else class="flex flex-col gap-4">
    <div class="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
      <UInput v-model="search" :aria-label="t('companies.search')" :placeholder="t('companies.search')" type="search" icon="i-lucide-search" class="w-full sm:max-w-sm" data-testid="company-search" />
      <USwitch v-model="showArchived" :label="t('companies.showArchived')" data-testid="show-archived" />
    </div>
    <p v-if="companies.items.length === 0" data-testid="companies-empty">{{ t('companies.empty') }}</p>
    <p v-else-if="visibleCompanies.length === 0" role="status" class="text-small text-muted" data-testid="companies-no-match">{{ t('companies.noMatch') }}</p>
    <template v-else>
      <div class="table-card hidden lg:block">
        <table data-testid="companies-table">
          <thead>
            <tr>
              <th scope="col">{{ t('companies.name') }}</th>
              <th scope="col" class="w-[12%]">{{ t('companies.robots') }}</th>
              <th scope="col" class="w-[16%]">{{ t('companies.defects') }}</th>
              <th scope="col" class="w-[16%]">{{ t('companies.created') }}</th>
              <th scope="col" class="w-px whitespace-nowrap text-right">{{ t('common.actions') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="company in visibleCompanies" :key="company.id" data-testid="company-row">
              <td class="font-medium">
                <span
                  v-if="company.brandColor"
                  class="mr-2 inline-block size-3 rounded-full align-middle"
                  :style="{ backgroundColor: company.brandColor }"
                  :title="company.brandColor"
                  data-testid="company-brand"
                  aria-hidden="true"
                />
                <RouterLink v-if="!company.deletedAt && me.can('robots:read')" :to="{ name: 'company-robots', params: { id: company.id } }" class="underline-offset-2 hover:underline" data-testid="company-robots-link">{{ company.name }}</RouterLink>
                <template v-else>{{ company.name }}</template>
                <UBadge v-if="company.deletedAt" color="warning" variant="subtle" class="ml-2" data-testid="company-archived">{{ t('common.archived') }}</UBadge>
                <span class="mt-1 block text-caption font-normal text-muted">{{ company.subdomain }}</span>
              </td>
              <td class="tabular-nums" data-testid="company-robot-count">{{ company.robotCount }}</td>
              <td>
                <UButton v-if="company.openDefects > 0 && me.can('defects:read')" :to="defectList(company)" size="xs" color="error" variant="soft" :aria-label="t('companies.openCompanyDefects', { company: company.name })" data-testid="company-defects-link">
                  {{ t('companies.defectCount', company.openDefects) }}
                </UButton>
                <UBadge v-else :color="company.openDefects > 0 ? 'error' : 'success'" variant="subtle" data-testid="company-defects">
                  {{ company.openDefects > 0 ? t('companies.defectCount', company.openDefects) : t('companies.noDefects') }}
                </UBadge>
              </td>
              <td>{{ shortDate(company.createdAt, locale) }}</td>
              <td>
                <div class="ml-auto flex w-max items-center gap-2">
                  <UButton v-if="!company.deletedAt && me.can('robots:read')" :to="{ name: 'company-robots', params: { id: company.id } }" size="sm" variant="outline" data-testid="company-open" class="whitespace-nowrap">{{ t('companies.open') }}</UButton>
                  <ActionMenu :actions="companyActions(company)" :label="t('common.actionsFor', { name: company.name })" testid="company-menu" />
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <ul class="grid gap-4 sm:grid-cols-2 lg:hidden" data-testid="companies-cards">
        <li
          v-for="company in visibleCompanies"
          :key="company.id"
          class="flex flex-col gap-2 rounded-2xl border border-default bg-default p-4"
          data-testid="company-card"
        >
          <div class="flex items-center justify-between gap-2">
            <span class="flex min-w-0 items-center gap-2 wrap-anywhere text-body">
              <span
                v-if="company.brandColor"
                class="size-4 shrink-0 rounded-full border border-default"
                :style="{ backgroundColor: company.brandColor }"
                aria-hidden="true"
              />
              <RouterLink v-if="!company.deletedAt && me.can('robots:read')" :to="{ name: 'company-robots', params: { id: company.id } }" data-testid="company-card-link">{{ company.name }}</RouterLink>
              <template v-else>{{ company.name }}</template>
            </span>
            <ActionMenu :actions="companyActions(company)" :label="t('common.actionsFor', { name: company.name })" testid="company-card-menu" />
          </div>
          <span class="wrap-anywhere text-small text-muted">{{ company.subdomain }} · {{ t('companies.robotCount', company.robotCount) }}</span>
          <div class="mt-auto flex flex-wrap items-center gap-2 pt-2">
            <UButton v-if="!company.deletedAt && me.can('robots:read')" :to="{ name: 'company-robots', params: { id: company.id } }" size="sm" variant="outline" data-testid="company-card-open">{{ t('companies.open') }}</UButton>
            <UButton v-if="company.openDefects > 0 && me.can('defects:read')" :to="defectList(company)" size="sm" color="error" variant="soft" :aria-label="t('companies.openCompanyDefects', { company: company.name })" data-testid="company-card-defects-link">
              {{ t('companies.defectCount', company.openDefects) }}
            </UButton>
            <UBadge v-else :color="company.openDefects > 0 ? 'error' : 'success'" variant="subtle">
              {{ company.openDefects > 0 ? t('companies.defectCount', company.openDefects) : t('companies.noDefectsCard') }}
            </UBadge>
          </div>
          <UBadge v-if="company.deletedAt" color="warning" variant="subtle" class="self-start">{{ t('common.archived') }}</UBadge>
        </li>
      </ul>
    </template>
    <p class="text-caption text-muted">{{ t('companies.info') }}</p>
  </section>

  <ConfirmDialog
    v-if="archiving"
    :title="t('companies.archiveTitle', { name: archiving.name })"
    :message="t('companies.archiveMessage')"
    :confirm-label="t('companies.archive')"
    tone="danger"
    :busy="action.busy.value"
    :error="action.error.value"
    @confirm="archive"
    @cancel="archiving = null"
  />

  <BrandColourDialog
    v-if="brandOf"
    :title="t('brand.companyTitle', { name: brandOf.name })"
    :intro="t('brand.companyIntro')"
    :current="brandOf.brandColor ?? null"
    :busy="action.busy.value"
    :error="action.error.value"
    @close="brandOf = null"
    @pick="saveBrand"
  />
</template>
