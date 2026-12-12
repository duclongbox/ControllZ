import { encodeKeyMessage, encodePointerMessage, encodeTextMessage, parseHostInfo } from '../protocol/input'
import { forceRelayRequested, parseIceServers } from './iceServers'
import type { KeyIntent, PointerIntent } from '../protocol/input'
import type { Account, AccountDevice, RejectReason } from '../protocol/types'
import { parseAccount, parseAccountDevices } from '../protocol/types'
import type { SessionClient } from './client'
import type { ConnectStep, QualityPriority, SessionState, SessionStats } from './types'
import { initialSessionState } from './types'
import { normalisePairCode } from '../lib/pairCode'

/* The real session client: one WebSocket to the signalling server, one
 * RTCPeerConnection to the desktop.
 *
 * The desktop is always the offerer (see sessionStarted.role in
 * shared/schemas/), so this side never creates an offer. It asks to connect,
 * waits for the offer, answers it, and renders whatever track arrives.
 *
 * Identity lives in localStorage: the credential from `registered` is a bearer
 * secret, and losing it means re-pairing, so it is written once and reused for
 * every later visit. */

/** Matches the mock's rungs so Connecting renders identically either way. */
const LADDER: ReadonlyArray<Pick<ConnectStep, 'id' | 'label' | 'detail'>> = [
  { id: 'signalling', label: 'Signalling connected', detail: 'WebSocket open' },
  { id: 'paired', label: 'Pairing verified', detail: 'pairedConfirmed' },
  { id: 'offer', label: 'Offer received', detail: 'sdpOffer' },
  { id: 'answer', label: 'Answer sent', detail: 'sdpAnswer' },
  { id: 'ice', label: 'Gathering candidates', detail: 'iceCandidate' },
  { id: 'media', label: 'Media flowing', detail: 'first frame decoded' },
]

const DEVICE_ID_KEY = 'remotehost.deviceId'
const CREDENTIAL_KEY = 'remotehost.credential'
const HANDSHAKE_TIMEOUT_MS = 10_000

export interface WsClientOptions {
  /** Signalling endpoint. Defaults to `/ws` on the page's own origin, which is
   *  what the Vite proxy serves — same origin means the phone needs no second
   *  certificate. */
  url?: string
  displayName?: string
  iceServers?: RTCIceServer[]
}

export interface PairedDevice {
  deviceId: string
  displayName: string
}

/**
 * Whether this browser's device is signed in. `unknown` until the first
 * handshake answers: `registered`/`authenticated` carry the account.
 */
export type AccountState =
  | { status: 'unknown' }
  | { status: 'signedOut' }
  | { status: 'signedIn'; account: Account }

export interface LinkRequestDetails {
  desktopDisplayName: string
  expiresAt: string
}

/** A refusal from the server, carrying its machine-readable `error` code. */
export class SignalingError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

/** Adds the pairing and account halves of the protocol, which the session seam has no place for. */
export interface WsSessionClient extends SessionClient {
  /** Redeems a pairing code from the desktop (any case, dash optional). Resolves with the paired desktop. */
  pairWithCode(code: string): Promise<PairedDevice>

  getAccount(): AccountState
  subscribeAccount(listener: () => void): () => void
  /** Connects if needed, so `getAccount()` stops being `unknown`. */
  loadAccount(): Promise<AccountState>
  /** A single-use nonce for Google Identity Services, bound to this device. */
  requestSignInNonce(): Promise<string>
  /** Redeems a Google ID token whose nonce came from requestSignInNonce(). */
  signInWithGoogle(idToken: string): Promise<Account>
  listAccountDevices(): Promise<AccountDevice[]>
  /** Removes a device from the account. Removing this one is signing out. */
  removeDevice(deviceId: string): Promise<void>
  lookupLinkRequest(token: string): Promise<LinkRequestDetails>
  /** Adds the desktop behind a link request to this account. */
  approveLinkRequest(token: string): Promise<PairedDevice>
}

/**
 * One callback per animation frame, which is the natural rate for input: the
 * remote screen cannot show a cursor position more often than it paints.
 *
 * Falls back to a timer where there is no rAF — jsdom under test, and a
 * backgrounded tab, where rAF stops firing entirely and a held drag would
 * otherwise never see its last move.
 */
function schedule(callback: () => void): void {
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => callback())
    return
  }
  setTimeout(callback, 16)
}

function defaultUrl(): string {
  if (typeof location === 'undefined') return 'ws://localhost:8080/ws'
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`
}

function readStorage(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    // Private mode, or storage disabled: treat as a first run.
    return null
  }
}

function writeStorage(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {
    // Non-fatal: this session works, the next one re-registers.
  }
}

/* Every device id on the wire is a java.util.UUID on the server
 * (SignalingMessage.ConnectRequest). Anything else fails Jackson before the
 * handler ever runs: the server answers `malformedMessage` and the viewer then
 * waits for a `sessionStarted` that can never arrive. Refusing it here turns a
 * silent hang into the rejection it already is. */
const DEVICE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function isDeviceId(value: string): boolean {
  return DEVICE_ID_PATTERN.test(value)
}

/**
 * This phone's own id, once it has registered. Null before the first
 * successful registration — Settings shows it so a support conversation has
 * something to quote, and it is read here rather than re-deriving the storage
 * key somewhere else.
 */
export function getPhoneDeviceId(): string | null {
  return readStorage(DEVICE_ID_KEY)
}

function accountStateOf(value: unknown): AccountState {
  const parsed = parseAccount(value)
  return parsed ? { status: 'signedIn', account: parsed } : { status: 'signedOut' }
}

function steps(activeIndex: number): ConnectStep[] {
  return LADDER.map((step, i) => ({
    ...step,
    state: i < activeIndex ? 'done' : i === activeIndex ? 'active' : 'pending',
  }))
}

/**
 * Just the field the readout needs. `RTCIceCandidateStats` is not declared in
 * every TypeScript DOM lib, and the stats object is duck-typed anyway.
 */
interface CandidateStats {
  candidateType?: string
}

interface Waiter {
  resolve: (message: Record<string, unknown>) => void
  reject: (error: Error) => void
  match: (message: Record<string, unknown>) => boolean
  timer: ReturnType<typeof setTimeout>
}

/**
 * STUN servers used when the caller does not supply its own.
 *
 * Deliberately three independent operators, and deliberately all on port
 * 3478. Networks that filter outbound UDP tend to permit the registered STUN
 * port and drop everything else, so Google's usual :19302 is unreachable on a
 * fair number of public hotspots while the very same host answers on :3478.
 * Spreading across vendors covers the unrelated failure of one being down.
 *
 * The browser queries all of them and keeps whatever comes back, so the cost
 * of the extra entries is a couple of duplicate reflexive candidates.
 *
 * None of this rescues a network that blocks UDP outright, or a pair where
 * either side sits behind a symmetric NAT — those need a TURN relay. When the
 * signalling server has one configured, `sessionStarted.iceServers` carries
 * it and replaces this list for that session (see ./iceServers.ts and
 * docs/system-design.md §2.2).
 */
const DEFAULT_STUN_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:3478' },
  { urls: 'stun:global.stun.twilio.com:3478' },
]

export function createWsClient(options: WsClientOptions = {}): WsSessionClient {
  const url = options.url ?? defaultUrl()
  const fallbackIceServers = options.iceServers ?? DEFAULT_STUN_SERVERS
  /** This session's servers: the relay list it was started with, if any. */
  let iceServers = fallbackIceServers

  let state: SessionState = initialSessionState()
  const listeners = new Set<(s: SessionState) => void>()

  let socket: WebSocket | null = null
  let ready: Promise<void> | null = null
  let pc: RTCPeerConnection | null = null
  let gathered: MediaStream | null = null
  let sessionId: string | null = null
  // Bumped by every connect() and end(). A connect whose generation is stale by
  // the time the socket is ready must not send its request: React StrictMode
  // mounts the viewer, cleans it up and mounts it again, and two connectRequests
  // means the server opens one session and refuses the other as
  // `alreadyInSession` — leaving the desktop streaming to a rejected viewer.
  let attempt = 0
  // The input channel, its sequence stream, and the one move waiting for the
  // next frame. See sendPointer().
  // The keyboard's own channel — ordered and reliable, where `input` is
  // neither. See shared/schemas/input/catalog.json `channels`.
  let keyChannel: RTCDataChannel | null = null
  let inputChannel: RTCDataChannel | null = null
  let inputSeq = 0
  let pendingMove: PointerIntent | null = null
  // Wheel deltas summed since the last frame. Unlike a move, a scroll cannot
  // be replaced by the newest one — each is distance the user asked for.
  let pendingScroll: Extract<PointerIntent, { kind: 'scroll' }> | null = null
  // Game-mode deltas summed since the last frame, like a scroll: each is
  // distance the user moved, so the newest cannot stand in for the rest.
  let pendingDelta: Extract<PointerIntent, { kind: 'delta' }> | null = null
  let moveScheduled = false
  // Candidates that arrived before the offer was applied. addIceCandidate
  // throws until a remote description is in place, and the desktop trickles
  // its host candidate microseconds after the offer — through a tunnel the
  // two land in the same event-loop turn, so the candidate dropped is exactly
  // the one a same-network session depends on. Held here until the offer is
  // in, then replayed in arrival order.
  let pendingCandidates: RTCIceCandidateInit[] = []

  let statsTimer: ReturnType<typeof setInterval> | undefined
  let previousStats: { bytes: number; frames: number; decodeMs: number; at: number } | null = null
  let disposed = false

  const waiters = new Set<Waiter>()

  let account: AccountState = { status: 'unknown' }
  const accountListeners = new Set<() => void>()

  function setAccount(next: AccountState) {
    account = next
    for (const listener of accountListeners) listener()
  }

  /** The device's identity is gone server-side; the next connect registers afresh. */
  function forgetIdentity() {
    writeStorage(DEVICE_ID_KEY, '')
    writeStorage(CREDENTIAL_KEY, '')
  }

  /** Sends a request and resolves with the reply of type `replyType`, or rejects with the server's `error`. */
  async function request(
    message: Record<string, unknown>,
    replyType: string,
  ): Promise<Record<string, unknown>> {
    await ensureConnected()
    const reply = expect((m) => m.type === replyType)
    const refused = expect((m) => m.type === 'error')
    send(message)
    const answer = await Promise.race([reply, refused])
    if (answer.type === 'error') {
      throw new SignalingError(String(answer.code ?? ''), String(answer.message ?? 'request refused'))
    }
    return answer
  }

  function emit() {
    for (const listener of listeners) listener(state)
  }

  function patch(next: Partial<SessionState>) {
    if (disposed) return
    state = { ...state, ...next }
    emit()
  }

  function send(message: Record<string, unknown>) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message))
  }

  /** Resolves with the first message matching `match`, or rejects on timeout. */
  function expect(
    match: (message: Record<string, unknown>) => boolean,
    timeoutMs = HANDSHAKE_TIMEOUT_MS,
  ): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        resolve,
        reject,
        match,
        timer: setTimeout(() => {
          waiters.delete(waiter)
          reject(new Error('the signalling server did not answer in time'))
        }, timeoutMs),
      }
      waiters.add(waiter)
    })
  }

  function settleWaiters(message: Record<string, unknown>) {
    for (const waiter of [...waiters]) {
      if (!waiter.match(message)) continue
      clearTimeout(waiter.timer)
      waiters.delete(waiter)
      waiter.resolve(message)
    }
  }

  function failWaiters(error: Error) {
    for (const waiter of [...waiters]) {
      clearTimeout(waiter.timer)
      waiters.delete(waiter)
      waiter.reject(error)
    }
  }

  /** Opens the socket and proves identity, registering on a first run. */
  function ensureConnected(): Promise<void> {
    if (ready) return ready

    ready = new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(url)
      socket = ws

      const timer = setTimeout(() => reject(new Error(`no answer from ${url}`)), HANDSHAKE_TIMEOUT_MS)

      ws.onopen = () => {
        patch({ steps: steps(1) })
        const deviceId = readStorage(DEVICE_ID_KEY)
        const credential = readStorage(CREDENTIAL_KEY)
        if (deviceId && credential) {
          send({ type: 'authenticate', deviceId, credential })
        } else {
          send({
            type: 'register',
            deviceType: 'phone',
            displayName: options.displayName ?? 'Phone',
          })
        }
      }

      ws.onmessage = (event) => {
        let message: Record<string, unknown>
        try {
          message = JSON.parse(String(event.data))
        } catch {
          return
        }

        if (message.type === 'registered') {
          writeStorage(DEVICE_ID_KEY, String(message.deviceId))
          writeStorage(CREDENTIAL_KEY, String(message.credential))
          setAccount(accountStateOf(message.account))
          clearTimeout(timer)
          resolve()
        } else if (message.type === 'authenticated') {
          setAccount(accountStateOf(message.account))
          clearTimeout(timer)
          resolve()
        } else if (message.type === 'error' && message.code === 'invalidCredential') {
          // The server forgot this device (removed from its account, or the
          // database was reset). Re-register rather than leaving the app
          // permanently unable to connect.
          forgetIdentity()
          clearTimeout(timer)
          reject(new Error('this phone is no longer enrolled — pair again'))
        }

        handleMessage(message)
      }

      ws.onerror = () => {
        clearTimeout(timer)
        reject(new Error(`cannot reach the signalling server at ${url}`))
      }

      ws.onclose = () => {
        socket = null
        ready = null
        failWaiters(new Error('signalling connection closed'))
        if (state.phase === 'streaming' || state.phase === 'reconnecting') {
          patch({ phase: 'ended' })
        }
      }
    })

    ready.catch(() => {
      ready = null
    })
    return ready
  }

  function handleMessage(message: Record<string, unknown>) {
    settleWaiters(message)

    switch (message.type) {
      case 'sessionStarted':
        sessionId = String(message.sessionId)
        // Issued per session, so a list from an earlier one is never reused.
        iceServers = parseIceServers(message.iceServers) ?? fallbackIceServers
        patch({ phase: 'negotiating', steps: steps(2) })
        void openPeerConnection()
        break

      case 'sdpOffer':
        void acceptOffer(String(message.sdp))
        break

      case 'iceCandidate':
        acceptCandidate({
          candidate: String(message.candidate),
          sdpMid: message.sdpMid == null ? undefined : String(message.sdpMid),
          sdpMLineIndex:
            message.sdpMLineIndex == null ? undefined : Number(message.sdpMLineIndex),
        })
        break

      case 'connectRejected':
        patch({ phase: 'rejected', rejectReason: message.reason as RejectReason })
        break

      case 'peerDisconnected':
        teardownPeer()
        patch({ phase: 'ended' })
        break

      case 'signedIn':
        setAccount(accountStateOf(message.account))
        break

      case 'deviceRemoved':
        // This device was removed — signed out here, or from another device in
        // the account. Its credential is dead; the server closes the socket next.
        if (String(message.deviceId) === readStorage(DEVICE_ID_KEY)) {
          forgetIdentity()
          setAccount({ status: 'signedOut' })
        }
        break

      default:
        break
    }
  }

  /** The stream tracks are gathered into when the offer carried no msid. */
  function gatheredStream(): MediaStream {
    gathered ??= new MediaStream()
    return gathered
  }

  async function openPeerConnection() {
    teardownPeer()
    const relayOnly = forceRelayRequested()
    if (relayOnly) console.warn('[ice] forceRelay is on: this session uses the relay only')
    const connection = new RTCPeerConnection(
      relayOnly ? { iceServers, iceTransportPolicy: 'relay' } : { iceServers },
    )
    pc = connection

    // A STUN/TURN server we cannot reach fails silently otherwise: gathering
    // just yields no reflexive candidate and the session dies ~30s later as a
    // generic connection failure. Naming the server that refused is the
    // difference between a five-minute diagnosis and an afternoon of it.
    connection.onicecandidateerror = (event) => {
      const error = event as RTCPeerConnectionIceErrorEvent
      console.warn(
        `[ice] ${error.url ?? 'unknown server'} failed: ${error.errorCode} ${error.errorText}`,
      )
    }

    connection.onicecandidate = (event) => {
      if (!event.candidate || !sessionId) return
      send({
        type: 'iceCandidate',
        sessionId,
        candidate: event.candidate.candidate,
        sdpMid: event.candidate.sdpMid,
        sdpMLineIndex: event.candidate.sdpMLineIndex,
      })
    }

    // The desktop creates the input channel, because it is the offerer and an
    // answerer cannot add an m-line the offer did not carry. So this side waits
    // for it rather than calling createDataChannel().
    connection.ondatachannel = (event) => {
      if (event.channel.label === 'input') {
        attachInputChannel(event.channel)
        return
      }
      if (event.channel.label === 'keys') {
        attachKeyChannel(event.channel)
        return
      }
      event.channel.close()
    }

    // The whole point of the exercise: the desktop's tracks arrive here, one
    // event each — video, then audio. The desktop tags both with the same
    // msid, so the browser hands over one MediaStream holding both and the
    // second event carries the same object. Without the msid (an older host)
    // the events come with no stream at all, and the tracks are gathered
    // into one of ours here instead — replacing the stream per event would
    // hand the video element whichever track arrived last.
    connection.ontrack = (event) => {
      const stream = event.streams[0] ?? gatheredStream()
      if (!stream.getTracks().includes(event.track)) stream.addTrack(event.track)
      patch({ stream, steps: steps(5) })
    }

    connection.onconnectionstatechange = () => {
      switch (connection.connectionState) {
        case 'connected':
          patch({ phase: 'streaming', startedAt: Date.now(), steps: steps(6) })
          startStats()
          break
        case 'failed':
          patch({ phase: 'rejected', rejectReason: 'desktopOffline' })
          break
        case 'disconnected':
          patch({ phase: 'reconnecting' })
          break
        case 'closed':
          stopStats()
          break
        default:
          break
      }
    }
  }

  function attachInputChannel(channel: RTCDataChannel) {
    inputChannel = channel
    // A fresh channel restarts the sequence stream at 1; the host resets its
    // own gate when the old one closes, so the two agree.
    inputSeq = 0
    pendingMove = null
    pendingScroll = null

    channel.onclose = () => {
      if (inputChannel === channel) inputChannel = null
    }
  }

  function attachKeyChannel(channel: RTCDataChannel) {
    keyChannel = channel
    // The one thing the desktop says on this channel: which OS it is, sent as
    // the channel opens. Anything else arriving here is not ours and is dropped.
    channel.onmessage = (event) => {
      const platform = parseHostInfo(event.data)
      if (platform) patch({ hostPlatform: platform })
    }
    channel.onclose = () => {
      if (keyChannel === channel) keyChannel = null
    }
  }

  function sendInput(intent: PointerIntent) {
    if (!inputChannel || inputChannel.readyState !== 'open') return
    try {
      inputChannel.send(encodePointerMessage(intent, ++inputSeq, Date.now()))
    } catch {
      // The channel closed between the check and the send. Input is a stream
      // of absolute positions, so the next one repairs whatever this one would
      // have said — there is nothing to retry and nothing to report.
    }
  }

  function flushPendingDelta() {
    const delta = pendingDelta
    pendingDelta = null
    if (delta && (delta.dx !== 0 || delta.dy !== 0)) sendInput(delta)
  }

  function flushPendingMove() {
    moveScheduled = false
    flushPendingDelta()
    const move = pendingMove
    const scroll = pendingScroll
    pendingMove = null
    pendingScroll = null
    // A scroll carries a position too, kept current by every move that came
    // after it, so it stands in for the move rather than following it.
    if (scroll) {
      if (scroll.dx !== 0 || scroll.dy !== 0) sendInput(scroll)
      else if (move) sendInput(move)
      return
    }
    if (move) sendInput(move)
  }

  function scheduleFlush() {
    if (moveScheduled) return
    moveScheduled = true
    schedule(flushPendingMove)
  }

  /** One trickled candidate from the desktop, queued if it is too early. */
  function acceptCandidate(init: RTCIceCandidateInit) {
    const connection = pc
    if (!connection) return
    if (!connection.remoteDescription) {
      pendingCandidates.push(init)
      return
    }
    void connection.addIceCandidate(init).catch((error: unknown) => {
      // Never fatal on its own — ICE has other pairs to try — but a silent
      // drop here is indistinguishable from a network with no route, which is
      // a day of debugging the wrong layer.
      console.warn(`[ice] rejected remote candidate "${init.candidate ?? ''}":`, error)
    })
  }

  function flushPendingCandidates() {
    const queued = pendingCandidates
    pendingCandidates = []
    for (const init of queued) acceptCandidate(init)
  }

  async function acceptOffer(sdp: string) {
    if (!pc || !sessionId) return
    await pc.setRemoteDescription({ type: 'offer', sdp })
    // Anything that arrived while the description was being applied is legal
    // now, and has to go in before the answer: the desktop starts its checks
    // the moment it sees the answer.
    flushPendingCandidates()
    const answer = await pc.createAnswer()
    await pc.setLocalDescription(answer)
    patch({ phase: 'gathering', steps: steps(4) })
    send({ type: 'sdpAnswer', sessionId, sdp: answer.sdp })
  }

  function teardownPeer() {
    stopStats()
    previousStats = null
    if (inputChannel) {
      inputChannel.onclose = null
      inputChannel = null
    }
    if (keyChannel) {
      keyChannel.onclose = null
      keyChannel = null
    }
    pendingMove = null
    pendingScroll = null
    moveScheduled = false
    pendingCandidates = []
    gathered = null
    if (pc) {
      pc.onicecandidate = null
      pc.onicecandidateerror = null
      pc.ontrack = null
      pc.onconnectionstatechange = null
      pc.ondatachannel = null
      pc.close()
      pc = null
    }
  }

  function startStats() {
    if (statsTimer !== undefined) return
    statsTimer = setInterval(() => void sampleStats(), 1000)
  }

  function stopStats() {
    if (statsTimer !== undefined) clearInterval(statsTimer)
    statsTimer = undefined
  }

  /** One getStats() pass, reduced to the readout the overlay renders. */
  async function sampleStats() {
    if (!pc) return
    const report = await pc.getStats()

    let inbound: RTCInboundRtpStreamStats | undefined
    let pair: RTCIceCandidatePairStats | undefined
    const candidates = new Map<string, CandidateStats>()

    report.forEach((entry) => {
      if (entry.type === 'inbound-rtp' && (entry as RTCInboundRtpStreamStats).kind === 'video') {
        inbound = entry as RTCInboundRtpStreamStats
      } else if (entry.type === 'candidate-pair' && (entry as RTCIceCandidatePairStats).nominated) {
        pair = entry as RTCIceCandidatePairStats
      } else if (entry.type === 'local-candidate' || entry.type === 'remote-candidate') {
        candidates.set(entry.id, entry as CandidateStats)
      }
    })
    if (!inbound) return

    const now = Date.now()
    const bytes = inbound.bytesReceived ?? 0
    const frames = inbound.framesDecoded ?? 0
    const decodeMs = (inbound.totalDecodeTime ?? 0) * 1000
    const previous = previousStats
    previousStats = { bytes, frames, decodeMs, at: now }

    const elapsed = previous ? (now - previous.at) / 1000 : 0
    const framesDelta = previous ? frames - previous.frames : 0

    const localType = pair ? candidates.get(pair.localCandidateId ?? '')?.candidateType : undefined
    const remoteType = pair
      ? candidates.get(pair.remoteCandidateId ?? '')?.candidateType
      : undefined
    const relayed = localType === 'relay' || remoteType === 'relay'

    const packets = inbound.packetsReceived ?? 0
    const lost = inbound.packetsLost ?? 0

    const stats: SessionStats = {
      fps: elapsed > 0 ? Number((framesDelta / elapsed).toFixed(1)) : 0,
      bitrateBps: elapsed > 0 && previous ? Math.round(((bytes - previous.bytes) * 8) / elapsed) : 0,
      rttMs: pair?.currentRoundTripTime ? Math.round(pair.currentRoundTripTime * 1000) : 0,
      jitterMs: Number(((inbound.jitter ?? 0) * 1000).toFixed(1)),
      lossFraction: packets + lost > 0 ? lost / (packets + lost) : 0,
      freezeCount: inbound.freezeCount ?? 0,
      width: inbound.frameWidth ?? 0,
      height: inbound.frameHeight ?? 0,
      decodeMs:
        previous && framesDelta > 0
          ? Number(((decodeMs - previous.decodeMs) / framesDelta).toFixed(1))
          : 0,
      candidatePair: `${localType ?? '?'} ⇄ ${remoteType ?? '?'}`,
      keyframes: inbound.keyFramesDecoded ?? 0,
    }

    patch({ stats, transport: relayed ? 'relayed' : 'direct' })
  }

  return {
    getState() {
      return state
    },

    subscribe(listener) {
      listeners.add(listener)
      listener(state)
      return () => listeners.delete(listener)
    },

    async pairWithCode(code: string): Promise<PairedDevice> {
      await ensureConnected()
      const confirmed = expect((m) => m.type === 'pairedConfirmed')
      const refused = expect((m) => m.type === 'error')
      send({ type: 'pairCodeSubmit', code: normalisePairCode(code) })

      const message = await Promise.race([confirmed, refused])
      if (message.type === 'error') {
        throw new Error(String(message.message ?? 'pairing failed'))
      }
      return {
        deviceId: String(message.peerDeviceId),
        displayName: String(message.peerDisplayName ?? 'Desktop'),
      }
    },

    getAccount() {
      return account
    },

    subscribeAccount(listener) {
      accountListeners.add(listener)
      return () => accountListeners.delete(listener)
    },

    async loadAccount() {
      await ensureConnected()
      return account
    },

    async requestSignInNonce() {
      const reply = await request({ type: 'authNonceRequest' }, 'authNonce')
      return String(reply.nonce)
    },

    async signInWithGoogle(idToken: string) {
      const reply = await request({ type: 'signInWithGoogle', idToken }, 'signedIn')
      const signedIn = parseAccount(reply.account)
      if (!signedIn) throw new SignalingError('malformedMessage', 'signedIn carried no account')
      return signedIn
    },

    async listAccountDevices() {
      const reply = await request({ type: 'listDevices' }, 'deviceList')
      return parseAccountDevices(reply.devices)
    },

    async removeDevice(deviceId: string) {
      const self = deviceId === readStorage(DEVICE_ID_KEY)
      if (self) {
        // The server closes this socket straight after confirming, so the
        // reply may never be read; signing out does not depend on it.
        await ensureConnected()
        send({ type: 'removeDevice', deviceId })
        forgetIdentity()
        setAccount({ status: 'signedOut' })
        return
      }
      await request({ type: 'removeDevice', deviceId }, 'deviceRemoved')
    },

    async lookupLinkRequest(token: string) {
      const reply = await request({ type: 'linkRequestLookup', token }, 'linkRequestInfo')
      return {
        desktopDisplayName: String(reply.desktopDisplayName ?? 'Computer'),
        expiresAt: String(reply.expiresAt ?? ''),
      }
    },

    async approveLinkRequest(token: string) {
      const reply = await request({ type: 'linkRequestApprove', token }, 'linkApproved')
      return {
        deviceId: String(reply.deviceId),
        displayName: String(reply.displayName ?? 'Computer'),
      }
    },

    connect(deviceId: string) {
      const generation = ++attempt
      if (!isDeviceId(deviceId)) {
        // A mock fixture id, or a hand-edited /session/:deviceId URL. `notPaired`
        // is the honest reading: an id the server cannot even parse is not one
        // this phone holds a pairing for.
        patch({ ...initialSessionState(), phase: 'rejected', rejectReason: 'notPaired' })
        return
      }
      patch({ ...initialSessionState(), phase: 'authorising', steps: steps(0) })
      void ensureConnected()
        .then(() => {
          if (generation !== attempt) return // superseded while connecting
          patch({ steps: steps(1) })
          send({ type: 'connectRequest', targetDeviceId: deviceId })
        })
        .catch(() => {
          if (generation !== attempt) return
          patch({ phase: 'rejected', rejectReason: 'desktopOffline' })
        })
    },

    end() {
      attempt += 1
      if (sessionId) send({ type: 'endSession', sessionId })
      teardownPeer()
      sessionId = null
      patch({ phase: 'ended', stream: null })
    },

    setQualityPriority(priority: QualityPriority) {
      // M4: there is no message for this yet, so record the intent only.
      patch({ qualityPriority: priority })
    },

    setDisplay(displayId: string) {
      patch({ activeDisplayId: displayId })
    },

    sendPointer(intent: PointerIntent) {
      if (intent.kind === 'delta') {
        // Summed per frame, like a scroll. A locked mouse reports at its
        // polling rate, often 1000 Hz, and the host adds them up the same
        // either way.
        pendingDelta = pendingDelta
          ? { ...intent, dx: pendingDelta.dx + intent.dx, dy: pendingDelta.dy + intent.dy }
          : intent
        scheduleFlush()
        return
      }

      if (intent.kind === 'scroll') {
        // Summed per frame. A Windows precision touchpad fires wheel events
        // well above the display rate, and each one is a packet on the same
        // transport as the video.
        pendingScroll = pendingScroll
          ? {
              ...intent,
              dx: pendingScroll.dx + intent.dx,
              dy: pendingScroll.dy + intent.dy,
            }
          : intent
        scheduleFlush()
        return
      }

      if (intent.kind !== 'move') {
        // Clicks go immediately, and supersede any move still waiting: the
        // button message carries its own position, so dropping the move loses
        // nothing and sending it first would only add a packet. A waiting
        // scroll is different — it is distance, not position — so it goes
        // first, keeping "scrolled, then clicked" in that order.
        pendingMove = null
        // A waiting delta goes first too: the host drops a delta that
        // arrives behind a newer transition, so one sent after the click
        // would be lost rather than merely late.
        flushPendingDelta()
        const scroll = pendingScroll
        pendingScroll = null
        if (scroll && (scroll.dx !== 0 || scroll.dy !== 0)) sendInput(scroll)
        sendInput(intent)
        return
      }

      // Coalesced to one per frame. A phone reports touchmove at up to 120 Hz,
      // and the extra samples describe positions the finger has already left —
      // they would cost jitter on the same DTLS transport as the video and buy
      // nothing, because only the newest position is ever the right one.
      pendingMove = intent
      if (pendingScroll) {
        pendingScroll = { ...pendingScroll, point: intent.point, buttons: intent.buttons }
      }
      scheduleFlush()
    },

    sendKey(intent: KeyIntent) {
      // Never coalesced and never dropped on this side: the channel delivers
      // every keystroke in order, and a keystroke skipped here would be a
      // letter missing from what the user typed.
      if (!keyChannel || keyChannel.readyState !== 'open') return
      try {
        keyChannel.send(encodeKeyMessage(intent, Date.now()))
      } catch {
        // Closed between the check and the send. The host releases every held
        // key when the channel closes, so nothing is left stuck.
      }
    },

    sendText(text: string) {
      // Same rules as a key: in order, never coalesced, never dropped here.
      if (!keyChannel || keyChannel.readyState !== 'open') return
      try {
        keyChannel.send(encodeTextMessage(text, Date.now()))
      } catch {
        // Closed between the check and the send; nothing is held by text.
      }
    },

    restartIce() {
      pc?.restartIce()
    },

    dispose() {
      disposed = true
      failWaiters(new Error('client disposed'))
      teardownPeer()
      socket?.close()
      socket = null
      ready = null
      listeners.clear()
    },
  }
}
