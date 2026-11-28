<script setup lang="ts">
import { computed, reactive } from 'vue'
import { useI18n } from 'vue-i18n'
import { LANGUAGES, type CompanyRole } from '@/api/types'
import AppDialog from '@/components/AppDialog.vue'
import { useAction } from '@/composables/useLoad'
import { namesOf, namesToSend } from '@/lib/roles'
import { useCompanyRolesStore } from '@/stores/companyRoles'

/**
 * A role of a company, after it exists: its name in every language. A role is made with the languages you know, and this
 * is where a missing translation is added later or an existing one is changed or cleared. Dutch is the name of the role
 * itself; the other languages are what the company sees when it works in English, French or German (`localizedName` in
 * the API falls back to English for a language that is empty).
 */
const props = defineProps<{ companyId: string; role: CompanyRole }>()
const emit = defineEmits<{ close: []; saved: [] }>()

const { t } = useI18n()
const store = useCompanyRolesStore()
const { busy, error, run } = useAction()
const names = reactive(namesOf(props.role))
const languages = LANGUAGES
const canSave = computed(() => names.nl.trim().length >= 2 && !busy.value)

async function save() {
  const done = await run(
    () =>
      store.update(props.companyId, props.role.id, {
        name: names.nl.trim(),
        names: namesToSend(names),
      }),
    t('roles.names.error'),
  )
  if (done) emit('saved')
}
</script>

<template>
  <AppDialog
    :title="t('roles.names.title', { name: role.name })"
    testid="role-names"
    wide
    @close="emit('close')"
  >
    <form class="flex flex-col gap-6" @submit.prevent="save">
      <p class="text-small text-muted">{{ t('roles.names.intro') }}</p>
      <fieldset class="flex flex-col gap-4">
        <legend class="mb-2 text-small font-semibold">{{ t('roles.names.perLanguage') }}</legend>
        <UFormField
          v-for="code in languages"
          :key="code"
          :label="t(`roles.names.lang.${code}`)"
          :help="code === 'nl' ? t('roles.names.nlHint') : t('roles.names.hint')"
        >
          <UInput
            v-model="names[code]"
            maxlength="40"
            class="w-full"
            size="xl"
            :data-testid="`role-name-${code}`"
          />
        </UFormField>
      </fieldset>
      <UAlert
        color="primary"
        variant="subtle"
        :title="t('roles.names.fallback')"
        data-testid="role-names-fallback"
      />
      <UAlert
        v-if="error"
        color="error"
        variant="subtle"
        :title="error"
        data-testid="role-names-error"
      />
      <div class="flex flex-wrap gap-4">
        <UButton type="submit" :loading="busy" :disabled="!canSave" data-testid="role-names-submit">
          {{ t('common.save') }}
        </UButton>
        <UButton
          color="neutral"
          variant="outline"
          data-testid="role-names-cancel"
          @click="emit('close')"
        >
          {{ t('common.cancel') }}
        </UButton>
      </div>
    </form>
  </AppDialog>
</template>
