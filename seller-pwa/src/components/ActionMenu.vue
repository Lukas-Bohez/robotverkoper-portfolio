<script setup lang="ts">
import { computed } from 'vue'
import { menuGroups, menuSize, type MenuAction } from '@/lib/actions'

/**
 * The ⋯ menu (three dots): what you can do with a row or a page, without a row of buttons on the screen. Only the
 * actions that apply are in it; with none, there is no button either. `label` says what the actions are for, because
 * three dots alone tell a screen reader nothing ("Acties voor Food Robot 2").
 */
const props = defineProps<{ actions: readonly MenuAction[]; label: string; testid?: string }>()

const groups = computed(() => menuGroups(props.actions))
const size = computed(() => menuSize(props.actions))
</script>

<template>
  <UDropdownMenu v-if="size > 0" :items="groups" :content="{ align: 'end' }">
    <UButton icon="i-lucide-ellipsis" color="neutral" variant="ghost" :aria-label="label" :data-testid="testid ?? 'action-menu'" />
  </UDropdownMenu>
</template>
