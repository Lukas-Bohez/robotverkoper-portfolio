import { useI18n } from 'vue-i18n'
import { problemTextKey } from '@/lib/problems'

/** What to show of a defect (or a call for a technician) as its summary: the words of our language for a problem that the
 * robot reported itself, else the words that were written */
export function useDefectText() {
  const { t } = useI18n()
  return (defect: { summary: string; problemCode?: string | null }): string => {
    const key = problemTextKey(defect.problemCode)
    return key ? t(key) : defect.summary
  }
}
