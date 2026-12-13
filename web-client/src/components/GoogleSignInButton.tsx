import { useEffect, useRef, useState } from 'react'
import { googleClientId, loadGoogleIdentity } from '../lib/googleIdentity'
import { Banner } from './Banner'
import { InlineWait } from './Feedback'

/**
 * Google's own button, drawn by Google Identity Services into a div we own.
 *
 * `nonce` comes from the server and is single-use, so the parent hands in a
 * fresh one for every attempt; changing it re-initialises the library. The
 * button is Google's rather than ours because its branding rules require it,
 * and because only their button can open their account chooser.
 */
export function GoogleSignInButton({
  nonce,
  onCredential,
}: {
  nonce: string | null
  onCredential: (idToken: string) => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const callback = useRef(onCredential)
  const [failed, setFailed] = useState<string | null>(null)
  const clientId = googleClientId()

  useEffect(() => {
    callback.current = onCredential
  }, [onCredential])

  useEffect(() => {
    if (!clientId || !nonce) return
    let live = true
    loadGoogleIdentity().then(
      (google) => {
        if (!live || !host.current) return
        google.initialize({
          client_id: clientId,
          nonce,
          callback: (response) => callback.current(response.credential),
          auto_select: false,
          cancel_on_tap_outside: true,
          ux_mode: 'popup',
        })
        host.current.replaceChildren()
        google.renderButton(host.current, {
          type: 'standard',
          theme: 'filled_black',
          size: 'large',
          text: 'continue_with',
          shape: 'pill',
          width: Math.min(400, host.current.clientWidth || 320),
        })
        setFailed(null)
      },
      (error: Error) => live && setFailed(error.message),
    )
    return () => {
      live = false
    }
  }, [clientId, nonce])

  if (!clientId) {
    return (
      <Banner tone="error" title="Sign-in is not set up">
        This build has no Google client id. Set VITE_GOOGLE_CLIENT_ID and rebuild.
      </Banner>
    )
  }
  if (failed) {
    return (
      <Banner tone="error" title="Google sign-in did not load">
        {failed}. Check the connection and reload.
      </Banner>
    )
  }
  return (
    <>
      {nonce ? null : <InlineWait>Preparing sign-in…</InlineWait>}
      <div ref={host} data-testid="google-sign-in" style={{ display: 'flex', justifyContent: 'center' }} />
    </>
  )
}
