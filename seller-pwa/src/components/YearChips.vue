<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

/**
 * The filter per year (chips of the design): this year is shown at once; a year that is archived (older than a year)
 * is loaded when chosen, and "Archief" shows everything that is archived. An archived year is never lost, it only
 * loads a little slower. The field is called `cold` because the API calls it that (`includeCold`).
 *
 * "Archief" only holds what no year chip shows: everything before the oldest chip (`before`), so a defect of this
 * year is never in two places.
 */
export interface YearFilter {
  year: number | null
  /** Include what is in cold storage */
  cold: boolean
  /** Only what is older than the start of this year (the archive chip: what no year chip shows) */
  before?: number | null
}

const props = defineProps<{ years: number[]; now?: Date }>()
const model = defineModel<YearFilter>({ required: true })

const { t } = useI18n()
const thisYear = computed(() => (props.now ?? new Date()).getFullYear())
const olderYears = computed(() => props.years.filter(year => year !== thisYear.value))
/** The oldest year that has a chip: the archive starts before it */
const oldestYear = computed(() => Math.min(thisYear.value, ...olderYears.value))

function isActive(year: number | null, cold: boolean): boolean {
  const before = year === null ? oldestYear.value : null
  return model.value.year === year && model.value.cold === cold && (model.value.before ?? null) === before
}
</script>

<template>
  <div class="flex flex-wrap gap-2" role="group" :aria-label="t('years.label')" data-testid="year-chips">
    <UButton
      size="sm"
      :color="isActive(thisYear, false) ? 'primary' : 'neutral'"
      :variant="isActive(thisYear, false) ? 'subtle' : 'outline'"
      class="rounded-full"
      :aria-pressed="isActive(thisYear, false)"
      data-testid="year-current"
      @click="model = { year: thisYear, cold: false, before: null }"
    >
      {{ thisYear }}
    </UButton>
    <UButton
      v-for="year in olderYears"
      :key="year"
      size="sm"
      :color="isActive(year, true) ? 'primary' : 'neutral'"
      :variant="isActive(year, true) ? 'subtle' : 'outline'"
      class="rounded-full"
      :aria-pressed="isActive(year, true)"
      :data-testid="`year-${year}`"
      @click="model = { year, cold: true, before: null }"
    >
      {{ year }}
    </UButton>
    <UButton
      size="sm"
      :color="isActive(null, true) ? 'primary' : 'neutral'"
      :variant="isActive(null, true) ? 'subtle' : 'outline'"
      class="rounded-full"
      :aria-pressed="isActive(null, true)"
      data-testid="year-cold"
      @click="model = { year: null, cold: true, before: oldestYear }"
    >
      {{ t('years.cold') }}
    </UButton>
  </div>
</template>
