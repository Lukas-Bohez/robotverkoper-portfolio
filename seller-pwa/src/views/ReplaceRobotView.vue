<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useDefectText } from '@/composables/useDefectText'
import type { Defect, Dossier, Robot } from '@/api/types'
import ApiKeyDialog from '@/components/ApiKeyDialog.vue'
import PageTitle from '@/components/PageTitle.vue'
import QrScanner from '@/components/QrScanner.vue'
import RobotCheckList from '@/components/RobotCheckList.vue'
import RobotCondition from '@/components/RobotCondition.vue'
import SelectField from '@/components/SelectField.vue'
import { useAction, useLoad } from '@/composables/useLoad'
import { cleanCheckItems, hasCargo, type CheckItem } from '@/lib/defects'
import { relativeTime } from '@/lib/format'
import { parseRobotCode } from '@/lib/qr'
import { useDossiersStore } from '@/stores/dossiers'
import { useDefectsStore } from '@/stores/defects'
import { useRobotsStore } from '@/stores/robots'

const { t, locale } = useI18n()
const defectText = useDefectText()
const route = useRoute()
const router = useRouter()
const defects = useDefectsStore()
const robots = useRobotsStore()
const dossiers = useDossiersStore()

const id = computed(() => String(route.params.id ?? ''))
const defect = ref<Defect | null>(null)
const openTheft = ref<Dossier | null>(null)
const step = ref<1 | 2 | 3 | 4>(1)
const mode = ref<'scan' | 'stock'>('scan')
const newRobot = ref<Robot | null>(null)
const stock = ref<Robot[]>([])
const stockCode = ref('')
const stockLoad = useLoad(async () => {
  stock.value = await robots.loadStock()
}, () => t('replace.stockError'))
const message = ref('')
const action = useAction()
const result = ref<{ robotName: string; robotId: string; apiKey: string } | null>(null)
const keyDialog = ref(false)
/** Food still in the old robot: taken out, or the robot goes back to the shop or on to the customer (as when closing a defect) */
const cargoRemoved = ref(false)
const cargoNext = ref<'RETURN_TO_SHOP' | 'CONTINUE_DELIVERY' | ''>('')
/** Step 1: the code of the old robot in plain text, for a QR code that is damaged and cannot be read */
const showCode = ref(false)
const confirmFeedback = ref<HTMLElement | null>(null)
/** What the technician saw or did: it goes with the defect, so it can be read back later */
const note = ref('')
/** What was still fine in the old robot and what was not */
const items = ref<CheckItem[]>([])

const { loading, error, run } = useLoad(async () => {
  defect.value = await defects.find(id.value)
  if (defect.value) {
    const linked = await dossiers.ofDefect(defect.value.id).catch(() => [])
    openTheft.value = linked.find(item => item.kind === 'THEFT' && ['OPEN', 'NOT_RECOVERED'].includes(item.status)) ?? null
  }
}, () => t('defect.loadError'))
onMounted(() => void run())

/** Food is in the robot as far as is known (or the API just said so), and the technician did not take it out yet */
const cargoSection = computed(
  () => !defect.value?.checklistDone.includes('cargo_removed') && (Boolean(defect.value && hasCargo(defect.value)) || action.code.value === 'cargo_still_aboard'),
)
const cargoAboard = computed(() => cargoSection.value && !cargoRemoved.value)
const cargoOptions = computed(() => [
  { value: 'RETURN_TO_SHOP', label: t('closeDefect.nextReturn') },
  { value: 'CONTINUE_DELIVERY', label: t('closeDefect.nextContinue') },
])
const cargoBlocked = computed(() => cargoAboard.value && !cargoNext.value)

const oldSerial = computed(() => defect.value?.robot.serial ?? '')
const oldKind = computed(() => defect.value?.robot.model?.kind)
const stockOptions = computed(() => stock.value
  .filter(robot => oldKind.value && robot.inStock && robot.model?.kind === oldKind.value)
  .map(robot => ({ value: robot.serial, label: robot.name + ' · ' + robot.serial })))
const reportedAgo = computed(() =>
  defect.value?.createdAt ? relativeTime(defect.value.createdAt, locale.value) : '',
)
/** The API said that the scanned robot cannot be used: reload the stock */
const WRONG_ROBOT = ['robot_not_in_stock', 'model_mismatch', 'robot_not_found', 'model_not_found']
const needsNewRobot = computed(() => Boolean(action.code.value && WRONG_ROBOT.includes(action.code.value)))
/** The scanned robot is not usable (not in the warehouse, other kind): offer the stock list */
const scanProblem = ref(false)

async function scannedOld(text: string) {
  message.value = ''
  const code = parseRobotCode(text)
  if (!code) return void (message.value = t('replace.notOurs'))
  if (code !== oldSerial.value) return void (message.value = t('replace.wrongOld', { serial: oldSerial.value }))
  step.value = 2
}

/** The QR code cannot be read, so the technician checks the printed code against the one on screen and carries on */
function confirmOldByCode() {
  showCode.value = false
  message.value = ''
  step.value = 2
}

async function scannedNew(text: string) {
  if (action.busy.value) return
  message.value = ''
  scanProblem.value = true
  const code = parseRobotCode(text)
  if (!code) return void (message.value = t('replace.notOurs'))
  const robot = await action.run(() => robots.byCode(code), t('replace.lookupError'))
  if (robot === undefined) return
  if (!robot) return void (message.value = t('replace.unknown', { serial: code }))
  if (!robot.inStock) return void (message.value = t('replace.notInStock', { serial: code }))
  if (!oldKind.value || robot.model?.kind !== oldKind.value) return void (message.value = t('replace.otherKind'))
  scanProblem.value = false
  newRobot.value = robot
}

function showStock() {
  message.value = ''
  scanProblem.value = false
  action.error.value = ''
  action.code.value = null
  stockCode.value = ''
  newRobot.value = null
  mode.value = 'stock'
  step.value = 2
  void stockLoad.run()
}

function startScanning() {
  message.value = ''
  newRobot.value = null
  mode.value = 'scan'
}

function selectStock() {
  newRobot.value = stock.value.find(robot => robot.serial === stockCode.value) ?? null
}

function goBack() {
  message.value = ''
  action.error.value = ''
  action.code.value = null
  step.value = (step.value - 1) as 1 | 2 | 3
  if (step.value === 1) startScanning()
}

async function confirm() {
  const current = defect.value
  if (!current) return
  if (cargoBlocked.value) {
    action.error.value = t('closeDefect.cargoFirst')
    return
  }
  const common = {
    note: note.value.trim() || undefined,
    items: cleanCheckItems(items.value),
    ...(cargoSection.value && cargoRemoved.value ? { cargoRemoved: true } : {}),
    ...(cargoAboard.value && cargoNext.value ? { next: cargoNext.value } : {}),
  }
  if (!newRobot.value) return
  const input = { code: newRobot.value.serial, ...common }
  const done = await action.run(() => defects.replace(current.id, input), t('replace.error'))
  if (!done) {
    // The button is at the bottom of a long page: bring the reason into view, or it looks as if nothing happened
    await nextTick()
    confirmFeedback.value?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    return
  }
  result.value = { robotName: done.robot.name, robotId: done.robot.id, apiKey: done.apiKey }
  step.value = 4
  keyDialog.value = true
}
</script>

<template>
  <div v-if="loading" class="flex flex-col gap-3" role="status" :aria-label="t('defect.loading')">
    <USkeleton class="h-10 w-48" />
    <USkeleton class="h-72 w-full rounded-3xl" />
  </div>
  <UAlert v-else-if="error" color="error" variant="subtle" :title="error" />
  <p v-else-if="!defect" data-testid="replace-not-found">{{ t('defect.notFound') }}</p>
  <template v-else-if="step === 4 && result">
    <!-- Screen 23: done -->
    <div class="flex flex-col items-center gap-4 pt-6 text-center" data-testid="replace-done">
      <span class="flex size-20 items-center justify-center rounded-3xl bg-(--figma-success-soft)">
        <UIcon name="i-lucide-check" class="size-10 text-(--figma-success-text)" aria-hidden="true" />
      </span>
      <h1 class="text-section font-semibold">{{ t('replace.doneTitle') }}</h1>
      <p class="text-small text-muted">{{ t('replace.doneText', { robot: defect.robot.name, company: defect.company.name }) }}</p>
    </div>
    <div class="flex flex-col gap-3 rounded-2xl border border-default bg-default p-4">
      <div class="flex items-center justify-between"><span class="text-muted">{{ t('replace.oldRobot') }}</span><UBadge color="neutral" variant="subtle">{{ t('replace.retired') }}</UBadge></div>
      <div class="flex items-center justify-between"><span class="text-muted">{{ t('replace.newRobot') }}</span><UBadge color="success" variant="subtle">{{ t('replace.registered') }}</UBadge></div>
      <div class="flex items-center justify-between"><span class="text-muted">{{ t('replace.defect') }}</span><UBadge color="primary" variant="subtle">{{ t('replace.defectClosed') }}</UBadge></div>
    </div>
    <UButton size="xl" class="justify-center" data-testid="replace-back-tasks" @click="router.push({ name: 'home' })">{{ t('replace.backToStart') }}</UButton>
    <UButton color="neutral" variant="outline" size="xl" class="justify-center" @click="router.push({ name: 'defects' })">{{ t('replace.nextDefect') }}</UButton>
    <ApiKeyDialog v-if="keyDialog" :robot-id="result.robotId" :robot-name="result.robotName" :api-key="result.apiKey" @close="keyDialog = false" />
  </template>
  <template v-else>
    <RouterLink v-if="step === 1" :to="{ name: 'defect', params: { id: defect.id } }" class="text-small text-(--figma-primary-text)">← {{ t('replace.backDefect') }}</RouterLink>
    <button v-else type="button" class="w-fit text-small text-(--figma-primary-text)" data-testid="replace-back-step" @click="goBack">← {{ t('replace.backStep') }}</button>
    <PageTitle :title="t('replace.title')" :subtitle="`${defect.robot.name} · ${defect.company.name}`" />

    <div class="flex flex-col gap-2" data-testid="stepper">
      <div class="flex gap-2"><span v-for="n in 3" :key="n" :class="['h-1 flex-1 rounded-full', n <= step ? 'bg-primary' : 'bg-accented']" /></div>
      <p class="text-small"><strong>{{ t('replace.step', { n: step }) }}</strong> <span class="text-muted">{{ t(`replace.steps.${step}`) }}</span></p>
    </div>

    <UAlert v-if="message" color="warning" variant="subtle" :title="message" data-testid="replace-message" />
    <UAlert v-if="action.error.value && step !== 3" color="error" variant="subtle" :title="action.error.value" data-testid="replace-error" />
    <template v-if="step === 1">
      <QrScanner :prompt="t('replace.scanOld')" :manual-label="t('scanner.enter')" @scanned="scannedOld" />
      <UAlert color="primary" variant="subtle" :title="t('replace.whyOld')" />
      <section v-if="openTheft" class="flex flex-col gap-2 rounded-2xl border border-default p-4" data-testid="replace-theft-dossier">
        <p class="text-small">{{ t('warehouse.theftEvidence', { dossier: openTheft.reference, serial: oldSerial }) }}</p>
        <div class="flex flex-wrap gap-2">
          <UButton :to="{ name: 'dossier', params: { id: openTheft.id } }" variant="outline">{{ t('dossier.open') }}</UButton>
          <UButton variant="outline" data-testid="replace-theft-confirm" @click="showStock">{{ t('warehouse.theftContinue') }}</UButton>
        </div>
      </section>
      <!-- A damaged robot may have a QR code that cannot be read: show the code instead -->
      <UButton v-if="!showCode" color="neutral" variant="outline" size="xl" class="justify-center" icon="i-lucide-eye" data-testid="replace-show-code" @click="showCode = true">{{ t('replace.showCode') }}</UButton>
      <section v-else class="flex flex-col gap-3 rounded-2xl border border-default bg-default p-4" data-testid="replace-old-code">
        <p class="text-small text-muted">{{ t('replace.showCodeHint') }}</p>
        <p class="text-small text-muted">{{ t('replace.codeLabel') }}</p>
        <strong class="break-all text-center font-mono text-section" data-testid="replace-old-serial">{{ oldSerial }}</strong>
        <UButton size="xl" class="justify-center" data-testid="replace-old-code-confirm" @click="confirmOldByCode">{{ t('replace.atThisRobot') }}</UButton>
        <UButton color="neutral" variant="ghost" class="justify-center" data-testid="replace-hide-code" @click="showCode = false">{{ t('replace.hideCode') }}</UButton>
      </section>
    </template>

    <template v-else-if="step === 2">
      <template v-if="!newRobot && mode === 'scan'">
        <QrScanner :prompt="t('replace.scanNew')" :manual-label="t('scanner.enter')" @scanned="scannedNew" />
        <p v-if="scanProblem" class="text-small" data-testid="replace-way-out">{{ t('replace.wayOut') }}</p>
        <UButton color="neutral" variant="outline" size="xl" class="justify-center" data-testid="replace-stock" :disabled="action.busy.value" @click="showStock">{{ t('replace.stockButton') }}</UButton>
      </template>
      <template v-else-if="!newRobot">
        <USkeleton v-if="stockLoad.loading.value" class="h-12 w-full" />
        <UAlert v-else-if="stockLoad.error.value" color="error" variant="subtle" :title="stockLoad.error.value" />
        <template v-else-if="stockOptions.length === 0">
            <UAlert color="warning" variant="subtle" :title="t('replace.stockEmpty')" data-testid="replace-stock-empty" />
            <div class="flex flex-wrap gap-2">
              <UButton variant="outline" data-testid="replace-refresh-stock" @click="stockLoad.run()">{{ t('warehouse.refresh') }}</UButton>
              <UButton :to="{ name: 'warehouse' }" variant="outline">{{ t('warehouse.title') }}</UButton>
            </div>
          </template>
        <template v-else>
          <SelectField v-model="stockCode" :label="t('replace.stockButton')" :options="stockOptions" :placeholder="t('replace.stockButton')" data-testid="replace-stock-select" />
          <UButton class="justify-center" :disabled="!stockCode" data-testid="replace-stock-choose" @click="selectStock">{{ t('replace.next') }}</UButton>
        </template>
        <UButton color="neutral" variant="outline" class="justify-center" @click="startScanning">{{ t('replace.rescan') }}</UButton>
      </template>
      <template v-else>
          <div class="flex flex-col items-center gap-3 rounded-3xl bg-slate-900 p-8 text-white">
            <span class="flex size-16 items-center justify-center rounded-2xl bg-green-600"><UIcon name="i-lucide-check" class="size-8" aria-hidden="true" /></span>
            <strong>{{ t('replace.found', { serial: newRobot.serial }) }}</strong>
          </div>
          <section class="flex flex-col gap-3 rounded-2xl border border-default bg-default p-4" data-testid="new-robot-card">
            <h2 class="text-card font-semibold">{{ t('replace.newRobot') }}</h2>
            <div class="flex justify-between"><span class="text-muted">{{ t('replace.serial') }}</span><strong>{{ newRobot.serial }}</strong></div>
            <div class="flex justify-between"><span class="text-muted">{{ t('robots.model') }}</span><strong>{{ newRobot.model?.name }}</strong></div>
            <div class="flex justify-between"><span class="text-muted">{{ t('robots.status') }}</span><strong>{{ t('robots.states.stock') }}</strong></div>
            <div class="flex justify-between"><span class="text-muted">{{ t('robots.battery') }}</span><strong>{{ newRobot.battery == null ? '–' : `${newRobot.battery}%` }}</strong></div>
          </section>
        <UAlert color="success" variant="subtle" :title="t('replace.sameKind', { robot: defect.robot.name })" data-testid="replace-same-kind" />
        <UButton size="xl" class="justify-center" data-testid="replace-next" @click="step = 3">{{ t('replace.next') }}</UButton>
        <UButton color="neutral" variant="outline" size="xl" class="justify-center" data-testid="replace-rescan" @click="newRobot = null">{{ t('replace.back') }}</UButton>
      </template>
    </template>

    <template v-else>
      <!-- First what is going on: the defect and the robot as it was found, in plain words -->
      <section class="flex flex-col gap-2 rounded-2xl border border-default bg-default p-4" data-testid="replace-what">
        <h2 class="text-card font-semibold">{{ t('defect.whatTitle') }}</h2>
        <p class="font-semibold">{{ defectText(defect) }}</p>
        <p class="text-small text-muted">{{ t('defect.subtitle', { company: defect.company.name, kind: defect.robot.model ? t(`robots.kindsShort.${defect.robot.model.kind}`) : '', ago: reportedAgo }) }}</p>
        <RobotCondition v-if="defect.condition" :condition="defect.condition" />
        <p v-else class="text-small text-muted">{{ t('condition.noneKnown') }}</p>
      </section>
      <section class="flex flex-col gap-3 rounded-2xl border border-default bg-default p-4">
        <div class="flex items-center justify-between"><h2 class="text-card font-semibold">{{ t('replace.oldRobot') }}</h2><UBadge color="error" variant="subtle">{{ t('replace.willRetire') }}</UBadge></div>
        <p class="font-semibold">{{ defect.robot.name }} ({{ defect.robot.serial }})</p>
        <p class="text-small text-muted">{{ t('replace.oldKeyStops') }}</p>
      </section>
      <section v-if="newRobot" class="flex flex-col gap-3 rounded-2xl border border-default bg-default p-4" data-testid="replace-new-summary">
        <div class="flex items-center justify-between"><h2 class="text-card font-semibold">{{ t('replace.newRobot') }}</h2><UBadge color="success" variant="subtle">{{ t('replace.takesOver') }}</UBadge></div>
        <p class="font-semibold">{{ newRobot.serial }}</p>
        <p class="text-small text-muted">{{ t('replace.newGets', { robot: defect.robot.name, company: defect.company.name }) }}</p>
      </section>
      <UAlert color="primary" variant="subtle" :title="t('replace.dataStays')" />
      <RobotCheckList v-model="items" />
      <UFormField :label="t('replace.note')" :help="t('replace.noteHint')">
        <UTextarea v-model="note" :maxlength="300" class="w-full" :rows="3" data-testid="replace-note" />
      </UFormField>
      <div v-if="needsNewRobot" class="flex flex-col gap-3 rounded-2xl border border-default bg-default p-4" data-testid="replace-way-out-confirm">
        <p class="text-small">{{ t('replace.wayOut') }}</p>
        <UButton class="justify-center" data-testid="replace-stock-after-error" @click="showStock">{{ t('replace.stockButton') }}</UButton>
      </div>
      <!-- Food still aboard: the same choices as when closing the defect -->
      <section v-if="cargoSection" class="flex flex-col gap-3 rounded-2xl border border-default bg-default p-4" data-testid="replace-cargo-section">
        <h2 class="text-card font-semibold">{{ t('cargo.title') }}</h2>
        <UCheckbox v-model="cargoRemoved" :label="t('closeDefect.cargoRemoved')" data-testid="replace-cargo-removed" />
        <SelectField
          v-if="cargoAboard"
          v-model="cargoNext"
          :label="t('closeDefect.nextTitle')"
          :options="cargoOptions"
          :placeholder="t('closeDefect.nextPlaceholder')"
          data-testid="replace-cargo-next"
        />
        <UAlert v-if="cargoBlocked" color="warning" variant="subtle" :title="t('closeDefect.cargoFirst')" data-testid="replace-cargo-first" />
      </section>
      <div ref="confirmFeedback">
        <UAlert v-if="action.error.value" color="error" variant="subtle" :title="action.error.value" data-testid="replace-confirm-error" />
      </div>
      <UButton size="xl" class="justify-center" :loading="action.busy.value" :disabled="cargoBlocked" data-testid="replace-confirm" @click="confirm">{{ t('replace.confirm') }}</UButton>
      <UButton color="neutral" variant="outline" size="xl" class="justify-center" @click="step = 2">{{ t('replace.back') }}</UButton>
    </template>
  </template>
</template>
