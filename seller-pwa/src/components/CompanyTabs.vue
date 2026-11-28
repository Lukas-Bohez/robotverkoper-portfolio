<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { useMeStore } from '@/stores/me'

defineProps<{ companyId: string }>()
const { t } = useI18n()
const me = useMeStore()
</script>

<template>
  <nav :aria-label="t('companyTabs.label')" class="flex flex-wrap gap-2 border-b border-default pb-2">
    <UButton v-if="me.can('robots:read')" :to="{ name: 'company-robots', params: { id: companyId } }" variant="ghost" active-variant="soft" exact>{{ t('companyTabs.robots') }}</UButton>
    <UButton v-if="me.can('company-roles:manage')" :to="{ name: 'company-roles', params: { id: companyId } }" variant="ghost" active-variant="soft" exact>{{ t('companyTabs.roles') }}</UButton>
  </nav>
</template>
