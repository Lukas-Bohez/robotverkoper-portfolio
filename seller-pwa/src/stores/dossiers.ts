import { ref } from 'vue'
import { defineStore } from 'pinia'
import type { Dossier, DossierStatus } from '@/api/types'
import useGraphql from '@/composables/useGraphql'
import {
  CREATE_DOSSIER,
  DOSSIER,
  DOSSIERS,
  UPDATE_DOSSIER,
  type CreateDossierInput,
  type UpdateDossierInput,
} from '@/graphql/dossiers.query'

/**
 * The dossiers of thefts and losses (issue #2 of the customer): a list, one dossier, making one for a robot and
 * changing it. Every change comes back as the dossier itself, and the list follows it.
 */
export const useDossiersStore = defineStore('dossiers', () => {
  const { apolloClient } = useGraphql()
  const items = ref<Dossier[]>([])
  let latestLoad = 0

  async function load(filter: { status?: DossierStatus; robotId?: string; defectId?: string } = {}): Promise<void> {
    const request = ++latestLoad
    const { data } = await apolloClient.query({ query: DOSSIERS, variables: filter })
    if (request === latestLoad) items.value = data.dossiers
  }

  /** The dossiers of one defect, without touching the list (the page of a defect asks for its own) */
  async function ofDefect(defectId: string): Promise<Dossier[]> {
    const { data } = await apolloClient.query({ query: DOSSIERS, variables: { defectId } })
    return data.dossiers
  }

  /** One dossier, or null when it does not exist */
  async function find(id: string): Promise<Dossier | null> {
    try {
      const { data } = await apolloClient.query({ query: DOSSIER, variables: { id } })
      return data.dossier
    } catch (error) {
      const code = (error as { graphQLErrors?: { extensions?: { domainCode?: string } }[] }).graphQLErrors?.[0]?.extensions?.domainCode
      if (code === 'dossier_not_found' || code === 'invalid_id') return null
      throw error
    }
  }

  async function create(robotId: string, input: CreateDossierInput): Promise<Dossier> {
    const { data } = await apolloClient.mutate({ mutation: CREATE_DOSSIER, variables: { robotId, input } })
    if (!data) throw new Error('No dossier came back')
    items.value = [data.createDossier, ...items.value]
    return data.createDossier
  }

  async function update(id: string, input: UpdateDossierInput): Promise<Dossier> {
    const { data } = await apolloClient.mutate({ mutation: UPDATE_DOSSIER, variables: { id, input } })
    if (!data) throw new Error('No dossier came back')
    const changed = data.updateDossier
    items.value = items.value.map(dossier => (dossier.id === changed.id && dossier.version <= changed.version ? changed : dossier))
    return changed
  }

  return { items, load, ofDefect, find, create, update }
})
