<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { emptyRow, MAX_ITEMS, type ItemRow } from '@/lib/dossier-form'

/** The list of what was lost: a line each with what it was, how many and what it was worth. Lines can be added and removed. */
defineProps<{ label: string; hint?: string }>()
const rows = defineModel<ItemRow[]>({ required: true })
const { t } = useI18n()

function add() {
  if (rows.value.length < MAX_ITEMS) rows.value = [...rows.value, emptyRow()]
}

function remove(index: number) {
  rows.value = rows.value.filter((_, i) => i !== index)
}
</script>

<template>
  <fieldset class="flex flex-col gap-3" data-testid="items-editor">
    <legend class="text-small font-medium">{{ label }}</legend>
    <p v-if="hint" class="text-caption text-muted">{{ hint }}</p>

    <div v-for="(row, index) in rows" :key="index" class="grid grid-cols-[1fr_5rem_7rem_auto] items-end gap-2 max-md:grid-cols-[1fr_5rem_auto]" data-testid="item-row">
      <UFormField :label="index === 0 ? t('dossier.new.itemDescription') : undefined" :name="`item-description-${index}`" class="max-md:col-span-3">
        <UInput v-model="row.description" :aria-label="t('dossier.new.itemDescription')" minlength="2" maxlength="200" class="w-full" data-testid="item-description" />
      </UFormField>
      <UFormField :label="index === 0 ? t('dossier.new.itemQuantity') : undefined" :name="`item-quantity-${index}`">
        <UInput v-model="row.quantity" :aria-label="t('dossier.new.itemQuantity')" type="number" min="1" max="9999" inputmode="numeric" class="w-full" data-testid="item-quantity" />
      </UFormField>
      <UFormField :label="index === 0 ? t('dossier.new.itemValue') : undefined" :name="`item-value-${index}`">
        <UInput v-model="row.value" :aria-label="t('dossier.new.itemValue')" inputmode="decimal" class="w-full" data-testid="item-value" />
      </UFormField>
      <UButton
        icon="i-lucide-trash-2"
        color="neutral"
        variant="ghost"
        :aria-label="t('dossier.new.removeItem', { n: index + 1 })"
        data-testid="item-remove"
        @click="remove(index)"
      />
    </div>

    <UButton
      icon="i-lucide-plus"
      color="neutral"
      variant="outline"
      size="sm"
      class="w-fit"
      :disabled="rows.length >= MAX_ITEMS"
      data-testid="item-add"
      @click="add"
    >
      {{ t('dossier.new.addItem') }}
    </UButton>
  </fieldset>
</template>
