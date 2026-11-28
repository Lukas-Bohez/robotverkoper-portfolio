import { mount } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import { describe, expect, it } from 'vitest'
import { defineComponent, h } from 'vue'
import { useDefectText } from '@/composables/useDefectText'
import de from '@/locales/de.json'
import en from '@/locales/en.json'
import fr from '@/locales/fr.json'
import nl from '@/locales/nl.json'
import { PROBLEM_TEXT_KEYS, problemTextKey } from '../problems'

/** The text a key leads to in a language file ("problems.stuck" -> the words) */
function textOf(messages: unknown, key: string): unknown {
  return key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], messages)
}

describe('the words for a problem that a robot reports itself', () => {
  it('knows the four problems of the platform', () => {
    expect(problemTextKey('E-TILT')).toBe('problems.tilted')
    expect(problemTextKey('E-SHAKE')).toBe('problems.shaken')
    expect(problemTextKey('E-STUCK')).toBe('problems.stuck')
    expect(problemTextKey('E-THEFT')).toBe('problems.taken')
  })

  it('has no words for a defect that a person wrote, or for a code it does not know', () => {
    expect(problemTextKey(null)).toBeNull()
    expect(problemTextKey(undefined)).toBeNull()
    expect(problemTextKey('')).toBeNull()
    expect(problemTextKey('E42')).toBeNull()
  })

  it('has them in all four languages', () => {
    for (const [name, messages] of Object.entries({ nl, en, fr, de })) {
      for (const key of PROBLEM_TEXT_KEYS) {
        expect(textOf(messages, key), `${name} ${key}`).toEqual(expect.any(String))
      }
    }
  })

  it('shows the words of the person, in their language, for a defect with a code', () => {
    const i18n = createI18n({ legacy: false, locale: 'fr', fallbackLocale: 'en', messages: { nl, en, fr, de } })
    const wrapper = mount(
      defineComponent({
        setup() {
          const defectText = useDefectText()
          return () =>
            h('ul', [
              // What the platform wrote is Dutch whatever the person reads
              h('li', { id: 'robot' }, defectText({ summary: 'De robot zit vast', problemCode: 'E-STUCK' })),
              h('li', { id: 'person' }, defectText({ summary: 'Wielmotor links blokkeert', problemCode: null })),
              h('li', { id: 'unknown' }, defectText({ summary: 'Fout E42', problemCode: 'E42' })),
              h('li', { id: 'older' }, defectText({ summary: 'Sensor vast' })),
            ])
        },
      }),
      { global: { plugins: [i18n] } },
    )
    expect(wrapper.get('#robot').text()).toBe('Le robot est bloqué')
    expect(wrapper.get('#person').text()).toBe('Wielmotor links blokkeert')
    expect(wrapper.get('#unknown').text()).toBe('Fout E42')
    expect(wrapper.get('#older').text()).toBe('Sensor vast')

    i18n.global.locale.value = 'en'
    return wrapper.vm.$nextTick().then(() => {
      expect(wrapper.get('#robot').text()).toBe('The robot is stuck')
    })
  })
})
