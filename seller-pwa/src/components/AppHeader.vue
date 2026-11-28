<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import LanguageSheet from '@/components/LanguageSheet.vue'
import BrandColourDialog from '@/components/BrandColourDialog.vue'
import EmailAddress from '@/components/EmailAddress.vue'
import { useLanguage } from '@/composables/useLanguage'
import type { Language } from '@/i18n'
import { useAuthStore } from '@/stores/auth'
import { useMeStore } from '@/stores/me'
import { useThemeStore } from '@/stores/theme'

const { t } = useI18n()
const router = useRouter()
const auth = useAuthStore()
const me = useMeStore()
const { language, languages, setLanguage } = useLanguage()
const menuOpen = ref(false)
const header = ref<HTMLElement | null>(null)
watch(() => router.currentRoute.value.fullPath, () => { menuOpen.value = false })

async function closeMenu(event: KeyboardEvent) {
  if (!menuOpen.value) return
  event.stopPropagation()
  menuOpen.value = false
  await nextTick()
  header.value?.querySelector<HTMLElement>('[aria-controls="main-menu"]')?.focus()
}
const sheetOpen = ref(false)
/** The colour and the mode of this panel: kept with the login, so every device shows the same */
const theme = useThemeStore()
const brandOpen = ref(false)

async function pickBrand(colour: string | null) {
  try {
    await theme.save({ colour })
    brandOpen.value = false
  } catch {
    // The message is in the store and shows up in the dialog
  }
}

async function pickMode(mode: 'system' | 'light' | 'dark') {
  try {
    await theme.save({ mode })
  } catch {
    // Same: the dialog stays open with the error
  }
}

const links = computed(() => {
  const all: { name: string; label: string; show: boolean }[] = [
    { name: 'companies', label: t('app.companies'), show: me.can('companies:read') },
    { name: 'defects', label: t('app.defects'), show: me.can('defects:read') },
    { name: 'dossiers', label: t('app.dossiers'), show: me.can('defects:read') },
    { name: 'team', label: t('app.team'), show: me.can('accounts:manage') },
    // A technician starts at the dashboard; an administrator has the companies instead
    { name: 'tasks', label: t('app.tasks'), show: me.home === 'tasks' },
  ]
  return auth.user ? all.filter(link => link.show) : []
})

async function logout() {
  menuOpen.value = false
  await auth.logout()
  await router.push({ name: 'login' })
}

async function pick(code: Language) {
  await setLanguage(code)
}
</script>

<template>
  <!-- The header of the design: 72 px high, the brand on the left and the menu on the right. The languages are only for
       someone who is logged in (the login page stays quiet). -->
  <header ref="header" class="relative border-b border-default bg-default" @keydown.esc="closeMenu">
    <div class="mx-auto flex h-18 w-full max-w-[1440px] items-center justify-between gap-2 px-4 md:px-8 xl:gap-4 lg:px-16">
      <RouterLink :to="{ name: 'home' }" class="flex min-w-0 items-center gap-2" data-testid="brand">
        <span class="size-8 shrink-0 rounded-full bg-primary" aria-hidden="true" />
        <span class="flex min-w-0 flex-col">
          <span class="wrap-anywhere text-body leading-5">{{ t('app.title') }}</span>
          <span class="hidden text-caption text-muted xl:block">{{ t('app.tagline') }}</span>
        </span>
      </RouterLink>

      <!-- On a phone: the colour, the language and the menu as small buttons -->
      <div v-if="auth.user" class="flex shrink-0 gap-2 xl:hidden">
        <UButton color="neutral" variant="outline" size="sm" :aria-label="t('brand.panelTitle')" data-testid="brand-open" @click="brandOpen = true">
          <span class="size-4 rounded-full" :style="{ backgroundColor: theme.colour ?? 'var(--figma-primary)' }" aria-hidden="true" />
        </UButton>
        <UButton color="neutral" variant="outline" size="sm" :aria-label="t('app.language')" data-testid="language-open" @click="sheetOpen = true">
          {{ language.toUpperCase() }}
        </UButton>
        <UButton
          color="neutral"
          variant="outline"
          size="sm"
          :aria-expanded="menuOpen"
          :aria-label="t('app.menu')"
          icon="i-lucide-menu"
          aria-controls="main-menu"
          data-testid="menu-toggle"
          @click="menuOpen = !menuOpen"
        />
      </div>

      <nav
        id="main-menu"
        :aria-label="t('app.menu')"
        :class="[
          menuOpen ? 'flex' : 'hidden',
          'absolute left-0 right-0 top-full z-40 min-w-0 flex-col gap-4 border-b border-default max-h-[calc(100dvh-4.5rem)] overflow-y-auto bg-default p-4 xl:static xl:flex xl:max-h-none xl:flex-row xl:items-center xl:gap-4 xl:overflow-visible xl:border-0 xl:p-0',
        ]"
      >
        <template v-if="auth.user">
          <RouterLink
            v-for="link in links"
            :key="link.name"
            :to="{ name: link.name }"
            class="text-small text-muted hover:text-default"
            active-class="!text-(--figma-primary-text)"
            data-testid="nav-link"
            @click="menuOpen = false"
          >
            {{ link.label }}
          </RouterLink>

          <!-- On a computer: the four languages as chips next to the menu -->
          <div class="hidden shrink-0 gap-1 xl:flex" role="group" :aria-label="t('app.language')" data-testid="language-chips">
            <button
              v-for="code in languages"
              :key="code"
              type="button"
              :aria-pressed="language === code"
              :data-testid="`language-${code}`"
              :class="[
                'rounded-full px-2 py-1 text-caption',
                language === code ? 'bg-(--figma-primary-soft) text-(--figma-primary-text)' : 'bg-elevated text-muted hover:text-default',
              ]"
              @click="pick(code)"
            >
              {{ code.toUpperCase() }}
            </button>
          </div>

          <EmailAddress v-if="auth.email" :email="auth.email" class="w-fit rounded-md bg-elevated px-2 py-1 text-caption text-muted xl:max-w-40" data-testid="user-email" />
          <UButton size="sm" color="neutral" variant="outline" class="hidden xl:inline-flex" :aria-label="t('brand.panelTitle')" data-testid="brand-open-desktop" @click="brandOpen = true">
            <span class="size-4 rounded-full" :style="{ backgroundColor: theme.colour ?? 'var(--figma-primary)' }" aria-hidden="true" />
          </UButton>
          <UButton size="sm" color="neutral" variant="outline" class="w-fit" data-testid="logout" @click="logout">
            {{ t('app.logout') }}
          </UButton>
        </template>
      </nav>
    </div>

    <LanguageSheet v-if="sheetOpen" @close="sheetOpen = false" />
    <BrandColourDialog
      v-if="brandOpen"
      :title="t('brand.panelTitle')"
      :intro="t('brand.panelIntro')"
      :current="theme.colour"
      :mode="theme.mode"
      show-mode
      :busy="theme.busy"
      :error="theme.error ? t('brand.error') : undefined"
      @close="brandOpen = false"
      @pick="pickBrand"
      @mode="pickMode"
    />
  </header>
</template>
