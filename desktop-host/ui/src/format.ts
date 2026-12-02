/** `K7MQ4P2X` → `K7MQ-4P2X`, the way the client's input groups it. */
export function formatPairCode(code: string): string {
  return code.length > 4 ? `${code.slice(0, 4)}-${code.slice(4)}` : code
}

/** Elapsed time as `m:ss`, or `h:mm:ss` from the first hour. */
export function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds))
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  const s = seconds % 60
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/** Whole seconds from `now` until an ISO timestamp; 0 once passed or unparseable. */
export function secondsUntil(iso: string, now: number): number {
  const at = Date.parse(iso)
  return Number.isNaN(at) ? 0 : Math.max(0, Math.ceil((at - now) / 1000))
}

/** Whole seconds from an ISO timestamp until `now`; 0 if unparseable. */
export function secondsSince(iso: string, now: number): number {
  const at = Date.parse(iso)
  return Number.isNaN(at) ? 0 : Math.max(0, Math.floor((now - at) / 1000))
}

/** "5 minutes ago"-style, coarse on purpose: this labels a device list. */
export function formatLastSeen(iso: string | null, now: number): string {
  if (!iso) return 'Never connected'
  const at = Date.parse(iso)
  if (Number.isNaN(at)) return 'Offline'
  const minutes = Math.floor((now - at) / 60_000)
  if (minutes < 1) return 'Last seen just now'
  if (minutes < 60) return `Last seen ${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `Last seen ${hours} h ago`
  const days = Math.floor(hours / 24)
  return `Last seen ${days} day${days === 1 ? '' : 's'} ago`
}

/** What the QR code on the pairing screen opens on the scanning device. */
export function pairCodeUrl(webUrl: string, code: string): string {
  return `${webUrl.replace(/\/+$/, '')}/pair/code?c=${encodeURIComponent(code)}`
}
