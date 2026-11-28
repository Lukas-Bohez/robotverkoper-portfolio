<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { LANGUAGES, type RolePreset } from '@/api/types'
import AppDialog from '@/components/AppDialog.vue'
import { useAction } from '@/composables/useLoad'
import { permissionKey } from '@/lib/format'
import { namesOf, namesToSend } from '@/lib/roles'
import { useCompanyRolesStore } from '@/stores/companyRoles'

/**
 * Screen 15: a preset, made from scratch or changed afterwards. A preset is a role with a name in every language and the
 * rights it holds; applying it gives a company its own copy. `preset` is null when a new one is made.
 */
const props = defineProps<{ preset: RolePreset | null }>()
const emit = defineEmits<{ close: []; saved: [name: string] }>()

const { t, te } = useI18n()
const store = useCompanyRolesStore()
const { busy, error, run } = useAction()

// Prefill from `names` only: a preset has no separate Dutch name of its own, so a language that is missing stays empty
// instead of being filled with the name in the language of the interface (`preset.name` follows the UI language).
const names = reactive(namesOf({ name: '', names: props.preset?.names ?? null }))
const rights = ref<string[]>([...(props.preset?.permissions ?? [])])
const languages = LANGUAGES
const editing = props.preset !== null
const title = computed(() =>
  props.preset
    ? t('presets.form.editTitle', { name: props.preset.name })
    : t('presets.form.newTitle'),
)

/** The rights grouped per area (robots, orders, ...), the way the table of rights shows them */
const groups = computed(() => {
  const byArea = new Map<string, string[]>()
  for (const key of store.permissions) {
    const area = key.split(':')[0] ?? key
    byArea.set(area, [...(byArea.get(area) ?? []), key])
  }
  return [...byArea].map(([area, keys]) => ({ area, keys }))
})

const rightLabel = (key: string) =>
  te(`permissions.${permissionKey(key)}`) ? t(`permissions.${permissionKey(key)}`) : key
const groupLabel = (area: string) => (te(`permissionGroups.${area}`) ? t(`permissionGroups.${area}`) : area)
const canSave = computed(() => languages.some(code => names[code].trim() !== '') && !busy.value)

function toggle(key: string) {
  rights.value = rights.value.includes(key)
    ? rights.value.filter(item => item !== key)
    : [...rights.value, key]
}

async function save() {
  const payload = { names: namesToSend(names), permissions: rights.value }
  const done = await run(
    () => (props.preset ? store.updatePreset(props.preset.id, payload) : store.createPreset(payload)),
    t('presets.form.error'),
  )
  if (done) emit('saved', done.name)
}
</script>

<template>
  <AppDialog :title="title" :description="t('presets.form.intro')" testid="preset-edit" wide @close="emit('close')">
    <form class="flex flex-col gap-6" @submit.prevent="save">
      <fieldset class="flex flex-col gap-4">
        <legend class="mb-2 text-small font-semibold">{{ t('presets.form.namePerLanguage') }}</legend>
        <UFormField
          v-for="code in languages"
          :key="code"
          :label="t(`presets.form.name.${code}`)"
          :help="code === 'nl' ? t('presets.form.nlHint') : t('presets.form.hint')"
        >
          <UInput v-model="names[code]" maxlength="40" class="w-full" size="xl" :data-testid="`preset-name-${code}`" />
        </UFormField>
      </fieldset>

      <fieldset class="flex flex-col gap-3">
        <legend class="mb-2 text-small font-semibold">{{ t('presets.form.rights') }}</legend>
        <p class="text-small text-muted">{{ t('presets.form.rightsHint', { n: rights.length }) }}</p>
        <div v-for="group in groups" :key="group.area" class="flex flex-col gap-2">
          <h3 class="text-caption font-semibold uppercase text-muted">{{ groupLabel(group.area) }}</h3>
          <div class="grid gap-2 md:grid-cols-2">
            <UCheckbox
              v-for="key in group.keys"
              :key="key"
              :model-value="rights.includes(key)"
              :label="rightLabel(key)"
              :data-testid="`preset-right-${key}`"
              @update:model-value="toggle(key)"
            />
          </div>
        </div>
      </fieldset>

      <UAlert v-if="error" color="error" variant="subtle" :title="error" data-testid="preset-form-error" />
      <div class="flex flex-wrap gap-4">
        <UButton type="submit" :loading="busy" :disabled="!canSave" data-testid="preset-form-save">
          {{ editing ? t('common.save') : t('presets.form.create') }}
        </UButton>
        <UButton color="neutral" variant="outline" data-testid="preset-form-cancel" @click="emit('close')">
          {{ t('common.cancel') }}
        </UButton>
      </div>
    </form>
  </AppDialog>
</template>
