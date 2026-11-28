import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { PaperDocument } from '@/lib/paper'
import DossierPaper from '../DossierPaper.vue'

const doc: PaperDocument = {
  title: 'Dossier diefstal van een robot',
  subtitle: 'Nummer DOS-2026-0007',
  sections: [
    { heading: 'Wat is er gebeurd', rows: [{ label: 'Waar', value: 'Kerkstraat 12' }] },
    {
      heading: 'Wat is er weg',
      table: {
        head: ['Omschrijving', 'Aantal', 'Waarde'],
        rows: [['Twee pizza’s', '2', '€ 24,00']],
        widths: [0.6, 0.14, 0.26],
        align: ['left', 'right', 'right'],
        total: ['Totaal', '', '€ 24,00'],
      },
    },
    { heading: 'Notities', paragraphs: ['Eerste zin.'] },
    { heading: 'Verloop', lines: ['gemaakt', 'aangepast'] },
  ],
  footer: 'Opgemaakt met Robotverkoper',
}

describe('DossierPaper', () => {
  it('shows the document that the files are made from', () => {
    const wrapper = mount(DossierPaper, { props: { doc } })
    expect(wrapper.get('[data-testid="paper-title"]').text()).toBe('Dossier diefstal van een robot')
    expect(wrapper.get('[data-testid="paper-subtitle"]').text()).toBe('Nummer DOS-2026-0007')
    expect(wrapper.findAll('[data-testid="paper-section"]')).toHaveLength(4)
    expect(wrapper.text()).toContain('Kerkstraat 12')
    expect(wrapper.text()).toContain('Eerste zin.')
    expect(wrapper.text()).toContain('Opgemaakt met Robotverkoper')
  })

  it('shows a table with a head, a row and a total', () => {
    const wrapper = mount(DossierPaper, { props: { doc } })
    const table = wrapper.get('[data-testid="paper-table"]')
    expect(table.findAll('thead th').map(cell => cell.text())).toEqual(['Omschrijving', 'Aantal', 'Waarde'])
    expect(table.findAll('tbody tr')).toHaveLength(1)
    expect(table.get('tfoot').text()).toContain('Totaal')
    expect(table.findAll('tbody td')[2]!.classes()).toContain('text-right')
  })

  it('lists the lines of the history', () => {
    const wrapper = mount(DossierPaper, { props: { doc } })
    expect(wrapper.findAll('li').map(item => item.text())).toEqual(['gemaakt', 'aangepast'])
  })

  it('writes everything as text, never as HTML', () => {
    const wrapper = mount(DossierPaper, {
      props: { doc: { ...doc, sections: [{ heading: 'x', rows: [{ label: 'a', value: '<img src=x onerror=alert(1)>' }] }] } },
    })
    expect(wrapper.find('img').exists()).toBe(false)
    expect(wrapper.text()).toContain('<img src=x onerror=alert(1)>')
  })
})
