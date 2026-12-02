/* Google Identity Services, loaded on demand.
 *
 * Only the sign-in screen needs it, so the script is injected the first time
 * a button is drawn rather than on every page — the device list and viewer
 * never talk to Google. The client id is public by design (it is in every ID
 * token's `aud`); it comes from VITE_GOOGLE_CLIENT_ID so each environment can
 * have its own. */

const SCRIPT_SRC = 'https://accounts.google.com/gsi/client'

export interface GoogleCredentialResponse {
  /** The ID token (a JWT) to send to the server as-is. */
  credential: string
}

export interface GoogleIdApi {
  initialize(config: {
    client_id: string
    nonce: string
    callback: (response: GoogleCredentialResponse) => void
    auto_select?: boolean
    cancel_on_tap_outside?: boolean
    ux_mode?: 'popup' | 'redirect'
  }): void
  renderButton(
    parent: HTMLElement,
    options: {
      type?: 'standard' | 'icon'
      theme?: 'outline' | 'filled_blue' | 'filled_black'
      size?: 'large' | 'medium' | 'small'
      text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin'
      shape?: 'rectangular' | 'pill' | 'circle' | 'square'
      width?: number
    },
  ): void
  disableAutoSelect(): void
}

declare global {
  interface Window {
    google?: { accounts: { id: GoogleIdApi } }
  }
}

export function googleClientId(): string | null {
  const id: unknown = import.meta.env.VITE_GOOGLE_CLIENT_ID
  return typeof id === 'string' && id.length > 0 ? id : null
}

let loading: Promise<GoogleIdApi> | null = null

export function loadGoogleIdentity(): Promise<GoogleIdApi> {
  if (window.google?.accounts?.id) return Promise.resolve(window.google.accounts.id)
  loading ??= new Promise<GoogleIdApi>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = SCRIPT_SRC
    script.async = true
    script.onload = () => {
      const api = window.google?.accounts?.id
      if (api) resolve(api)
      else reject(new Error('Google sign-in did not load'))
    }
    script.onerror = () => {
      loading = null // let a retry inject it again
      reject(new Error('Could not reach Google sign-in'))
    }
    document.head.appendChild(script)
  })
  return loading
}
