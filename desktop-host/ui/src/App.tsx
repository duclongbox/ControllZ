import { useState } from 'react'
import { type HostBridge, type HostState, needsPermissions } from './bridge'
import { StatusDot, type Tone } from './components'
import { Icon, type IconName } from './Icon'
import { Devices } from './screens/Devices'
import { Home } from './screens/Home'
import { Permissions } from './screens/Permissions'
import { Settings } from './screens/Settings'
import { SignIn } from './screens/SignIn'
import { useHost } from './useHost'

type Tab = 'home' | 'devices' | 'settings'
const tabs: { id: Tab; label: string; icon: IconName }[] = [
  { id: 'home', label: 'Overview', icon: 'monitor' },
  { id: 'devices', label: 'Devices', icon: 'devices' },
  { id: 'settings', label: 'Settings', icon: 'sliders' },
]

function connection(state: HostState): { tone: Tone; label: string } {
  if (state.session) return { tone: 'sharing', label: 'Sharing now' }
  switch (state.phase) {
    case 'online':
      return { tone: 'live', label: 'Ready' }
    case 'connecting':
      return { tone: 'connecting', label: 'Connecting' }
    case 'offline':
      return { tone: 'offline', label: 'Offline' }
  }
}

function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  return (words.length > 1 ? words[0][0] + words[words.length - 1][0] : name.slice(0, 2)).toUpperCase()
}

/**
 * Which screen shows is decided by the host's state, in this order: macOS
 * permissions, then sign-in, then the sections. A session that starts while
 * another section is open brings Overview back, because "someone is on this
 * computer" outranks whatever was being looked at.
 *
 * Signed in, the window is a sidebar and a content pane — a desktop window,
 * laid out like one. Before that there is nothing to navigate, so the setup
 * screens get the whole window.
 */
export function App({ bridge, initialTab = 'home' }: { bridge: HostBridge; initialTab?: Tab }) {
  const { state, send } = useHost(bridge)
  const [tab, setTab] = useState<Tab>(initialTab)
  const [permissionsSkipped, setPermissionsSkipped] = useState(false)
  const [seenSession, setSeenSession] = useState<string | null>(null)

  if (!state) return <div className="app" aria-busy="true" />

  const sessionId = state.session?.id ?? null
  if (sessionId !== seenSession) {
    setSeenSession(sessionId)
    if (sessionId) setTab('home')
  }

  if (!permissionsSkipped && !state.session && needsPermissions(state.platform)) {
    return (
      <div className="app app-setup">
        <main className="content">
          <Permissions platform={state.platform} send={send} onContinue={() => setPermissionsSkipped(true)} />
        </main>
      </div>
    )
  }

  if (!state.account) {
    return (
      <div className="app app-setup">
        <main className="content">
          <SignIn state={state} send={send} />
        </main>
      </div>
    )
  }

  const status = connection(state)
  const others = state.devices.filter((d) => !d.thisDevice).length
  const who = state.account.displayName || state.account.email || 'Signed in'

  return (
    <div className={`app${state.session ? ' app-sharing' : ''}`}>
      <aside className="sidebar">
        <div className="sidebar-head">
          <span className="sidebar-brand">
            <span className="brand-mark" aria-hidden="true" />
            Remote Host
          </span>
          <span className="sidebar-name">{state.displayName}</span>
          <span className={`sidebar-status tone-${status.tone}`}>
            <StatusDot tone={status.tone} pulse={status.tone === 'live' || status.tone === 'sharing'} />
            {status.label}
          </span>
        </div>
        <nav className="nav" aria-label="Sections">
          {tabs.map(({ id, label, icon }) => (
            <button
              key={id}
              type="button"
              className="nav-item"
              aria-current={tab === id ? 'page' : undefined}
              onClick={() => setTab(id)}
            >
              <Icon name={icon} size={16} />
              {label}
              {id === 'devices' && others > 0 ? (
                <span className="nav-count" aria-hidden="true">
                  {others}
                </span>
              ) : null}
            </button>
          ))}
        </nav>
        <div className="sidebar-account">
          <span className="avatar" aria-hidden="true">
            {initials(who)}
          </span>
          <span className="sidebar-who">
            <span className="sidebar-who-name">{who}</span>
            {state.account.email && state.account.email !== who ? (
              <span className="sidebar-who-email">{state.account.email}</span>
            ) : null}
          </span>
        </div>
      </aside>
      {/* Keyed by section so each one plays its entrance when it is opened. */}
      <main className="content" key={tab}>
        {tab === 'home' ? (
          <Home state={state} send={send} />
        ) : tab === 'devices' ? (
          <Devices state={state} send={send} />
        ) : (
          <Settings state={state} send={send} />
        )}
      </main>
    </div>
  )
}
