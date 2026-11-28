import { gql, type TypedDocumentNode } from '@apollo/client/core'
import type { ColorMode, Preference } from '@/api/types'

const PREFERENCE_FIELDS = gql`
  fragment PreferenceFields on Preference {
    brandColor
    colorMode
  }
`

/** The look of the app for the person who asks: kept with the login, so every device shows the same */
export const MY_PREFERENCES: TypedDocumentNode<{ myPreferences: Preference }> = gql`
  ${PREFERENCE_FIELDS}
  query MyPreferences {
    myPreferences {
      ...PreferenceFields
    }
  }
`

export interface PreferencesInput {
  brandColor?: string | null
  colorMode?: ColorMode
}

export const SAVE_MY_PREFERENCES: TypedDocumentNode<
  { saveMyPreferences: Preference },
  { input: PreferencesInput }
> = gql`
  ${PREFERENCE_FIELDS}
  mutation SaveMyPreferences($input: SavePreferencesInput!) {
    saveMyPreferences(input: $input) {
      ...PreferenceFields
    }
  }
`
