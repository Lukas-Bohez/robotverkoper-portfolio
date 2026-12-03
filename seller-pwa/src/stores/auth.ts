import { computed, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import { FirebaseError } from 'firebase/app'
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  type Auth,
} from 'firebase/auth'
import { auth } from '@/lib/firebase'
import { keycloak, keycloakRedirectUri, keycloakReturnKey, oidcLoginEnabled } from '@/lib/keycloak'

/**
 * The local dev server and the dedicated demo build can use the seller API's demo logins.
 * The seller API also requires AUTH_MODE=dev and rejects that mode in production.
 */
export const devLoginEnabled =
  (import.meta.env.DEV || import.meta.env.MODE === 'demo') && import.meta.env.VITE_AUTH_MODE === 'dev'
const DEV_KEY = 'seller-pwa.dev-user'

export interface SessionUser {
  uid: string
  email: string | null
}

function savedDevUser(): SessionUser | null {
  if (!devLoginEnabled) return null
  try {
    const email = sessionStorage.getItem(DEV_KEY)
    return email ? { uid: `dev-${email}`, email } : null
  } catch {
    return null
  }
}

/** Firebase, or a translatable error when seller-pwa/.env lacks its values */
function requireAuth(): Auth {
  if (!auth) throw new FirebaseError('auth/not-configured', 'Firebase is not configured')
  return auth
}

/** The translation key of a login error */
export function loginErrorKey(error: unknown): string {
  const code = error instanceof FirebaseError ? error.code : ''
  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
    case 'auth/invalid-email':
      return 'login.errors.invalid'
    case 'auth/too-many-requests':
      return 'login.errors.tooMany'
    case 'auth/network-request-failed':
      return 'login.errors.network'
    case 'auth/not-configured':
      return 'login.errors.notConfigured'
    default:
      return 'login.errors.unknown'
  }
}

/** The logged-in user (Pinia). Email and password only: no Google login. */
export const useAuthStore = defineStore('auth', () => {
  const user = shallowRef<SessionUser | null>(savedDevUser())
  const authReady = shallowRef(false)

  let resolveAuthReady!: () => void
  const authReadyPromise = new Promise<void>((resolve) => {
    resolveAuthReady = resolve
  })

  if (auth && !devLoginEnabled) {
    onAuthStateChanged(auth, (currentUser) => {
      user.value = currentUser ? { uid: currentUser.uid, email: currentUser.email } : null
      if (!authReady.value) {
        authReady.value = true
        resolveAuthReady()
      }
    })
  } else {
    if (keycloak) {
      const { sub, email } = keycloak.tokenParsed ?? {}
      user.value = sub ? { uid: sub, email: typeof email === 'string' ? email : null } : null
      keycloak.onAuthLogout = () => { user.value = null }
    }
    authReady.value = true
    resolveAuthReady()
  }

  const email = computed(() => user.value?.email ?? '')

  function waitForAuthReady() {
    return authReadyPromise
  }

  async function login(emailAddress: string, password: string) {
    if (devLoginEnabled) {
      const address = emailAddress.trim().toLowerCase()
      user.value = { uid: `dev-${address}`, email: address }
      try {
        sessionStorage.setItem(DEV_KEY, address)
      } catch {
        // The login then lasts until the page reloads
      }
      return
    }
    await signInWithEmailAndPassword(requireAuth(), emailAddress, password)
  }

  async function logout() {
    if (oidcLoginEnabled) {
      if (keycloak) await keycloak.logout({ redirectUri: keycloakRedirectUri() })
      user.value = null
      return
    }
    if (devLoginEnabled) {
      user.value = null
      try {
        sessionStorage.removeItem(DEV_KEY)
      } catch {
        // Nothing was kept
      }
      return
    }
    await signOut(requireAuth())
  }

  async function getIdToken() {
    // Right after a page load Firebase is still restoring the session
    await authReadyPromise
    if (devLoginEnabled) return user.value?.email ? `dev:${user.value.email}` : null
    if (keycloak?.authenticated) {
      try {
        await keycloak.updateToken(30)
        return keycloak.token ?? null
      } catch {
        keycloak.clearToken()
        return null
      }
    }
    return (await auth?.currentUser?.getIdToken()) ?? null
  }

  async function loginWithOidc(redirect: string | null, locale: string) {
    if (!keycloak) throw new Error('The identity provider is unavailable')
    if (redirect) sessionStorage.setItem(keycloakReturnKey, redirect)
    else sessionStorage.removeItem(keycloakReturnKey)
    await keycloak.login({ redirectUri: keycloakRedirectUri(), locale })
  }

  return { user, email, authReady, waitForAuthReady, login, loginWithOidc, logout, getIdToken }
})
