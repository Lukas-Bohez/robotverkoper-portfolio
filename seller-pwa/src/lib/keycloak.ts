import Keycloak from 'keycloak-js'

export const oidcLoginEnabled = import.meta.env.VITE_AUTH_MODE === 'oidc'
export let keycloak: Keycloak | null = null
export let keycloakStartupFailed = false

/** Process the authorization callback before Vue Router reads the URL. Tokens remain in memory. */
export async function initializeKeycloak() {
  if (!oidcLoginEnabled) return
  try {
    const client = new Keycloak({
      url: import.meta.env.VITE_KEYCLOAK_URL,
      realm: import.meta.env.VITE_KEYCLOAK_REALM,
      clientId: import.meta.env.VITE_KEYCLOAK_CLIENT_ID,
    })
    await client.init({
      pkceMethod: 'S256',
      onLoad: 'check-sso',
      checkLoginIframe: false,
      silentCheckSsoRedirectUri: new URL('/keycloak-sso.html', window.location.origin).href,
      silentCheckSsoFallback: false,
    })
    keycloak = client
  } catch {
    keycloakStartupFailed = true
  }
}

export const keycloakRedirectUri = () => new URL('/login', window.location.origin).href
export const keycloakReturnKey = 'seller-pwa.login-return'
