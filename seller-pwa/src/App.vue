<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import AppHeader from '@/components/AppHeader.vue'
import BottomNav from '@/components/BottomNav.vue'
import CallBanner from '@/components/CallBanner.vue'
import { useAuthStore } from '@/stores/auth'
import { useMeStore } from '@/stores/me'
import { useThemeStore } from '@/stores/theme'

const { t } = useI18n()
const auth = useAuthStore()
const me = useMeStore()
const theme = useThemeStore()
const content = ref<HTMLElement | null>(null)

function skipToContent() {
  content.value?.focus()
}

// The look of the app comes with the account: a phone and a computer show the same colour and mode
watch(
  () => auth.user,
  user => {
    if (user) void theme.load()
  },
  { immediate: true },
)

/** A technician gets the menu at the bottom of a phone and hears the calls; the administrator works on a computer */
const technician = computed(() => Boolean(auth.user) && me.isSeller && me.home === 'tasks')
</script>

<template>
  <UApp>
    <a
      href="#content"
      @click.prevent="skipToContent"
      class="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-default focus:p-2"
    >
      {{ t('app.skip') }}
    </a>
    <AppHeader />
    <CallBanner v-if="technician" />
    <!-- The page: 64 px at the sides on a computer, 16 px on a phone (the design of Figma) -->
    <main
      id="content"
      ref="content"
      tabindex="-1"
      :class="[
        ['companies', 'company-robots', 'company-roles'].includes(String($route.name)) ? 'max-w-[1600px]' : 'max-w-[1440px]',
        'mx-auto flex w-full flex-col gap-8 px-4 py-6 md:px-8 md:py-10 lg:px-16',
        technician ? 'pb-[calc(6rem+env(safe-area-inset-bottom))] md:pb-10' : '',
      ]"
    >
      <RouterView />
    </main>
    <BottomNav v-if="technician" />
  </UApp>
</template>
