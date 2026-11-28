import { ref } from 'vue'
import { defineStore } from 'pinia'
import type { Company, PlatformSource } from '@/api/types'
import useGraphql from '@/composables/useGraphql'
import {
  COMPANIES,
  COMPANY,
  CREATE_COMPANY,
  REMOVE_COMPANY,
  RESTORE_COMPANY,
  SET_COMPANY_BRAND,
  type CreateCompanyVariables,
} from '@/graphql/companies.query'

/** The companies that use our robots (a copy of the platform: no staff, no customers) */
export const useCompaniesStore = defineStore('companies', () => {
  const { apolloClient } = useGraphql()
  const items = ref<Company[]>([])
  /** PLATFORM: just answered by the platform. CACHE: the platform did not answer, this is the last known list */
  const source = ref<PlatformSource>('PLATFORM')

  /** The companies; the archived ones only when asked for (they are never deleted, so they can be restored) */
  async function load(withDeleted = false): Promise<void> {
    const { data } = await apolloClient.query({ query: COMPANIES, variables: { withDeleted } })
    items.value = data.companies.items
    source.value = data.companies.source
  }

  /** One company, or null when it does not exist (any other failure is thrown) */
  async function find(id: string): Promise<Company | null> {
    try {
      const { data } = await apolloClient.query({ query: COMPANY, variables: { id } })
      return data.company
    } catch (error) {
      const code = (error as { graphQLErrors?: { extensions?: { code?: string } }[] }).graphQLErrors?.[0]?.extensions?.code
      if (code === 'NOT_FOUND') return null
      throw error
    }
  }

  async function create(input: CreateCompanyVariables['input']): Promise<Company> {
    const { data } = await apolloClient.mutate({ mutation: CREATE_COMPANY, variables: { input } })
    if (!data) throw new Error('No company came back')
    return data.createCompany
  }

  /** Archives a company (soft delete): it leaves the list but nothing is lost */
  async function remove(id: string): Promise<Company> {
    const { data } = await apolloClient.mutate({ mutation: REMOVE_COMPANY, variables: { id } })
    if (!data) throw new Error('No company came back')
    items.value = items.value.filter(company => company.id !== id)
    return data.removeCompany
  }

  async function restore(id: string): Promise<Company> {
    const { data } = await apolloClient.mutate({ mutation: RESTORE_COMPANY, variables: { id } })
    if (!data) throw new Error('No company came back')
    return data.restoreCompany
  }

  /**
   * The brand colour of a company in its own app (`#rrggbb`), or null for the colours of the design. The list is
   * updated in place, so the colour shows without asking the API again.
   */
  async function setBrandColor(id: string, color: string | null): Promise<Company> {
    const { data } = await apolloClient.mutate({
      mutation: SET_COMPANY_BRAND,
      variables: { id, color },
    })
    if (!data) throw new Error('No company came back')
    const company = data.setCompanyBrandColor
    items.value = items.value.map(item => (item.id === id ? { ...item, ...company } : item))
    return company
  }

  return { items, source, load, find, create, remove, restore, setBrandColor }
})
