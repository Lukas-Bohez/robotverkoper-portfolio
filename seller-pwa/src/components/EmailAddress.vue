<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps<{ email: string }>()
const { t } = useI18n()
const copied = ref(false)

async function copy() {
  try {
    await navigator.clipboard.writeText(props.email)
    copied.value = true
  } catch {
    // The full address remains selectable when clipboard access is unavailable.
  }
}
</script>

<template>
  <span class="block min-w-0 max-w-full">
    <UPopover :content="{ align: 'start', collisionPadding: 16 }" @update:open="copied = false">
      <button
        type="button"
        class="block w-fit max-w-full truncate rounded-sm text-left underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
      >
        {{ email }}
      </button>
      <template #content>
        <div class="flex w-max max-w-[min(24rem,calc(100vw-2rem))] flex-col gap-3 p-3">
          <p class="wrap-anywhere text-small select-all" data-testid="full-email">{{ email }}</p>
          <UButton
            icon="i-lucide-copy"
            color="neutral"
            variant="outline"
            size="xs"
            class="self-start"
            data-testid="copy-email"
            @click="copy"
          >
            <span aria-live="polite">{{ copied ? t('common.copied') : t('common.copy') }}</span>
          </UButton>
        </div>
      </template>
    </UPopover>
  </span>
</template>
