import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { nativeBridge } from './bridge'
import { mockBridge, previewState } from './mockBridge'
// The phone client's tokens, so both ends of the product are one design.
import '../../../web-client/src/styles/tokens.css'
import './app.css'

// In the host's webview the bridge is there before any script runs. In a
// plain browser (`npm run dev`) there is no host, so the UI runs on a sample,
// picked by the URL's hash (see previewState).
const preview = location.hash.slice(1)
const bridge = nativeBridge() ?? mockBridge(previewState(preview)).bridge
const initialTab = preview === 'devices' || preview === 'settings' ? preview : 'home'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App bridge={bridge} initialTab={initialTab} />
  </StrictMode>,
)
