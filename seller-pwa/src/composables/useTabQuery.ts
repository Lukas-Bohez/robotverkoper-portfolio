import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'

/** An addressable tab that keeps the other filters in the URL and ignores unrecognised values. */
export function useTabQuery<T extends string>(choices: readonly T[], fallback: T) {
  const route = useRoute()
  const router = useRouter()

  return computed<T>({
    get() {
      return choices.find(choice => choice === route.query.tab) ?? fallback
    },
    set(tab) {
      if (route.query.tab === tab) return
      void router.push({ query: { ...route.query, tab: tab === fallback ? undefined : tab } })
    },
  })
}
