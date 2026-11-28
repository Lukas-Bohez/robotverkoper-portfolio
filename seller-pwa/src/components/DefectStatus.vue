<script setup lang="ts">
import type { Defect } from '@/api/types'
import StatusBadge from '@/components/StatusBadge.vue'
import { isOpenStatus } from '@/lib/status'

/**
 * The status of a defect in a list. A robot with an open defect is defective, and that is the first thing the list
 * says: the badge "Defect". How far the work is ("Toegewezen", "Technieker onderweg") comes after it, in smaller
 * words. Without this a defect on its way read like a robot on its way ("onderweg"). A defect that is done shows how it
 * ended (hersteld, vervangen).
 */
defineProps<{ defect: Pick<Defect, 'status'> & Partial<Pick<Defect, 'callRequestedAt'>> }>()
</script>

<template>
  <span class="inline-flex flex-wrap items-center gap-2" data-testid="defect-status">
    <template v-if="isOpenStatus(defect.status)">
      <StatusBadge kind="robot" value="DEFECT" />
      <StatusBadge v-if="defect.status !== 'OPEN'" kind="defect" :value="defect.status" />
      <!-- A technician was called and has not left yet: say so everywhere the status is shown -->
      <UBadge v-if="defect.callRequestedAt && ['OPEN', 'ASSIGNED'].includes(defect.status)" color="warning" variant="subtle" icon="i-lucide-phone-call" data-testid="defect-called">
        {{ $t('defects.states.called') }}
      </UBadge>
    </template>
    <StatusBadge v-else kind="defect" :value="defect.status" />
  </span>
</template>
