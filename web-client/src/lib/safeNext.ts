/**
 * The `next` query parameter, if it is a path inside this app.
 *
 * Sign-in returns to wherever it was sent from (the desktop's link page,
 * usually). Anything that is not a plain in-app path — another origin,
 * `//evil.example`, `javascript:` — is dropped, so a crafted link cannot turn
 * the sign-in screen into a redirect to somewhere else.
 */
export function safeNext(raw: string | null): string | null {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return null
  return raw
}
