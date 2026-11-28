import { gql, type TypedDocumentNode } from '@apollo/client/core'
import type { Dossier, DossierKind, DossierStatus, GeoPointInput } from '@/api/types'

/** Everything the screens and the document show of a dossier */
export const DOSSIER_FIELDS = gql`
  fragment DossierFields on Dossier {
    id
    reference
    version
    kind
    status
    robotName
    robotSerial
    modelName
    companyName
    lastSeenAt
    defectId
    occurredAt
    place
    locationConfirmed
    location {
      country
      address
      geometry {
        type
        coordinates
      }
    }
    description
    items {
      description
      quantity
      value
    }
    outcomeNote
    policeReference
    history {
      at
      by
      kind
      note
    }
    reportedBy
    createdAt
    robot {
      id
      name
    }
    company {
      id
      name
    }
    defect {
      id
      summary
      problemCode
      status
    }
    replacement {
      id
      name
      serial
    }
  }
`

export interface DossierItemInput {
  description: string
  quantity: number
  value?: number | null
}

export interface CreateDossierInput {
  kind: DossierKind
  locationConfirmed?: boolean
  confirmedPoint?: GeoPointInput
  occurredAt?: string
  description?: string
  items?: DossierItemInput[]
  place?: string
  /** The text of the defect that is opened for a stolen robot: in the language of the person */
  summary?: string
  policeReference?: string
}

export interface UpdateDossierInput {
  expectedVersion?: number
  occurredAt?: string
  description?: string
  items?: DossierItemInput[]
  /** An empty text takes it away */
  place?: string
  status?: DossierStatus
  outcomeNote?: string
  policeReference?: string
}

export const DOSSIERS: TypedDocumentNode<
  { dossiers: Dossier[] },
  { status?: DossierStatus; robotId?: string; defectId?: string }
> = gql`
  ${DOSSIER_FIELDS}
  query Dossiers($status: DossierStatus, $robotId: ID, $defectId: ID) {
    dossiers(status: $status, robotId: $robotId, defectId: $defectId) {
      ...DossierFields
    }
  }
`

export const DOSSIER: TypedDocumentNode<{ dossier: Dossier }, { id: string }> = gql`
  ${DOSSIER_FIELDS}
  query DossierOne($id: ID!) {
    dossier(id: $id) {
      ...DossierFields
    }
  }
`

export const CREATE_DOSSIER: TypedDocumentNode<
  { createDossier: Dossier },
  { robotId: string; input: CreateDossierInput }
> = gql`
  ${DOSSIER_FIELDS}
  mutation CreateDossier($robotId: ID!, $input: CreateDossierInput!) {
    createDossier(robotId: $robotId, input: $input) {
      ...DossierFields
    }
  }
`

export const UPDATE_DOSSIER: TypedDocumentNode<
  { updateDossier: Dossier },
  { id: string; input: UpdateDossierInput }
> = gql`
  ${DOSSIER_FIELDS}
  mutation UpdateDossier($id: ID!, $input: UpdateDossierInput!) {
    updateDossier(id: $id, input: $input) {
      ...DossierFields
    }
  }
`
export const DOSSIER_CHANGED: TypedDocumentNode<{ dossierChanged: string }, { dossierId?: string }> = gql`
  subscription DossierChanged($dossierId: ID) {
    dossierChanged(dossierId: $dossierId)
  }
`
