<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useDefectText } from '@/composables/useDefectText'
import type { Defect, Robot } from '@/api/types'
import ActionMenu from '@/components/ActionMenu.vue'
import AppDialog from '@/components/AppDialog.vue'
import CargoCard from '@/components/CargoCard.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import PageTitle from '@/components/PageTitle.vue'
import QrCode from '@/components/QrCode.vue'
import RobotCondition from '@/components/RobotCondition.vue'
import DefectStatus from '@/components/DefectStatus.vue'
import StatusBadge from '@/components/StatusBadge.vue'
import YearChips, { type YearFilter } from '@/components/YearChips.vue'
import { useAction, useLoad } from '@/composables/useLoad'
import { useDefectsRealtime } from '@/composables/useRealtime'
import type { MenuAction } from '@/lib/actions'
import { cargoNeedsHelp } from '@/lib/defects'
import { minutesBetween, relativeTime, shortDate, timeOfDay } from '@/lib/format'
import { useArchiveStore } from '@/stores/archive'
import { useDefectsStore } from '@/stores/defects'
import { useMeStore } from '@/stores/me'
import { useRobotsStore } from '@/stores/robots'

/** Screen 11: one robot: its condition, what is inside, its history, and what can be done with it */
const { t, locale } = useI18n()
const defectText = useDefectText()
const route = useRoute()
const router = useRouter()
const me = useMeStore()
const robots = useRobotsStore()
const defects = useDefectsStore()
const archive = useArchiveStore()

const id = computed(() => String(route.params.id ?? ''))
const robot = ref<Robot | null>(null)
/** Every open defect of the robot: it is defective until the last one is closed, and each is closed on its own page */
const openDefects = ref<Defect[]>([])
const history = ref<Defect[]>([])
const period = ref<YearFilter>({ year: new Date().getFullYear(), cold: false })
const showQr = ref(false)
const removing = ref(false)
const action = useAction()

const { loading, error, run } = useLoad(async () => {
  robot.value = await robots.find(id.value)
  if (!robot.value) return
  openDefects.value = (await Promise.all(robot.value.openDefectIds.map(defectId => defects.find(defectId)))).filter((found): found is Defect => found !== null)
  await defects.load({ onlyOpen: false, year: period.value.year, beforeYear: period.value.before, includeCold: period.value.cold })
  history.value = defects.items.filter(d => d.robot.id === id.value)
}, () => t('robot.loadError'))

onMounted(() => {
  void run()
  void archive.loadYears().catch(() => undefined)
})
watch(period, () => void run(true))
// A defect that is opened or closed (also by the robot itself: the button of the ESP32, Recovered in the app) shows up here by itself
useDefectsRealtime(() => run(true))
// Online or offline, the battery and the food change without a defect changing: look again every few seconds
const refresh = setInterval(() => void run(true), 10_000)
onBeforeUnmount(() => clearInterval(refresh))

/**
 * What can be done with the robot itself, behind one ⋯ menu. What can be done with a defect (choose a technician, replace,
 * close) is not here: that is done on the page of the defect, one defect at a time.
 */
const robotActions = computed<MenuAction[]>(() => {
  const r = robot.value
  if (!r) return []
  return [
    {
      key: 'dossier',
      label: t('dossier.entry.report'),
      icon: 'i-lucide-shield-alert',
      when: me.can('defects:report') && Boolean(r.companyId),
      to: { name: 'dossier-new', params: { id: r.id } },
    },
    { key: 'qr', label: t('robot.qrTitle'), icon: 'i-lucide-qr-code', onSelect: () => (showQr.value = true) },
    {
      key: 'remove',
      label: t('robots.outOfService'),
      icon: 'i-lucide-archive',
      danger: true,
      when: me.can('robots:archive') && !r.deletedAt && r.openDefectIds.length === 0,
      onSelect: () => (removing.value = true),
    },
  ]
})

const kind = computed(() => (robot.value?.model ? t(`robots.kindsShort.${robot.value.model.kind}`) : ''))
const condition = computed(() => robot.value?.condition ?? null)
const cargoInDanger = computed(() => cargoNeedsHelp(condition.value, openDefects.value.length))

function print() {
  window.print()
}

async function putOutOfService() {
  const r = robot.value
  if (!r) return
  const done = await action.run(() => robots.remove(r.id), t('robots.outOfServiceError'))
  if (done) await router.push({ name: 'company-robots', params: { id: r.companyId ?? '' } })
}
</script>

<template>
  <div v-if="loading" class="flex flex-col gap-3" role="status" :aria-label="t('robot.loading')" data-testid="robot-loading">
    <USkeleton class="h-10 w-72" />
    <USkeleton class="h-64 w-full rounded-2xl" />
  </div>
  <UAlert v-else-if="error" color="error" variant="subtle" :title="error" data-testid="robot-error" />
  <p v-else-if="!robot" data-testid="robot-not-found">{{ t('robot.notFound') }}</p>
  <template v-else>
    <RouterLink
      v-if="robot.companyId"
      :to="{ name: 'company-robots', params: { id: robot.companyId } }"
      class="text-small text-(--figma-primary-text)"
      data-testid="back"
    >
      ← {{ t('robot.back') }}
    </RouterLink>
    <PageTitle :title="robot.name" :subtitle="t('robot.subtitle', { kind, serial: robot.serial, key: robot.apiKeyPrefix ?? '–' })">
      <template #badge><StatusBadge kind="robot" :value="robot.status" /></template>
      <template #actions>
        <ActionMenu :actions="robotActions" :label="t('common.actionsFor', { name: robot.name })" testid="robot-menu" />
      </template>
    </PageTitle>

    <UAlert
      v-if="condition && cargoInDanger"
      color="warning"
      variant="subtle"
      :title="t('robot.cargoAlert', { time: timeOfDay(condition.cargoSince, locale), minutes: condition.cargoSince ? minutesBetween(condition.cargoSince) : 0 })"
      data-testid="robot-cargo-alert"
    />
    <UAlert v-if="action.error.value" color="error" variant="subtle" :title="action.error.value" data-testid="robot-action-error" />
    <!-- The page of a robot is an overview of the robot; what is wrong with it is solved on the pages of its defects -->
    <p class="text-small text-muted" data-testid="robot-overview-hint">{{ t('robot.overviewHint') }}</p>

    <div class="flex flex-col gap-8">
      <div class="flex flex-col gap-8">
        <section v-if="openDefects.length" class="flex flex-col gap-4 rounded-2xl border border-default bg-default p-4 md:p-8" data-testid="robot-open-defect">
          <h2 class="text-card font-semibold">{{ openDefects.length === 1 ? t('robot.openDefect') : t('robot.openDefects', { n: openDefects.length }) }}</h2>
          <UAlert
            v-if="openDefects.length > 1"
            color="warning"
            variant="subtle"
            :title="t('robot.severalDefects', { n: openDefects.length })"
            :description="t('robot.severalDefectsHint')"
            data-testid="robot-several-defects"
          />
          <p v-else class="text-caption text-muted" data-testid="robot-one-defect-hint">{{ t('robot.oneDefectHint') }}</p>
          <ul class="flex flex-col gap-3">
            <li v-for="open in openDefects" :key="open.id" class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-default p-4" data-testid="robot-open-defect-row">
              <div class="flex flex-col gap-1">
                <RouterLink :to="{ name: 'defect', params: { id: open.id } }" class="text-small font-medium text-(--figma-primary-text)" data-testid="robot-open-defect-link">{{ defectText(open) }}</RouterLink>
                <span class="text-caption text-muted">{{ open.createdAt ? shortDate(open.createdAt, locale) : '' }} · {{ open.reportedBy }}</span>
                <span v-if="open.assignedTo" class="text-caption text-muted" data-testid="robot-open-assigned">{{ open.assignedTo }}</span>
              </div>
              <div class="flex flex-wrap items-center gap-3">
                <DefectStatus :defect="open" />
                <UButton :to="{ name: 'defect', params: { id: open.id } }" color="neutral" variant="outline" size="sm" data-testid="robot-open-defect-go">{{ t('robot.toDefect') }}</UButton>
              </div>
            </li>
          </ul>
        </section>
        <p v-else class="text-small text-muted" data-testid="robot-no-defect">{{ t('robot.noDefect') }}</p>
        <section class="flex flex-col gap-4 rounded-2xl border border-default bg-default p-4 md:p-8">
          <h2 class="text-card font-semibold">{{ t('condition.title') }}</h2>
          <RobotCondition :condition="condition" :battery="robot.battery" />
          <p v-if="!condition" class="text-small text-muted" data-testid="condition-unknown">{{ t('condition.noneKnown') }}</p>
        </section>
        <CargoCard v-if="condition?.hasCargo" :condition="condition" />
        <section class="flex flex-col gap-4 rounded-2xl border border-default bg-default p-4 md:p-8" data-testid="robot-history">
          <div class="flex flex-wrap items-center justify-between gap-4">
            <h2 class="text-card font-semibold">{{ t('robot.history') }}</h2>
            <YearChips v-model="period" :years="archive.years" />
          </div>
          <p v-if="history.length === 0" class="text-small text-muted" data-testid="history-empty">{{ t('robot.historyEmpty') }}</p>
          <ul v-else class="flex flex-col gap-3">
            <li v-for="d in history" :key="d.id" class="flex flex-wrap items-center justify-between gap-2 border-b border-default pb-3 last:border-b-0" data-testid="history-row">
              <div class="flex flex-col">
                <RouterLink :to="{ name: 'defect', params: { id: d.id } }" class="text-small font-medium">{{ defectText(d) }}</RouterLink>
                <span class="text-caption text-muted">{{ d.createdAt ? (new Date().getTime() - new Date(d.createdAt).getTime() < 86400000 ? relativeTime(d.createdAt, locale) : shortDate(d.createdAt, locale)) : '' }} · {{ d.reportedBy }}</span>
              </div>
              <DefectStatus :defect="d" />
            </li>
          </ul>
        </section>
      </div>

    </div>

    <AppDialog v-if="showQr" :title="t('robot.qrDialog', { name: robot.name })" testid="qr-dialog" @close="showQr = false">
      <div class="flex flex-col items-center gap-3 text-center">
        <QrCode :text="robot.qrCode" :label="t('robot.qrLabel', { serial: robot.serial })" />
        <strong>{{ robot.serial }}</strong>
        <span class="text-caption text-muted">{{ t('robot.qrStick') }}</span>
      </div>
      <div class="flex gap-4">
        <UButton data-testid="qr-print" @click="print">{{ t('robot.print') }}</UButton>
        <UButton color="neutral" variant="outline" data-testid="qr-close" @click="showQr = false">{{ t('common.close') }}</UButton>
      </div>
    </AppDialog>
    <ConfirmDialog v-if="removing" :title="t('robots.outOfServiceTitle', { name: robot.name })" :message="t('robots.outOfServiceMessage')" :confirm-label="t('robots.outOfService')" tone="danger" :busy="action.busy.value" :error="action.error.value" @confirm="putOutOfService" @cancel="removing = false" />
  </template>
</template>
