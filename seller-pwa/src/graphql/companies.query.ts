import { gql, type TypedDocumentNode } from '@apollo/client/core'
import type { Company, CompanyList } from '@/api/types'

const COMPANY_FIELDS = gql`
  fragment CompanyFields on Company {
    id
    name
    subdomain
    createdAt
    brandColor
    robotCount
    openDefects
    deletedAt
  }
`

export const COMPANIES: TypedDocumentNode<{ companies: CompanyList }, { withDeleted?: boolean }> = gql`
  ${COMPANY_FIELDS}
  query Companies($withDeleted: Boolean) {
    companies(withDeleted: $withDeleted) {
      source
      items {
        ...CompanyFields
      }
    }
  }
`

export const COMPANY: TypedDocumentNode<{ company: Company }, { id: string }> = gql`
  ${COMPANY_FIELDS}
  query Company($id: ID!) {
    company(id: $id) {
      ...CompanyFields
    }
  }
`

export interface CreateCompanyVariables {
  input: { name: string; subdomain: string; adminEmail: string }
}

export const CREATE_COMPANY: TypedDocumentNode<{ createCompany: Company }, CreateCompanyVariables> = gql`
  ${COMPANY_FIELDS}
  mutation CreateCompany($input: CreateCompanyInput!) {
    createCompany(input: $input) {
      ...CompanyFields
    }
  }
`

export const REMOVE_COMPANY: TypedDocumentNode<{ removeCompany: Company }, { id: string }> = gql`
  ${COMPANY_FIELDS}
  mutation RemoveCompany($id: ID!) {
    removeCompany(id: $id) {
      ...CompanyFields
    }
  }
`

export const RESTORE_COMPANY: TypedDocumentNode<{ restoreCompany: Company }, { id: string }> = gql`
  ${COMPANY_FIELDS}
  mutation RestoreCompany($id: ID!) {
    restoreCompany(id: $id) {
      ...CompanyFields
    }
  }
`

/**
 * The brand colour of a company in its own app: `#rrggbb`, or null for the colours of the design. It is kept by the
 * platform, so the company keeps it when this panel is gone.
 */
export const SET_COMPANY_BRAND: TypedDocumentNode<
  { setCompanyBrandColor: Company },
  { id: string; color: string | null }
> = gql`
  ${COMPANY_FIELDS}
  mutation SetCompanyBrand($id: ID!, $color: String) {
    setCompanyBrandColor(id: $id, color: $color) {
      ...CompanyFields
    }
  }
`
