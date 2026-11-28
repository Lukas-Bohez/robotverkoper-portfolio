/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface ImportMetaEnv {
  /** The seller API, e.g. http://localhost:4200 */
  readonly VITE_API_URL?: string
  /** "dev": local demo logins (only in the dev server), else Firebase */
  readonly VITE_AUTH_MODE?: string
  /** A Mapbox access token (pk.…) for the map of the technician view; without it a pin on a plain block is shown */
  readonly VITE_MAPBOX_TOKEN?: string
  readonly VITE_FIREBASE_apiKey?: string
  readonly VITE_FIREBASE_authDomain?: string
  readonly VITE_FIREBASE_projectId?: string
  readonly VITE_FIREBASE_storageBucket?: string
  readonly VITE_FIREBASE_messagingSenderId?: string
  readonly VITE_FIREBASE_appId?: string
}
