<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import AppDialog from '@/components/AppDialog.vue'
import {
  BRAND_COLOURS,
  BRAND_PRESETS,
  brandVars,
  COLOR_MODES,
  isHexColour,
  onColour,
  type ColorMode,
} from '@/lib/brand'

/**
 * Picking a brand colour: the six colours of the design or any other `#rrggbb`, with a preview of how a badge and a
 * button look in it. The dialog only says what was chosen; the screen that opened it saves it (at the platform for a
 * company, in the account for our own panel). For the panel it also offers light, dark or the mode of the device.
 */
const props = defineProps<{
  title: string
  intro: string
  current: string | null
  /** The mode of the panel: only shown when this dialog changes the look of the app itself */
  mode?: ColorMode
  showMode?: boolean
  busy?: boolean
  error?: string
}>()
const emit = defineEmits<{
  close: []
  pick: [colour: string | null]
  mode: [mode: ColorMode]
}>()

const { t } = useI18n()
const choice = ref<string | null>(props.current)
const custom = ref(
  props.current && !BRAND_COLOURS.includes(props.current) ? props.current : '',
)
const invalid = computed(() => custom.value.trim() !== '' && !isHexColour(custom.value))
const preview = computed(() => {
  const colour = choice.value
  return colour ? [
    { mode: 'light', ...brandVars(colour) },
    { mode: 'dark', ...brandVars(colour, true) },
  ] : []
})

function choose(colour: string) {
  choice.value = colour.toLowerCase()
  custom.value = ''
}

/** Is this the colour that is chosen now? (both are lowercase, so the comparison is safe) */
function isChosen(colour: string): boolean {
  return choice.value === colour.toLowerCase()
}

/** A typed colour counts at once when it is complete */
function useCustom() {
  if (isHexColour(custom.value)) choice.value = custom.value.trim().toLowerCase()
}

/** The colour picker of the system: the hex field follows it, so both show the same colour */
function pickFromPicker(event: Event) {
  const value = (event.target as HTMLInputElement).value
  if (!isHexColour(value)) return
  choice.value = value.toLowerCase()
  custom.value = value.toLowerCase()
}

function clear() {
  choice.value = null
  custom.value = ''
}
</script>

<template>
  <AppDialog :title="title" :description="intro" testid="brand-colour" wide @close="emit('close')">
    <div class="flex flex-col gap-6">
      <fieldset v-if="showMode" class="flex flex-col gap-3">
        <legend class="text-small font-medium text-highlighted">{{ t('brand.mode.title') }}</legend>
        <div class="flex flex-wrap gap-2">
          <button
            v-for="option in COLOR_MODES"
            :key="option"
            type="button"
            class="rounded-lg border px-4 py-2 text-small"
            :class="mode === option ? 'border-(--figma-primary) bg-(--figma-primary-soft) text-(--figma-primary-text)' : 'border-default text-muted hover:text-default'"
            :aria-pressed="mode === option"
            :data-testid="`brand-mode-${option}`"
            @click="emit('mode', option)"
          >
            {{ t(`brand.mode.${option}`) }}
          </button>
        </div>
        <p class="text-caption text-muted">{{ t('brand.mode.hint') }}</p>
      </fieldset>

      <fieldset class="flex flex-col gap-3">
        <legend class="text-small font-medium text-highlighted">{{ t('brand.choose') }}</legend>
        <div class="grid grid-cols-6 gap-1 sm:gap-2">
          <button
            v-for="preset in BRAND_PRESETS"
            :key="preset.key"
            type="button"
            class="flex flex-col items-center gap-1 rounded-lg px-1 py-2 hover:bg-elevated"
            :class="isChosen(preset.hex) ? 'bg-elevated' : ''"
            :aria-pressed="isChosen(preset.hex)"
            :aria-label="t(`brand.colours.${preset.key}`)"
            :title="t(`brand.colours.${preset.key}`)"
            :data-testid="`brand-${preset.key}`"
            @click="choose(preset.hex)"
          >
            <span
              class="flex size-8 items-center justify-center rounded-full ring-2 ring-offset-2 ring-offset-default"
              :class="isChosen(preset.hex) ? 'ring-(--figma-primary)' : 'ring-transparent'"
              :style="{ backgroundColor: preset.hex }"
            >
              <span v-if="isChosen(preset.hex)" class="text-caption font-semibold" :style="{ color: onColour(preset.hex) }">✓</span>
            </span>
            <span class="w-full truncate text-center text-caption text-muted">{{ t(`brand.colours.${preset.key}`) }}</span>
          </button>
        </div>
      </fieldset>

      <div class="flex flex-wrap items-end gap-3">
        <UFormField class="min-w-48 flex-1" :label="t('brand.custom')" :error="invalid ? t('brand.invalid') : undefined">
          <UInput v-model="custom" placeholder="#4f46e5" maxlength="7" class="w-full" size="xl" data-testid="brand-hex" @blur="useCustom" @keyup.enter="useCustom" />
        </UFormField>
        <!-- A real colour picker: pick a colour with the picker of the system instead of typing a hex code -->
        <label class="flex flex-col gap-1">
          <span class="text-caption text-muted">{{ t('brand.picker') }}</span>
          <input
            type="color"
            class="h-11 w-16 cursor-pointer rounded-lg border border-default bg-default p-1"
            :value="choice ?? '#4f46e5'"
            data-testid="brand-picker"
            :aria-label="t('brand.picker')"
            @input="pickFromPicker"
          >
        </label>
        <UButton color="neutral" variant="outline" data-testid="brand-default" @click="clear">{{ t('brand.default') }}</UButton>
      </div>

      <div v-if="preview.length" class="flex flex-col gap-2" data-testid="brand-preview">
        <p class="text-caption text-muted">{{ t('brand.preview') }}</p>
        <div class="grid gap-2 sm:grid-cols-2">
          <div v-for="sample in preview" :key="sample.mode" :data-testid="'brand-preview-' + sample.mode"
            class="flex flex-wrap items-center gap-2 rounded-xl border border-default p-3"
            :class="sample.mode === 'dark' ? 'bg-slate-900 text-white' : 'bg-white text-slate-900'">
            <p class="w-full text-caption">{{ t(`brand.mode.${sample.mode}`) }} · {{ choice?.toUpperCase() }}</p>
            <span class="rounded-lg px-3 py-2 text-small font-medium" :style="{ backgroundColor: sample.primary, color: sample.onPrimary }">{{ t('brand.previewButton') }}</span>
            <span class="rounded-md px-2 py-1 text-caption" :style="{ backgroundColor: sample.soft, color: sample.text }">{{ t('brand.previewBadge') }}</span>
          </div>
        </div>
      </div>

      <UAlert v-if="error" color="error" variant="subtle" :title="error" data-testid="brand-error" />

      <div class="flex flex-wrap gap-4">
        <UButton :loading="busy" :disabled="invalid || (!choice && !current)" data-testid="brand-save" @click="emit('pick', choice)">{{ t('common.save') }}</UButton>
        <UButton color="neutral" variant="outline" data-testid="brand-cancel" @click="emit('close')">{{ t('common.cancel') }}</UButton>
      </div>
    </div>
  </AppDialog>
</template>
