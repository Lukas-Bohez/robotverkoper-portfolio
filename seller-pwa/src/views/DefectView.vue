<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useDefectText } from '@/composables/useDefectText'
import type { Defect, Dossier, NearbyDefect } from '@/api/types'
import ActionMenu from '@/components/ActionMenu.vue'
import CargoCard from '@/components/CargoCard.vue'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import DefectDialogs from '@/components/DefectDialogs.vue'
import DefectStatus from '@/components/DefectStatus.vue'
import DefectTimeline from '@/components/DefectTimeline.vue'
import MoreActionsSheet from '@/components/MoreActionsSheet.vue'
import PageTitle from '@/components/PageTitle.vue'
import RobotCondition from '@/components/RobotCondition.vue'
import RobotMap from '@/components/RobotMap.vue'
import StatusBadge from '@/components/StatusBadge.vue'
import { useAction, useLoad } from '@/composables/useLoad'
import { useDefectRealtime } from '@/composables/useRealtime'
import type { MenuAction } from '@/lib/actions'
import { cargoAboard, defectActions } from '@/lib/defectActions'
import { foodSafeUntil, nextStep, routeUrl, walkingMinutes } from '@/lib/defects'
import { dossierStatusColor } from '@/lib/dossier-document'
import { distanceLabel, minutesBetween, relativeTime, timeOfDay } from '@/lib/format'
import { isOpenStatus } from '@/lib/status'
import { useDefectsStore } from '@/stores/defects'
import { useDossiersStore } from '@/stores/dossiers'
import { useMeStore } from '@/stores/me'
import { usePlaceStore } from '@/stores/place'

/**
 * Screens 12 (computer) and 18 (phone): everything about one defect. What is wrong, in what condition the robot is
 * (food inside? tilted?), where it stands, who is on it, what happened so far, and other defects close by.
 * The administrator calls and decides here; the technician takes the defect and goes on site.
 */
const { t, locale } = useI18n()
const defectText = useDefectText()
const route = useRoute()
const router = useRouter()
const me = useMeStore()
const defects = useDefectsStore()
const dossiers = useDossiersStore()
const place = usePlaceStore()

const id = computed(() => String(route.params.id ?? ''))
const defect = ref<Defect | null>(null)
const nearby = ref<NearbyDefect[]>([])
/** The other defects of this robot that are still open: the robot stays defective until they are all closed, one by one */
const otherOpen = ref<Defect[]>([])
/** The dossiers of a theft or a loss that belong to this defect */
const defectDossiers = ref<Dossier[]>([])
const notFound = ref(false)

const moreOpen = ref(false)
const askingHelp = ref(false)
const dialogs = ref<InstanceType<typeof DefectDialogs> | null>(null)
const action = useAction()

const { loading, error, run } = useLoad(async () => {
  notFound.value = false
  defect.value = await defects.find(id.value)
  if (!defect.value) {
    notFound.value = true
    return
  }
  nearby.value = isOpenStatus(defect.value.status) ? await defects.nearby(id.value).catch(() => []) : []
  defectDossiers.value = isTechnician.value ? [] : await dossiers.ofDefect(id.value).catch(() => [])
  const others = (defect.value.robot.openDefectIds ?? []).filter(other => other !== defect.value?.id)
  otherOpen.value = (await Promise.all(others.map(other => defects.find(other).catch(() => null)))).filter((other): other is Defect => other !== null)
}, () => t('defect.loadError'))

onMounted(async () => {
  await run()
  // Where the technician stands makes the distances work: ask once, then load again with them
  if (mine.value && !place.point) void place.locate().then(() => (place.point ? run(true) : undefined))
})
useDefectRealtime(id.value, updated => (defect.value = { ...defect.value, ...updated }), () => run(true))

const open = computed(() => (defect.value ? isOpenStatus(defect.value.status) : false))

// A robot on its way moves: ask again every few seconds while the defect is open, so the map follows it
const FOLLOW_MS = 8_000
const follower = setInterval(() => {
  if (open.value && !loading.value) void run(true)
}, FOLLOW_MS)
onBeforeUnmount(() => clearInterval(follower))
const mine = computed(() => defect.value?.assignedTo === me.me?.email)
const hasCargo = computed(() => defect.value?.condition?.hasCargo === true)
const minutesOpen = computed(() => (defect.value?.createdAt ? minutesBetween(defect.value.createdAt) : 0))
// Where the robot is NOW (the map follows it); the place where the defect was reported is what is left of a closed one
const place_ = computed(() => (open.value ? (defect.value?.condition?.location ?? defect.value?.location) : (defect.value?.location ?? defect.value?.condition?.location)) ?? null)
const isTechnician = computed(() => me.home === 'tasks')

/**
 * What the main button of a technician does next: give the defect to himself, leave, arrive, or go on with the work.
 * A defect nobody has can only be assigned; only the technician it is assigned to can leave.
 */
const next = computed(() => (defect.value ? nextStep(defect.value, me.me?.email ?? '', me.can('defects:claim')) : null))

async function doNext() {
  const current = defect.value
  const step = next.value
  if (!current || !step) return
  if (step === 'continue') return void router.push({ name: 'on-site', params: { id: current.id } })
  if (step === 'assign') {
    const done = await action.run(() => defects.assign(current.id, me.me?.email ?? '', current.assignedTo ?? null), t('defect.assignError'))
    if (done) defect.value = done
    return
  }
  if (step === 'depart') {
    const done = await action.run(() => defects.claim(current.id), t('defect.claimError'))
    if (done) defect.value = done
    return
  }
  const arrived = await action.run(() => defects.arrive(current.id), t('defect.arriveError'))
  if (arrived) await router.push({ name: 'on-site', params: { id: current.id } })
}

/** One of the popups (technician, call, close, reopen) or the quick action "food out" changed the defect */
function onChanged(changed: Defect) {
  defect.value = changed
  void run(true)
}

async function askHelp() {
  const current = defect.value
  if (!current) return
  const done = await action.run(() => defects.requestHelp(current.id), t('help.error'))
  if (done) {
    defect.value = done
    askingHelp.value = false
  }
}

/** The technician is there anyway: he takes the other defect, and since he goes there, he leaves for it too */
async function takeAlong(other: NearbyDefect) {
  const email = me.me?.email ?? ''
  const taken = await action.run(() => defects.assign(other.defect.id, email, other.defect.assignedTo ?? null), t('defect.assignError'))
  if (taken) await action.run(() => defects.claim(other.defect.id), t('defect.claimError'))
  await run(true)
}

function openRoute() {
  moreOpen.value = false
  if (place_.value) window.open(routeUrl(place_.value), '_blank', 'noopener')
}

const reportedAgo = computed(() => (defect.value?.createdAt ? relativeTime(defect.value.createdAt, locale.value) : ''))
/** What a person with a computer can do with this defect: the same list as every other screen, behind one ⋯ menu */
const pageActions = computed<MenuAction[]>(() => {
  const d = defect.value
  if (!d) return []
  return [
    ...defectActions(d, {
      t,
      can: me.can,
      onDetailsPage: true,
      openDialog: (kind, target) => dialogs.value?.open(kind, target),
      removeCargo: target => void dialogs.value?.removeCargo(target),
    }),
    {
      key: 'dossier',
      label: t('dossier.entry.report'),
      icon: 'i-lucide-shield-alert',
      when: me.can('defects:report'),
      to: { name: 'dossier-new', params: { id: d.robot.id } },
    },
    {
      key: 'route',
      label: t('moreActions.route'),
      icon: 'i-lucide-map-pin',
      when: Boolean(place_.value),
      onSelect: openRoute,
    },
  ]
})

const technicianLine = computed(() => {
  const d = defect.value
  if (!d?.assignedTo) return d?.callRequestedAt && open.value ? t('defects.states.called') : t('defect.nobody')
  if (d.status === 'ASSIGNED') return d.callRequestedAt ? `${t('defects.states.called')} · ${t('defect.technicianAssigned')}` : t('defect.technicianAssigned')
  if (d.status === 'ON_SITE') return t('defect.technicianOnSite')
  if (d.status === 'EN_ROUTE')
    return mine.value && d.distanceMeters != null ? t('defect.technicianEta', { minutes: walkingMinutes(d.distanceMeters) }) : t('defect.technicianEnRoute')
  return t(`defects.states.${d.status.toLowerCase()}`)
})
</script>

<template>
  <div v-if="loading" class="flex flex-col gap-3" role="status" :aria-label="t('defect.loading')" data-testid="defect-loading">
    <USkeleton class="h-10 w-72" />
    <USkeleton class="h-40 w-full rounded-2xl" />
    <USkeleton class="h-64 w-full rounded-2xl" />
  </div>
  <UAlert v-else-if="error" color="error" variant="subtle" :title="error" data-testid="defect-error" />
  <p v-else-if="notFound || !defect" data-testid="defect-not-found">{{ t('defect.notFound') }}</p>
  <template v-else>
    <RouterLink :to="{ name: isTechnician ? 'tasks' : 'defects', query: route.query }" class="text-small text-(--figma-primary-text)" data-testid="back">
      ← {{ isTechnician ? t('defect.backTasks') : t('defect.backDefects') }}
    </RouterLink>

    <PageTitle :title="t('defect.title', { robot: defect.robot.name })" :subtitle="t('defect.subtitle', { company: defect.company.name, kind: defect.robot.model ? t(`robots.kindsShort.${defect.robot.model.kind}`) : '', ago: reportedAgo })">
      <template #badge><DefectStatus :defect="defect" /></template>
      <!-- Everything that can be done with the defect sits behind one ⋯ menu (also reopening a repair that did not hold) -->
      <template v-if="!isTechnician" #actions>
        <ActionMenu :actions="pageActions" :label="t('common.actionsFor', { name: defect.robot.name })" testid="defect-menu" />
      </template>
    </PageTitle>

    <UAlert v-if="action.error.value" color="error" variant="subtle" :title="action.error.value" data-testid="defect-action-error" />

    <!-- A robot with more than one open defect stays defective until the last one is closed: they are solved one by one -->
    <UAlert v-if="otherOpen.length" color="warning" variant="subtle" :title="t('defect.otherOpenTitle', { n: otherOpen.length })" data-testid="other-open-defects">
      <template #description>
        <p>{{ t('defect.otherOpenHint') }}</p>
        <ul class="mt-2 flex flex-col gap-1">
          <li v-for="other in otherOpen" :key="other.id">
            <RouterLink :to="{ name: 'defect', params: { id: other.id } }" class="font-medium underline" data-testid="other-open-link">{{ defectText(other) }}</RouterLink>
          </li>
        </ul>
      </template>
    </UAlert>

    <!-- Food inside: the first thing anyone must know. The administrator calls, the technician takes it out. -->
    <UAlert
      v-if="hasCargo && open && defect.condition"
      color="warning"
      variant="subtle"
      :title="
        t(isTechnician ? 'defect.cargoAlertTechnician' : 'defect.cargoAlertAdmin', {
          time: timeOfDay(defect.condition.cargoSince, locale),
          minutes: defect.condition.cargoSince ? minutesBetween(defect.condition.cargoSince) : minutesOpen,
          until: defect.condition.cargoSince ? timeOfDay(foodSafeUntil(defect.condition.cargoSince), locale) : '',
        })
      "
      data-testid="cargo-alert"
    />

    <div class="grid gap-8 lg:grid-cols-[1fr_448px] lg:items-start">
      <div class="flex flex-col gap-8">
        <section class="flex flex-col gap-4 rounded-2xl border border-default bg-default p-4 md:p-8" data-testid="what-is-wrong">
          <h2 class="text-card font-semibold">{{ t('defect.whatTitle') }}</h2>
          <p class="text-body">{{ defectText(defect) }}</p>
          <div class="flex flex-wrap gap-2">
            <StatusBadge kind="severity" :value="defect.severity" />
            <UBadge v-if="defect.condition?.errorCode" color="neutral" variant="subtle">{{ defect.condition.errorCode }}</UBadge>
            <UBadge v-if="defect.condition?.tilted" color="neutral" variant="subtle">{{ t('defect.tiltSensor') }}</UBadge>
          </div>
          <p class="text-caption text-muted">{{ t('defect.reportedBy', { by: defect.reportedBy, time: timeOfDay(defect.createdAt, locale) }) }}</p>
          <p v-if="defect.resolutionNote" class="text-small" data-testid="defect-note">{{ t('defect.note', { note: defect.resolutionNote }) }}</p>
        </section>

        <section v-if="defect.robotCheck?.length" class="flex flex-col gap-4 rounded-2xl border border-default bg-default p-4 md:p-8" data-testid="robot-check-section">
          <h2 class="text-card font-semibold">{{ t('defect.robotCheck.title') }}</h2>
          <ul class="flex flex-col gap-2">
            <li v-for="item in defect.robotCheck" :key="item.text" class="flex items-center gap-3 text-small" data-testid="robot-check-row">
              <UIcon
                :name="item.ok ? 'i-lucide-circle-check' : 'i-lucide-circle-x'"
                :class="['size-5 shrink-0', item.ok ? 'text-(--figma-success-text)' : 'text-(--figma-danger-text)']"
                aria-hidden="true"
              />
              <span>{{ item.text }}</span>
              <span class="sr-only">{{ item.ok ? t('replace.check.fine') : t('replace.check.notFine') }}</span>
            </li>
          </ul>
        </section>

        <section class="flex flex-col gap-4 md:rounded-2xl md:border md:border-default md:bg-default md:p-8" data-testid="condition-section">
          <h2 class="text-card font-semibold">{{ t('condition.title') }}</h2>
          <RobotCondition :condition="defect.condition ?? null" />
          <p v-if="!defect.condition" class="text-small text-muted" data-testid="condition-unknown">{{ t('condition.noneKnown') }}</p>
        </section>

        <CargoCard v-if="hasCargo && defect.condition" :condition="defect.condition" />
        <DefectTimeline :defect="defect" />
      </div>

      <div class="flex flex-col gap-8">
        <!-- Who is on it (computer: the administrator calls; the technician sees it on the dashboard) -->
        <section v-if="!isTechnician" class="flex flex-col gap-4 rounded-2xl border border-default bg-default p-8" data-testid="technician-card">
          <h2 class="text-card font-semibold">{{ t('defect.technician') }}</h2>
          <p v-if="defect.assignedTo" class="text-small" data-testid="assigned-to">{{ defect.assignedTo }}</p>
          <p class="text-small text-muted" data-testid="technician-line">{{ technicianLine }}</p>
          <p v-if="defect.assignedTo && defect.assignedBy && defect.assignedAt" class="text-caption text-muted" data-testid="assigned-by">
            {{ defect.assignedBy === defect.assignedTo ? t('defect.assignedSelf', { time: timeOfDay(defect.assignedAt, locale) }) : t('defect.assignedBy', { by: defect.assignedBy, time: timeOfDay(defect.assignedAt, locale) }) }}
          </p>
          <p v-if="defect.callRequestedAt" class="text-caption text-muted" data-testid="called-at">{{ t('defect.calledAt', { time: timeOfDay(defect.callRequestedAt, locale), by: defect.calledBy ?? '' }) }}</p>
          <UButton v-if="open && cargoAboard(defect) && me.can('defects:close')" color="neutral" variant="outline" size="sm" icon="i-lucide-utensils" class="w-fit" data-testid="cargo-out" @click="dialogs?.removeCargo(defect)">
            {{ t('defect.cargoOut') }}
          </UButton>
          <p v-if="defect.helpRequestedAt" class="text-caption text-(--figma-warning-text)" data-testid="help-requested">{{ t('defect.helpAsked', { time: timeOfDay(defect.helpRequestedAt, locale) }) }}</p>
          <div v-if="open && me.can('defects:call')" class="flex flex-wrap gap-2">
            <UButton size="sm" data-testid="assign-open" @click="dialogs?.open('assign', defect)">
              {{ defect.assignedTo ? t('defect.assign.change') : t('defect.assign.menu') }}
            </UButton>
            <UButton color="neutral" variant="outline" size="sm" data-testid="call-open" @click="dialogs?.open('call', defect)">
              {{ defect.callRequestedAt ? t('defect.callAgain') : t('call.button') }}
            </UButton>
          </div>
        </section>

        <section class="flex flex-col gap-4 rounded-2xl border border-default bg-default p-4 md:p-8" data-testid="location-card">
          <h2 class="text-card font-semibold">{{ t('defect.location') }}</h2>
          <div v-if="place_" class="flex flex-col gap-4">
            <!-- Mapbox follows the robot; "Route openen" hands the address to the maps app -->
            <RobotMap :point="{ longitude: place_.geometry.coordinates[0]!, latitude: place_.geometry.coordinates[1]! }" :label="place_.address" />
            <div class="flex flex-col gap-1">
              <!-- A place and not a status: a bare "Onderweg" reads like the state of the robot -->
              <span class="text-caption text-muted">{{ t('defect.where') }}</span>
              <span class="text-small font-medium" data-testid="location-address">{{ place_.address }}</span>
              <span class="text-caption text-muted">
                {{ defect.company.name }}<template v-if="mine && defect.distanceMeters != null"> · {{ t('defect.away', { distance: distanceLabel(defect.distanceMeters, locale) }) }}</template>
              </span>
            </div>
            <UButton color="neutral" variant="outline" class="justify-center" data-testid="route-open" @click="openRoute">{{ t('moreActions.route') }}</UButton>
          </div>
          <p v-else class="text-small text-muted" data-testid="location-unknown">{{ t('defect.noLocation') }}</p>
        </section>

        <!-- Theft or loss: the dossier for the insurance and the police -->
        <section v-if="!isTechnician" class="flex flex-col gap-4 rounded-2xl border border-default bg-default p-4 md:p-8" data-testid="dossier-card">
          <h2 class="text-card font-semibold">{{ t('dossier.entry.section') }}</h2>
          <ul v-if="defectDossiers.length" class="flex flex-col gap-2">
            <li v-for="item in defectDossiers" :key="item.id" class="flex items-center justify-between gap-3 text-small" data-testid="defect-dossier">
              <RouterLink :to="{ name: 'dossier', params: { id: item.id } }" class="font-medium text-(--figma-primary-text)">{{ item.reference }}</RouterLink>
              <UBadge :color="dossierStatusColor(item.status)" variant="subtle">{{ t(`dossier.status.${item.status}`) }}</UBadge>
            </li>
          </ul>
          <p v-else class="text-small text-muted" data-testid="defect-dossier-none">{{ t('dossier.entry.none') }}</p>
          <UButton v-if="me.can('defects:report')" :to="{ name: 'dossier-new', params: { id: defect.robot.id } }" color="neutral" variant="outline" class="justify-center" data-testid="dossier-make">
            {{ t('dossier.entry.make') }}
          </UButton>
        </section>

        <section v-if="nearby.length" class="flex flex-col gap-4 rounded-2xl border border-default bg-default p-4 md:p-8" data-testid="nearby-card">
          <h2 class="text-card font-semibold">{{ t('defect.nearbyTitle') }}</h2>
          <p class="text-caption text-muted">{{ t('defect.nearbyHint') }}</p>
          <ul class="flex flex-col gap-3">
            <li v-for="item in nearby" :key="item.defect.id" class="flex items-center justify-between gap-4 border-b border-default pb-3 last:border-b-0 last:pb-0" data-testid="nearby-item">
              <div class="flex flex-col gap-0.5">
                <span class="text-small font-medium">{{ item.defect.robot.name }}</span>
                <span class="text-caption text-muted">{{ item.defect.company.name }} · {{ defectText(item.defect) }} · {{ distanceLabel(item.distanceMeters, locale) }}</span>
              </div>
              <UButton v-if="isTechnician && me.can('defects:claim')" color="neutral" variant="outline" size="sm" data-testid="nearby-take" @click="takeAlong(item)">
                {{ t('defect.takeAlong') }}
              </UButton>
              <UButton v-else :to="{ name: 'defect', params: { id: item.defect.id } }" color="neutral" variant="outline" size="sm" data-testid="nearby-details">
                {{ t('defects.details') }}
              </UButton>
            </li>
          </ul>
        </section>
      </div>
    </div>

    <!-- The buttons of the technician stay at the bottom of the phone -->
    <div
      v-if="isTechnician && (next || open)"
      class="fixed inset-x-0 bottom-18 z-20 flex flex-col gap-2 border-t border-default bg-default p-4 md:static md:border-0 md:bg-transparent md:p-0"
      data-testid="technician-actions"
    >
      <UButton v-if="next" size="xl" class="justify-center" :loading="action.busy.value" data-testid="next-action" @click="doNext">
        {{ t(`defect.next.${next}`) }}
      </UButton>
      <UButton v-if="open" color="neutral" variant="outline" size="xl" class="justify-center" data-testid="more-actions-open" @click="moreOpen = true">
        {{ t('defect.moreActions') }}
      </UButton>
    </div>

    <MoreActionsSheet
      v-if="moreOpen"
      :can-replace="me.can('robots:replace')"
      :can-close="me.can('defects:close')"
      :can-help="me.can('defects:claim')"
      :can-cargo="open && cargoAboard(defect) && me.can('defects:close')"
      :has-route="Boolean(place_)"
      @close="moreOpen = false"
      @replace="router.push({ name: 'replace', params: { id: defect.id } })"
      @close-defect="((moreOpen = false), dialogs?.open('close', defect))"
      @cargo="((moreOpen = false), dialogs?.removeCargo(defect))"
      @help="((moreOpen = false), (askingHelp = true))"
      @route="openRoute"
    />
    <DefectDialogs ref="dialogs" @changed="onChanged" />
    <ConfirmDialog
      v-if="askingHelp"
      :title="t('help.title')"
      :message="t('help.message', { robot: defect.robot.name })"
      :confirm-label="t('help.confirm')"
      :busy="action.busy.value"
      :error="action.error.value"
      @confirm="askHelp"
      @cancel="askingHelp = false"
    />
  </template>
</template>
