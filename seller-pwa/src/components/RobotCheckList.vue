<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { checkSummary, MAX_CHECK_ITEMS, type CheckItem } from '@/lib/defects'

/**
 * "Wat is er nog in orde?": while replacing a robot the technician writes down, line by line, what was still fine and
 * what was not ("ijs gesmolten", "3 van de 4 pakketjes onbeschadigd"). Each line has a word and a choice (in orde / niet
 * in orde), shown with an icon next to the colour. The list stays with the defect, so a colleague can read it later.
 */
const model = defineModel<CheckItem[]>({ required: true })
const props = defineProps<{ example?: string }>()

const { t } = useI18n()
const text = ref('')
const ok = ref(false)

const summary = computed(() => checkSummary(model.value))
const full = computed(() => model.value.length >= MAX_CHECK_ITEMS)
const canAdd = computed(() => text.value.trim().length >= 2 && !full.value)

function add() {
  if (!canAdd.value) return
  model.value = [...model.value, { text: text.value.trim(), ok: ok.value }]
  text.value = ''
}

function remove(index: number) {
  model.value = model.value.filter((_, i) => i !== index)
}

function toggle(index: number) {
  model.value = model.value.map((item, i) => (i === index ? { ...item, ok: !item.ok } : item))
}
</script>

<template>
  <section class="flex flex-col gap-4 rounded-2xl border border-default bg-default p-4" data-testid="robot-check">
    <div class="flex flex-col gap-1">
      <h2 class="text-card font-semibold">{{ t('replace.check.title') }}</h2>
      <p class="text-caption text-muted">{{ t('replace.check.hint') }}</p>
    </div>

    <ul v-if="model.length" class="flex flex-col gap-2" data-testid="robot-check-list">
      <li v-for="(item, index) in model" :key="`${index}-${item.text}`" class="flex items-center gap-3 rounded-lg border border-default p-3" data-testid="robot-check-item">
        <UIcon
          :name="item.ok ? 'i-lucide-circle-check' : 'i-lucide-circle-x'"
          :class="['size-6 shrink-0', item.ok ? 'text-(--figma-success-text)' : 'text-(--figma-danger-text)']"
          aria-hidden="true"
        />
        <span class="flex-1 text-small">
          {{ item.text }}
          <span class="sr-only">{{ item.ok ? t('replace.check.fine') : t('replace.check.notFine') }}</span>
        </span>
        <UButton size="xs" color="neutral" variant="outline" :aria-label="t('replace.check.toggle', { text: item.text })" data-testid="robot-check-toggle" @click="toggle(index)">
          {{ item.ok ? t('replace.check.fine') : t('replace.check.notFine') }}
        </UButton>
        <UButton size="xs" color="neutral" variant="ghost" icon="i-lucide-x" :aria-label="t('replace.check.remove', { text: item.text })" data-testid="robot-check-remove" @click="remove(index)" />
      </li>
    </ul>
    <p v-if="model.length" class="text-caption text-muted" data-testid="robot-check-summary">
      {{ t('replace.check.summary', { fine: summary.fine, notFine: summary.notFine }) }}
    </p>

    <form class="flex flex-col gap-3" @submit.prevent="add">
      <UFormField :label="t('replace.check.what')" name="what">
        <UInput v-model="text" maxlength="120" class="w-full" size="xl" :placeholder="props.example ?? t('replace.check.example')" :disabled="full" data-testid="robot-check-text" />
      </UFormField>
      <div class="flex flex-wrap items-center gap-3">
        <div class="flex gap-2" role="group" :aria-label="t('replace.check.state')">
          <UButton size="sm" :color="ok ? 'success' : 'neutral'" :variant="ok ? 'subtle' : 'outline'" :aria-pressed="ok" data-testid="robot-check-ok" @click="ok = true">
            {{ t('replace.check.fine') }}
          </UButton>
          <UButton size="sm" :color="!ok ? 'error' : 'neutral'" :variant="!ok ? 'subtle' : 'outline'" :aria-pressed="!ok" data-testid="robot-check-notok" @click="ok = false">
            {{ t('replace.check.notFine') }}
          </UButton>
        </div>
        <UButton type="submit" color="neutral" variant="outline" size="sm" :disabled="!canAdd" data-testid="robot-check-add">
          {{ t('replace.check.add') }}
        </UButton>
      </div>
      <p v-if="full" class="text-caption text-muted" data-testid="robot-check-full">{{ t('replace.check.full', { n: MAX_CHECK_ITEMS }) }}</p>
    </form>
  </section>
</template>
