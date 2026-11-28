import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Dossier } from '@/api/types'
import { dossierFileName, dossierPdf, dossierPng } from '@/lib/dossier-document'
import { saveBlob } from '@/lib/download'

/**
 * The files of a dossier for the insurance and the police: made in the browser, in the language of the person, and
 * offered as a download. Nothing is sent anywhere.
 */
export function useDossierFiles() {
  const { t, locale } = useI18n()
  const busy = ref(false)
  const error = ref('')

  async function download(dossier: Dossier, format: 'pdf' | 'png'): Promise<void> {
    busy.value = true
    error.value = ''
    try {
      const words = { t, locale: locale.value }
      const blob = format === 'pdf' ? new Blob([dossierPdf(dossier, words)], { type: 'application/pdf' }) : await dossierPng(dossier, words)
      saveBlob(blob, dossierFileName(dossier, format))
    } catch {
      error.value = t('dossier.detail.downloadError')
    } finally {
      busy.value = false
    }
  }

  return { busy, error, download }
}
