/**
 * The ICE servers for one session.
 *
 * `sessionStarted.iceServers` (shared/schemas/sessionStarted.schema.json) is
 * the signalling server's relay list: the TURN addresses with a username and
 * credential that expire on their own. It is null when no relay is configured,
 * and then the built-in STUN list is all there is — a direct-only session.
 *
 * Either way there is one connection path. ICE tries the direct routes first
 * and falls back to the relay by itself; nothing here chooses between them.
 */

/**
 * Turns the wire value into what `RTCPeerConnection` accepts, dropping anything
 * malformed rather than letting one bad entry throw in the constructor and
 * take the session with it. Returns null when nothing usable is left.
 */
export function parseIceServers(raw: unknown): RTCIceServer[] | null {
  if (!Array.isArray(raw)) return null
  const servers: RTCIceServer[] = []
  for (const entry of raw) {
    if (typeof entry !== 'object' || entry === null) continue
    const { urls, username, credential } = entry as Record<string, unknown>
    const list = (Array.isArray(urls) ? urls : [urls]).filter(
      (url): url is string => typeof url === 'string' && /^(stun|turns?):/.test(url),
    )
    if (list.length === 0) continue
    const server: RTCIceServer = { urls: list }
    // The server sends an explicit null for a STUN entry. Passing that on
    // would be read as the string "null".
    if (typeof username === 'string') server.username = username
    if (typeof credential === 'string') server.credential = credential
    servers.push(server)
  }
  return servers.length > 0 ? servers : null
}

const FORCE_RELAY_KEY = 'remotehost.forceRelay'

/**
 * A testing aid: `?forceRelay=1` on any page makes every session in this tab
 * use the relay only, so the TURN path can be proven on a network where a
 * direct route would always win. `?forceRelay=0` turns it back off. It is
 * per tab (sessionStorage), never a setting.
 */
export function forceRelayRequested(): boolean {
  try {
    const flag = new URLSearchParams(window.location.search).get('forceRelay')
    if (flag === '1') sessionStorage.setItem(FORCE_RELAY_KEY, '1')
    else if (flag !== null) sessionStorage.removeItem(FORCE_RELAY_KEY)
    return sessionStorage.getItem(FORCE_RELAY_KEY) === '1'
  } catch {
    return false
  }
}
