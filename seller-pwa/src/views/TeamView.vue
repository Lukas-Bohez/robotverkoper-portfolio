<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Account } from '@/api/types'
import ActionMenu from '@/components/ActionMenu.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import EmailAddress from '@/components/EmailAddress.vue'
import PageTitle from '@/components/PageTitle.vue'
import SelectField from '@/components/SelectField.vue'
import YearChips, { type YearFilter } from '@/components/YearChips.vue'
import { useAction, useLoad } from '@/composables/useLoad'
import type { MenuAction } from '@/lib/actions'
import { relativeTime, shortDate, translationKey } from '@/lib/format'
import { useArchiveStore } from '@/stores/archive'
import { useMeStore } from '@/stores/me'
import { useTeamStore } from '@/stores/team'

/** Screen 09: our own staff: who has which role (picked from a list), archive, and the log with a filter per year */
const { t, te, locale } = useI18n()
const me = useMeStore()
const team = useTeamStore()
const archive = useArchiveStore()

const showArchived = ref(false)
const period = ref<YearFilter>({ year: new Date().getFullYear(), cold: false })
const form = reactive({ email: '', roleKey: '' })
const archiving = ref<Account | null>(null)
const saved = ref('')
const add = useAction()
const change = useAction()

const { loading, error, run } = useLoad(async () => {
  await Promise.all([
    team.loadAccounts(showArchived.value),
    team.loadRoles(),
    me.can('audit:read') ? team.loadAudit({ year: period.value.year, beforeYear: period.value.before, includeCold: period.value.cold }) : Promise.resolve(),
  ])
  if (!form.roleKey && team.roles.length) form.roleKey = (team.roles.find(r => r.key === 'technician') ?? team.roles[0])!.key
}, () => t('team.loadError'))

onMounted(() => {
  void run()
  void archive.loadYears().catch(() => undefined)
})
watch([showArchived, period], () => void run(true))
watch(locale, () => void run(true))

const roleOptions = computed(() => team.roles.map(role => ({ value: role.key, label: role.name })))
const hint = computed(() => {
  const key = `team.roleHints.${form.roleKey}`
  return te(key) ? t(key) : t('team.roleHintDefault')
})

function hintFor(key: string | undefined): string {
  const path = `team.roleHints.${key ?? ''}`
  return te(path) ? t(path) : t('team.roleHintDefault')
}

async function onSubmit() {
  saved.value = ''
  const email = form.email.trim()
  const account = await add.run(() => team.add(email, form.roleKey), t('team.add.error'))
  if (!account) return
  saved.value = account.email
  form.email = ''
  await run(true)
}

async function archiveAccount() {
  const account = archiving.value
  if (!account) return
  const done = await change.run(() => team.remove(account.email), t('team.removeError'))
  if (done) {
    archiving.value = null
    await run(true)
  }
}

/** The other screens of the team, behind one ⋯ in the header */
const pageActions = computed<MenuAction[]>(() => [
  { key: 'roles', label: t('team.adjustRoles'), icon: 'i-lucide-shield-check', when: me.can('roles:manage'), to: { name: 'team-roles' } },
  { key: 'presets', label: t('team.presets'), icon: 'i-lucide-copy', when: me.can('company-roles:manage'), to: { name: 'presets' } },
  { key: 'archive', label: t('team.archive'), icon: 'i-lucide-archive', when: me.can('archive:read'), to: { name: 'archive' } },
])

/** What can be done with one account: restore it, or archive it (not your own, not one from the settings) */
function accountActions(account: Account): MenuAction[] {
  return [
    {
      key: 'restore',
      label: t('common.restore'),
      icon: 'i-lucide-undo-2',
      when: Boolean(account.deletedAt) && me.can('archive:restore'),
      onSelect: () => void restore(account),
    },
    {
      key: 'archive',
      label: t('team.archiveButton'),
      icon: 'i-lucide-archive',
      danger: true,
      when: !account.deletedAt && Boolean(account.createdBy) && account.email !== me.me?.email,
      onSelect: () => (archiving.value = account),
    },
  ]
}

async function restore(account: Account) {
  await change.run(() => team.restore(account.email), t('team.restoreError'))
  await run(true)
}

function action(key: string): string {
  const path = `team.audit.actions.${translationKey(key)}`
  return te(path) ? t(path) : key
}

function when(iso: string): string {
  return Date.now() - new Date(iso).getTime() < 86_400_000 ? relativeTime(iso, locale.value) : shortDate(iso, locale.value)
}
</script>

<template>
  <PageTitle :title="t('team.title')" :subtitle="t('team.intro')">
    <template #actions>
      <ActionMenu :actions="pageActions" :label="t('team.moreScreens')" testid="team-menu" />
    </template>
  </PageTitle>

  <div class="flex flex-wrap items-center justify-between gap-2">
    <USwitch v-model="showArchived" :label="t('team.showArchived')" data-testid="show-archived" />
    <span class="text-caption text-muted">{{ t('team.archivedNote') }}</span>
  </div>
  <UAlert v-if="change.error.value" color="error" variant="subtle" :title="change.error.value" data-testid="team-change-error" />

  <div v-if="loading" class="flex flex-col gap-3" role="status" :aria-label="t('team.loading')" data-testid="team-loading">
    <USkeleton v-for="n in 3" :key="n" class="h-16 w-full rounded-2xl" />
  </div>
  <UAlert v-else-if="error" color="error" variant="subtle" :title="error" data-testid="team-error" />
  <div v-else class="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_22rem] xl:items-start">
    <div class="table-card hidden md:block">
      <table class="table-fixed" data-testid="accounts-table">
        <thead>
          <tr>
            <th scope="col" class="w-[32%]">{{ t('team.email') }}</th>
            <th scope="col" class="w-[34%]">{{ t('team.role') }}</th>
            <th scope="col" class="w-[24%]">{{ t('team.addedBy') }}</th>
            <th scope="col" class="w-[10%]">
              <span class="sr-only">{{ t('common.actions') }}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="account in team.accounts" :key="account.id" data-testid="account-row">
            <td>
              <EmailAddress :email="account.email" class="font-medium" data-testid="account-address" />
              <UBadge v-if="account.deletedAt" color="warning" variant="subtle" class="mt-1">{{ t('common.archived') }}</UBadge>
            </td>
            <td>
              <div class="flex flex-col items-start gap-1">
                <UBadge :color="account.role?.key === 'admin' ? 'primary' : 'neutral'" variant="subtle" class="max-w-full wrap-anywhere whitespace-normal" data-testid="account-role">{{ account.role?.name ?? '–' }}</UBadge>
                <span class="wrap-anywhere text-small whitespace-normal text-muted">{{ hintFor(account.role?.key) }}</span>
              </div>
            </td>
            <td class="text-small">
              <EmailAddress v-if="account.createdBy?.includes('@')" :email="account.createdBy" data-testid="account-creator" />
              <span v-else class="wrap-anywhere whitespace-normal">{{ account.createdBy ?? t('team.fromSettings') }}</span>
            </td>
            <td class="text-right">
              <ActionMenu :actions="accountActions(account)" :label="t('common.actionsFor', { name: account.email })" testid="account-menu" />
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <ul class="divide-y divide-default rounded-2xl border border-default bg-default px-4 md:hidden" :aria-label="t('team.title')" data-testid="accounts-list">
      <li v-for="account in team.accounts" :key="account.id" class="grid grid-cols-1 gap-2 py-4" data-testid="account-card">
        <div class="flex min-w-0 items-center justify-between gap-2">
          <EmailAddress :email="account.email" class="font-medium" data-testid="account-address" />
          <ActionMenu :actions="accountActions(account)" :label="t('common.actionsFor', { name: account.email })" testid="account-menu" />
        </div>
        <div class="flex flex-wrap items-start gap-2">
          <UBadge :color="account.role?.key === 'admin' ? 'primary' : 'neutral'" variant="subtle" class="max-w-full wrap-anywhere" data-testid="account-role">{{ account.role?.name ?? '–' }}</UBadge>
          <UBadge v-if="account.deletedAt" color="warning" variant="subtle">{{ t('common.archived') }}</UBadge>
        </div>
        <p class="wrap-anywhere text-small text-muted">{{ hintFor(account.role?.key) }}</p>
        <div class="flex min-w-0 flex-wrap gap-x-1 text-caption text-muted">
          <template v-if="account.createdBy">
            <span>{{ t('team.addedBy') }}</span>
            <EmailAddress v-if="account.createdBy.includes('@')" :email="account.createdBy" data-testid="account-creator" />
            <span v-else class="wrap-anywhere">{{ account.createdBy }}</span>
          </template>
          <span v-else>{{ t('team.fromSettings') }}</span>
        </div>
      </li>
    </ul>

    <form class="flex flex-col gap-6 rounded-2xl border border-default bg-default p-4 md:p-8" data-testid="account-form" @submit.prevent="onSubmit">
      <h2 class="text-card font-semibold">{{ t('team.add.title') }}</h2>
      <UFormField :label="t('team.add.email')" name="email">
        <UInput v-model="form.email" type="email" required class="w-full" size="xl" placeholder="nieuw@fabrikant.be" data-testid="account-email" />
      </UFormField>
      <SelectField v-model="form.roleKey" :label="t('team.add.role')" :options="roleOptions" :hint="hint" data-testid="account-role-select" />
      <UAlert v-if="add.error.value" color="error" variant="subtle" :title="add.error.value" data-testid="account-form-error" />
      <UAlert v-if="saved" color="success" variant="subtle" :title="t('team.add.done')" data-testid="account-saved" :ui="{ wrapper: 'min-w-0' }">
        <template #description><EmailAddress :email="saved" /></template>
      </UAlert>
      <UButton type="submit" size="lg" class="justify-center" :loading="add.busy.value" :disabled="!form.email.trim() || !form.roleKey" data-testid="account-submit">
        {{ t('team.add.submit') }}
      </UButton>
    </form>
  </div>

  <section v-if="me.can('audit:read') && !loading && !error" class="flex flex-col gap-4" data-testid="audit">
    <div class="flex flex-wrap items-center justify-between gap-4">
      <h2 class="text-section font-semibold">{{ t('team.audit.title') }}</h2>
      <YearChips v-model="period" :years="archive.years" />
    </div>
    <p v-if="team.audit.length === 0" data-testid="audit-empty">{{ t('team.audit.empty') }}</p>
    <template v-else>
      <div class="table-card hidden md:block">
        <table class="table-fixed" data-testid="audit-table">
          <thead>
            <tr><th scope="col" class="w-[20%]">{{ t('team.audit.when') }}</th><th scope="col" class="w-[26%]">{{ t('team.audit.who') }}</th><th scope="col">{{ t('team.audit.what') }}</th></tr>
          </thead>
          <tbody>
            <tr v-for="entry in team.audit" :key="entry.id" data-testid="audit-row">
              <td class="font-medium">{{ when(entry.createdAt) }}</td>
              <td><EmailAddress v-if="entry.actor.includes('@')" :email="entry.actor" /><span v-else class="block truncate">{{ entry.actor }}</span></td>
              <td><span class="wrap-anywhere whitespace-normal">{{ action(entry.action) }}<template v-if="entry.detail"> · {{ entry.detail }}</template></span></td>
            </tr>
          </tbody>
        </table>
      </div>
      <ul class="divide-y divide-default rounded-2xl border border-default bg-default px-4 md:hidden" :aria-label="t('team.audit.title')" data-testid="audit-list">
        <li v-for="entry in team.audit" :key="entry.id" class="grid grid-cols-1 gap-1 py-3">
          <p class="wrap-anywhere font-medium">{{ action(entry.action) }}<template v-if="entry.detail"> · {{ entry.detail }}</template></p>
          <div class="flex min-w-0 flex-wrap gap-x-2 text-caption text-muted">
            <time :datetime="entry.createdAt">{{ when(entry.createdAt) }}</time>
            <EmailAddress v-if="entry.actor.includes('@')" :email="entry.actor" />
            <span v-else class="truncate">{{ entry.actor }}</span>
          </div>
        </li>
      </ul>
    </template>
    <p class="text-caption text-muted">{{ t('team.audit.coldNote') }}</p>
  </section>

  <ConfirmDialog
    v-if="archiving"
    :title="t('team.archiveTitle')"
    :message="t('team.archiveMessage', { email: archiving.email })"
    :confirm-label="t('team.archiveButton')"
    tone="danger"
    :busy="change.busy.value"
    :error="change.error.value"
    @confirm="archiveAccount"
    @cancel="archiving = null"
  />
</template>
