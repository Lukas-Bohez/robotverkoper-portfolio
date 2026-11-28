import { ref } from 'vue'
import { defineStore } from 'pinia'
import type { ColorMode as ApiColorMode } from '@/api/types'
import useGraphql from '@/composables/useGraphql'
import {
  MY_PREFERENCES,
  SAVE_MY_PREFERENCES,
  type PreferencesInput,
} from '@/graphql/preferences.query'
import {
  applyBrand,
  applyMode,
  rememberBrand,
  rememberMode,
  savedBrand,
  savedMode,
  type ColorMode,
} from '@/lib/brand'

/**
 * The look of the app: the colour of the panel and light or dark screens. It belongs to the login, so a seller finds
 * the same look on a computer and on a phone; this browser keeps a copy so the first screen is already right before the
 * API answers.
 */
export const useThemeStore = defineStore('theme', () => {
  const { apolloClient } = useGraphql()
  const colour = ref<string | null>(savedBrand())
  const mode = ref<ColorMode>(savedMode())
  const busy = ref(false)
  const error = ref('')

  /** Puts the current choice on the page, without asking anything */
  function apply(): void {
    applyMode(mode.value)
    applyBrand(colour.value)
  }

  const asMode = (value: ApiColorMode): ColorMode => value.toLowerCase() as ColorMode

  /** What this person chose on another device (a phone sets it, the computer follows) */
  async function load(): Promise<void> {
    try {
      const { data } = await apolloClient.query({
        query: MY_PREFERENCES,
        fetchPolicy: 'network-only',
      })
      if (!data) return
      colour.value = data.myPreferences.brandColor ?? null
      mode.value = asMode(data.myPreferences.colorMode)
      rememberBrand(colour.value)
      rememberMode(mode.value)
      apply()
    } catch {
      // No API (offline): the colours of this device stay as they are
    }
  }

  /**
   * A new colour or mode: the screen reacts at once, and the choice goes to the account so the other devices follow.
   * `colour: null` gives the colours of the design back.
   */
  async function save(next: { colour?: string | null; mode?: ColorMode }): Promise<void> {
    if (next.colour !== undefined) {
      colour.value = next.colour
      rememberBrand(next.colour)
    }
    if (next.mode !== undefined) {
      mode.value = next.mode
      rememberMode(next.mode)
    }
    apply()
    const input: PreferencesInput = {}
    if (next.colour !== undefined) input.brandColor = next.colour
    if (next.mode !== undefined) input.colorMode = next.mode.toUpperCase() as ApiColorMode
    busy.value = true
    error.value = ''
    try {
      await apolloClient.mutate({ mutation: SAVE_MY_PREFERENCES, variables: { input } })
    } catch {
      error.value = 'save'
      throw new Error('The look could not be saved')
    } finally {
      busy.value = false
    }
  }

  return { colour, mode, busy, error, apply, load, save }
})
