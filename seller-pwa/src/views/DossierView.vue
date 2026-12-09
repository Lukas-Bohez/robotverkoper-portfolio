<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import type { Dossier, DossierStatus } from '@/api/types'
import DossierItemsEditor from '@/components/DossierItemsEditor.vue'
import DossierPaper from '@/components/DossierPaper.vue'
import RobotMap from '@/components/RobotMap.vue'
import PageTitle from '@/components/PageTitle.vue'
import SelectField from '@/components/SelectField.vue'
import { useDossierFiles } from '@/composables/useDossierFiles'
import { useAction } from '@/composables/useLoad'
import { useDossiersRealtime } from '@/composables/useRealtime'
import { buildDossierDocument, dossierStatusColor } from '@/lib/dossier-document'
import { itemsOf, mergeDossierDraft, rowsOf, type DossierDraft, type DraftChoices, type DraftField, type ItemRow } from '@/lib/dossier-form'
import { apiErrorMessage } from '@/lib/errors'
import { isOpenStatus } from '@/lib/status'
import { useDossiersStore } from '@/stores/dossiers'
import { useMeStore } from '@/stores/me'

/**
 * One dossier: what the insurance and the police ask for, as a document that can be downloaded (PDF and PNG), and the
 * place to write down what happened with what was lost. The dossier on the screen is the dossier in the files.
 */
const { t, locale } = useI18n()
const route = useRoute()
const backToDossiers = computed(() => {
  const { tab, q, year, incident } = route.query
  return { name: 'dossiers', query: { tab, q, year, incident } }
})
const me = useMeStore()
const dossiers = useDossiersStore()
const files = useDossierFiles()

const id = computed(() => String(route.params.id ?? ''))
const dossier = ref<Dossier | null>(null)
const editing = ref<Dossier | null>(null)
const notFound = ref(false)
const loading = ref(true)
const loadError = ref('')
let loadRequest = 0

const form = reactive({ status: 'OPEN' as DossierStatus, outcomeNote: '', place: '', policeReference: '', description: '' })
const rows = ref<ItemRow[]>([])
const saved = ref(false)
const savedStatus = ref<DossierStatus | null>(null)
const merged = ref(false)
const choices = ref<DraftChoices>({})
const edit = useAction()
const closing = useAction()
const writing = computed(() => edit.busy.value || closing.busy.value)
const outdated = computed(() => !!editing.value && !!dossier.value && editing.value.version < dossier.value.version)

function fieldsOf(from: Dossier) {
  return {
    status: from.status,
    outcomeNote: from.outcomeNote,
    place: from.place ?? '',
    policeReference: from.policeReference ?? '',
    description: from.description,
  }
}

function draftOf(from: Dossier): DossierDraft {
  return { ...fieldsOf(from), items: rowsOf(from.items) }
}

const currentDraft = computed<DossierDraft>(() => ({ ...form, items: rows.value }))
const latestDraft = computed(() => dossier.value ? draftOf(dossier.value) : null)
const reconciliation = computed(() => {
  if (!outdated.value || !editing.value || !latestDraft.value) return null
  return mergeDossierDraft(draftOf(editing.value), currentDraft.value, latestDraft.value, choices.value)
})
const canMerge = computed(() => reconciliation.value !== null
  && reconciliation.value.conflicts.every(field => choices.value[field]))
const fieldLabels: Record<DraftField, string> = {
  status: 'dossier.detail.status',
  outcomeNote: 'dossier.detail.outcomeNote',
  place: 'dossier.detail.place',
  policeReference: 'dossier.detail.policeReference',
  description: 'dossier.new.description',
  items: 'dossier.doc.lost',
}

function displayField(draft: DossierDraft, field: DraftField) {
  if (field === 'items') {
    return draft.items.map(row => [row.description, row.quantity, row.value].filter(Boolean).join(' · ')).join('\n')
      || t('dossier.detail.mergeEmpty')
  }
  if (field === 'status') return t(`dossier.status.${draft.status}`)
  return draft[field] || t('dossier.detail.mergeEmpty')
}

// Choices apply to the exact version the person compared.
watch(() => dossier.value?.version, () => { choices.value = {} }, { flush: 'sync' })

const dirty = computed(() => {
  const original = editing.value
  return !!original && (
    JSON.stringify(form) !== JSON.stringify(fieldsOf(original)) ||
    JSON.stringify(rows.value) !== JSON.stringify(rowsOf(original.items))
  )
})

function fill(from: Dossier) {
  editing.value = from
  Object.assign(form, fieldsOf(from))
  rows.value = rowsOf(from.items)
}

function accept(latest: Dossier) {
  if (latest.id !== id.value || (dossier.value && latest.version < dossier.value.version)) return
  dossier.value = latest
  if (!editing.value || (!dirty.value && !writing.value)) fill(latest)
}

async function refresh(showLoading = false) {
  const request = ++loadRequest
  const requestedId = id.value
  const current = () => request === loadRequest && requestedId === id.value
  if (showLoading) loading.value = true
  try {
    const result = await dossiers.find(requestedId)
    if (!current()) return
    notFound.value = result === null
    if (result) accept(result)
    loadError.value = ''
  } catch (error) {
    // A background refresh must preserve the open dossier and its draft.
    if (current() && !dossier.value) loadError.value = apiErrorMessage(error, t('dossier.detail.loadError'))
  } finally {
    if (current()) loading.value = false
  }
}

watch(id, () => {
  dossier.value = null
  editing.value = null
  notFound.value = false
  loadError.value = ''
  saved.value = false
  savedStatus.value = null
  merged.value = false
  edit.error.value = ''
  closing.error.value = ''
  void refresh(true)
}, { immediate: true })

useDossiersRealtime(refresh, id)

function loadLatest() {
  if (!dossier.value) return
  fill(dossier.value)
  saved.value = false
  merged.value = false
  edit.error.value = ''
  closing.error.value = ''
}

function mergeDraft() {
  const latest = dossier.value
  const resolved = reconciliation.value?.result
  if (!latest || !resolved || !canMerge.value || writing.value) return
  const { items, ...fields } = resolved
  editing.value = latest
  Object.assign(form, fields)
  rows.value = items
  edit.error.value = ''
  closing.error.value = ''
  saved.value = false
  merged.value = true
}

const doc = computed(() => (dossier.value ? buildDossierDocument(dossier.value, { t, locale: locale.value }) : null))
const incidentPoint = computed(() => {
  if (dossier.value?.kind !== 'THEFT' || dossier.value.locationConfirmed !== true) return null
  const coordinates = dossier.value.location?.geometry.coordinates
  if (coordinates?.[0] == null || coordinates[1] == null) return null
  return { longitude: coordinates[0], latitude: coordinates[1] }
})
const canEdit = computed(() => me.can('defects:report'))
const statuses = computed(() =>
  (['OPEN', 'RECOVERED', 'NOT_RECOVERED', 'CLOSED'] as DossierStatus[]).map(value => ({ value, label: t(`dossier.status.${value}`) })),
)

/** A stolen robot whose defect is still open is not replaced yet: the way to a replacement is right here */
const canReplace = computed(
  () =>
    dossier.value?.kind === 'THEFT' &&
    dossier.value.defect != null &&
    isOpenStatus(dossier.value.defect.status) &&
    me.can('robots:replace'),
)

async function save() {
  const current = editing.value
  if (!current || writing.value || outdated.value) return
  saved.value = false
  savedStatus.value = null
  const changed = await edit.run(
    () =>
      dossiers.update(current.id, {
        expectedVersion: current.version,
        status: form.status,
        outcomeNote: form.outcomeNote.trim(),
        place: form.place.trim(),
        policeReference: form.policeReference.trim(),
        description: form.description.trim(),
        items: itemsOf(rows.value),
      }),
    t('dossier.detail.saveError'),
  )
  if (current.id !== id.value) return
  if (changed) {
    accept(changed)
    if (dossier.value) fill(dossier.value)
    saved.value = true
    merged.value = false
  } else if (edit.code.value === 'dossier_changed') {
    await refresh()
  }
}

/**
 * The buttons at the top: close or reopen the dossier at once, without the form. Only the status changes; what was typed
 * in the form and not saved yet stays where it is.
 */
async function setStatus(status: DossierStatus, failure: string) {
  const current = editing.value
  if (!current || writing.value || outdated.value) return
  saved.value = false
  savedStatus.value = null
  const changed = await closing.run(() => dossiers.update(current.id, { status, expectedVersion: current.version }), failure)
  if (current.id !== id.value) return
  if (changed) {
    accept(changed)
    if (dirty.value) {
      editing.value = changed
      form.status = changed.status
    } else if (dossier.value) {
      fill(dossier.value)
    }
    savedStatus.value = changed.status
  } else if (closing.code.value === 'dossier_changed') {
    await refresh()
  }
}
const close = () => setStatus('CLOSED', t('dossier.closeError'))
const reopen = () => setStatus('OPEN', t('dossier.reopenError'))
</script>

<template>
  <div v-if="loading" class="flex flex-col gap-3" role="status" :aria-label="t('dossier.loading')" data-testid="dossier-loading">
    <USkeleton class="h-10 w-72" />
    <USkeleton class="h-64 w-full rounded-2xl" />
  </div>
  <div v-else-if="loadError" class="flex flex-col gap-3">
    <RouterLink :to="backToDossiers" class="w-fit text-small text-(--figma-primary-text)">← {{ t('dossier.back') }}</RouterLink>
    <UAlert
      color="error"
      variant="subtle"
      :title="t('dossier.detail.loadError')"
      :description="loadError === t('dossier.detail.loadError') ? undefined : loadError"
      data-testid="dossier-error"
    >
      <template #actions>
        <UButton data-testid="retry-dossier" @click="refresh(true)">{{ t('dossier.detail.retry') }}</UButton>
      </template>
    </UAlert>
  </div>
  <p v-else-if="notFound || !dossier || !doc" data-testid="dossier-not-found">{{ t('dossier.notFound') }}</p>
  <template v-else>
    <RouterLink :to="backToDossiers" class="text-small text-(--figma-primary-text)" data-testid="back">← {{ t('dossier.back') }}</RouterLink>

    <PageTitle
      :title="dossier.reference"
      :subtitle="t('dossier.detail.subtitle', { kind: t(`dossier.kind.${dossier.kind}`), robot: dossier.robotName, company: dossier.companyName })"
    >
      <template #badge>
        <UBadge :color="dossierStatusColor(dossier.status)" variant="subtle" data-testid="dossier-status">{{ t(`dossier.status.${dossier.status}`) }}</UBadge>
      </template>
      <template #actions>
        <UButton
          v-if="canEdit && dossier.status !== 'CLOSED'"
          icon="i-lucide-circle-check"
          color="neutral"
          variant="outline"
          :loading="closing.busy.value"
          :disabled="edit.busy.value || outdated"
          data-testid="close-dossier"
          @click="close"
        >
          {{ t('dossier.close') }}
        </UButton>
        <UButton
          v-if="canEdit && dossier.status === 'CLOSED'"
          icon="i-lucide-rotate-ccw"
          color="neutral"
          variant="outline"
          :loading="closing.busy.value"
          :disabled="edit.busy.value || outdated"
          data-testid="reopen-dossier"
          @click="reopen"
        >
          {{ t('dossier.reopen') }}
        </UButton>
        <UButton icon="i-lucide-file-text" :loading="files.busy.value" data-testid="download-pdf" @click="files.download(dossier, 'pdf')">
          {{ t('dossier.detail.downloadPdf') }}
        </UButton>
        <UButton icon="i-lucide-image" color="neutral" variant="outline" :loading="files.busy.value" data-testid="download-png" @click="files.download(dossier, 'png')">
          {{ t('dossier.detail.downloadPng') }}
        </UButton>
      </template>
    </PageTitle>

    <p class="text-caption text-muted" data-testid="download-hint">{{ t('dossier.detail.downloadHint') }}</p>
    <UAlert v-if="files.error.value" color="error" variant="subtle" :title="files.error.value" data-testid="download-error" />
    <UAlert v-if="closing.error.value" color="error" variant="subtle" :title="closing.error.value" data-testid="close-error" />
    <UAlert
      v-if="savedStatus === dossier.status"
      color="success"
      variant="subtle"
      :title="t('dossier.detail.statusSaved')"
      :description="dirty ? t('dossier.detail.unsavedDraft') : undefined"
      data-testid="dossier-status-saved"
    />

    <div class="flex flex-wrap gap-3 text-small" data-testid="dossier-links">
      <RouterLink v-if="dossier.defect && isOpenStatus(dossier.defect.status)" :to="{ name: 'defect', params: { id: dossier.defect.id } }" class="text-(--figma-primary-text)" data-testid="link-robot">
        {{ t('dossier.detail.robot') }}
      </RouterLink>
      <RouterLink v-if="dossier.defect && me.can('defects:read')" :to="{ name: 'defect', params: { id: dossier.defect.id } }" class="text-(--figma-primary-text)" data-testid="link-defect">
        {{ t('dossier.detail.defect') }}
      </RouterLink>
      <RouterLink v-if="canReplace && dossier.defect" :to="{ name: 'replace', params: { id: dossier.defect.id } }" class="font-medium text-(--figma-primary-text)" data-testid="link-replace">
        {{ t('dossier.detail.replace') }}
      </RouterLink>
      <span v-if="dossier.replacement" data-testid="replaced-by">{{ t('dossier.detail.replacedBy', { name: dossier.replacement.name }) }}</span>
    </div>

    <div class="grid gap-8 xl:grid-cols-[1fr_448px] xl:items-start">
      <section class="flex flex-col gap-3" data-testid="dossier-preview">
        <h2 class="text-card font-semibold">{{ t('dossier.detail.preview') }}</h2>
        <section v-if="incidentPoint" class="flex flex-col gap-3" data-testid="dossier-incident-map">
          <h2 class="text-card font-semibold">{{ t('incident.mapTitle') }}</h2>
          <p class="text-small text-muted">{{ dossier.place || dossier.location?.address }} · {{ new Date(dossier.occurredAt).toLocaleString(locale) }}</p>
          <RobotMap :point="incidentPoint" :label="t('incident.mapTitle')" />
          <RouterLink v-if="dossier.defect && isOpenStatus(dossier.defect.status)" :to="{ name: 'defect', params: { id: dossier.defect.id } }" class="text-small text-(--figma-primary-text)">{{ t('incident.robotPosition') }}</RouterLink>
        </section>

        <DossierPaper :doc="doc" />
      </section>

      <section v-if="canEdit" class="flex flex-col gap-4 rounded-2xl border border-default bg-default p-4 md:p-8" data-testid="dossier-edit">
        <h2 class="text-card font-semibold">{{ t('dossier.detail.editTitle') }}</h2>
        <UAlert
          v-if="outdated"
          color="warning"
          variant="subtle"
          :title="t('dossier.detail.changedTitle')"
          :description="t(reconciliation?.conflicts.length ? 'dossier.detail.mergeChoose' : 'dossier.detail.mergeHint')"
          data-testid="dossier-changed"
        />
        <div v-if="reconciliation?.conflicts.length && latestDraft" class="flex flex-col gap-3" data-testid="dossier-conflicting-fields">
          <fieldset v-for="field in reconciliation.conflicts" :key="field" class="flex min-w-0 flex-col gap-2 rounded-xl border border-default p-3" :data-testid="`dossier-conflict-${field}`">
            <legend class="px-1 text-small font-medium">{{ t(fieldLabels[field]) }}</legend>
            <label v-for="source in (['draft', 'latest'] as const)" :key="source" class="flex cursor-pointer items-start gap-2 rounded-xl border border-default p-3 has-checked:border-primary has-checked:bg-primary/10">
              <input v-model="choices[field]" type="radio" :name="`dossier-version-${field}`" :value="source" class="mt-1 size-4 shrink-0 accent-primary">
              <span class="min-w-0">
                <span class="block text-small font-medium">{{ t(source === 'draft' ? 'dossier.detail.mergeMine' : 'dossier.detail.mergeLatest') }}</span>
                <span class="block wrap-anywhere whitespace-pre-wrap text-small text-muted">{{ displayField(source === 'draft' ? currentDraft : latestDraft, field) }}</span>
              </span>
            </label>
          </fieldset>
        </div>
        <div v-if="outdated" class="flex flex-wrap gap-2">
          <UButton :disabled="writing || !canMerge" data-testid="dossier-merge-draft" @click="mergeDraft">
            {{ t('dossier.detail.mergeDraft') }}
          </UButton>
          <UButton color="neutral" variant="outline" :disabled="writing" data-testid="dossier-load-latest" @click="loadLatest">
            {{ t('dossier.detail.loadLatest') }}
          </UButton>
        </div>
        <UAlert
          v-if="merged && !outdated && !saved"
          color="success"
          variant="subtle"
          :title="t('dossier.detail.mergedTitle')"
          :description="t('dossier.detail.mergedHint')"
          data-testid="dossier-merged"
        />
        <form @submit.prevent="save">
          <fieldset class="flex min-w-0 flex-col gap-4" :disabled="edit.busy.value">
            <SelectField v-model="form.status" :label="t('dossier.detail.status')" :options="statuses" data-testid="edit-status" />
            <UFormField :label="t('dossier.detail.outcomeNote')" :help="t('dossier.detail.outcomeHint')" name="outcomeNote">
              <UTextarea v-model="form.outcomeNote" :rows="3" maxlength="1000" class="w-full" data-testid="edit-outcome" />
            </UFormField>
            <UFormField :label="t('dossier.new.description')" name="description">
              <UTextarea v-model="form.description" :rows="3" maxlength="2000" class="w-full" data-testid="edit-description" />
            </UFormField>
            <UFormField :label="t('dossier.detail.place')" name="place">
              <UInput v-model="form.place" maxlength="200" class="w-full" data-testid="edit-place" />
            </UFormField>
            <UFormField :label="t('dossier.detail.policeReference')" :help="t('dossier.new.policeHint')" name="policeReference">
              <UInput v-model="form.policeReference" maxlength="60" class="w-full" data-testid="edit-police" />
            </UFormField>
            <DossierItemsEditor v-model="rows" :label="t('dossier.doc.lost')" />
            <UAlert v-if="edit.error.value" color="error" variant="subtle" :title="edit.error.value" data-testid="edit-error" />
            <UAlert v-if="saved && !outdated && !dirty" color="success" variant="subtle" :title="t('dossier.detail.saved')" data-testid="edit-saved" />
            <UButton type="submit" class="w-fit justify-center" :loading="edit.busy.value" :disabled="closing.busy.value || outdated" data-testid="edit-save">{{ t('dossier.detail.save') }}</UButton>
          </fieldset>
        </form>
      </section>
    </div>
  </template>
</template>
