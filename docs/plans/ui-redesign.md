# Plan: UI redesign (host app, browser client, landing page)

Status: **implemented** (approved 2026-11-23).

Deviations from the plan as written:
- `--color-status-live` is now the lime accent (a computer that is online, a
  session that is up). Coral is kept for the host's "sharing" state and for
  destructive buttons, so the viewer's own live dot is lime, not coral.
- The browser's "Have a code?" panel links to the existing pairing-code screen
  rather than embedding a second code input beside the list.
- The host's Settings screen stays one scrolling column of sections rather
  than the two-column grid on the canvas.
- No Copy button beside the web address in the host: the address is
  selectable text instead (clipboard access from the webview was not wired).

Design source: the "Remote Host redesign" canvas (host app at 920×600, browser
pairing / connecting / streaming screens, animated landing page).

This is a visual change only. No message shapes in `shared/` change, nothing in
`signaling-server/` changes, and nothing in the capture → encode path changes.

## Steps (each one leaves every package green)

### 1. Tokens and shared components — `web-client/`
- `src/styles/tokens.css`: new palette (base `#0A0B0D`, surface `#101216`,
  raised `#171A20`, borders `#242830` / `#323743`, text `#F3F5F7` / `#A2A9B4` /
  `#8A929E`), accent blue → lime `#C8F53C` with dark text on it, a new
  `--color-status-sharing` coral `#FF5D47`, a `--font-display` (Space Grotesk),
  and motion tokens (durations, easing).
- `src/styles/base.css`: load Space Grotesk; shared keyframes (rise, ping,
  flow, eq); a global `prefers-reduced-motion` off switch.
- `src/components/*.module.css`: Button, StatusPill, DeviceRow, CodeInput,
  Segment, IconButton, Banner, Toggle restyled from the tokens. Component props
  and markup stay as they are, so existing tests keep their meaning.

### 2. Landing page — `web-client/`
- `src/screens/Landing.tsx` + `Landing.module.css`: new hero with the two
  synced screens, device ticker, "Four streams", steps, animated architecture
  diagram, security list, requirements table, closing call to action.
- Scroll reveals in CSS only (`animation-timeline: view()` behind `@supports`).
- `tests/App.test.tsx`: update the landing assertions.

### 3. Browser screens — `web-client/`
- `Devices.tsx` / `Home.tsx` + `devices.module.css`: "Your computers" layout
  with the "Have a code?" panel beside the list.
- `PairCode.tsx` + `pairing.module.css`: restyle; behaviour (including `?c=`
  auto-submit) untouched.
- `Connecting.tsx`: two devices joined by a flowing line; the steps shown are
  the real session states the screen already receives, not invented ones.
- `Viewer.tsx` + `Viewer.module.css`: restyle the existing auto-hiding controls
  as the floating toolbar. Controls, panels and input handling are unchanged.
- `DevGallery.tsx`: keep it showing every restyled component.

### 4. Host app — `desktop-host/ui/` and `desktop-host/src/ui/`
- `src/ui/app_main.cpp`: window 420×680 → 920×600, minimum 760×520.
- `ui/src/App.tsx`, `components.tsx`, `app.css`: sidebar layout (this computer
  and status, Overview / Devices / Settings, account) replacing the top tabs.
- `ui/src/screens/Home.tsx`: Overview in its three states — ready, pairing code
  with countdown, sharing (flowing lines, live timer, Stop sharing).
- `SignIn.tsx`, `Settings.tsx`, `Permissions.tsx`, `Devices.tsx`: same style.
  Permissions and Devices were not drawn; they follow the Settings pattern.
- Fonts: the host page loads nothing from the network (its CSP forbids it), so
  body text uses the system UI font and Space Grotesk is embedded in the single
  HTML file as a `data:` font; the CSP gains `font-src data:`. Build-time dev
  dependency only (`@fontsource/space-grotesk`) — nothing new links into the
  C++ host.
- `ui/tests/app.test.tsx`: update for the sidebar navigation.

### 5. Docs
- `docs/ui-spec.md` §6 (token table) and the host screen rows; README
  screenshot/window-size mention if any.

## Explicitly deferred
- **A live preview of the screen inside the host app** — it would need a CPU
  readback of frames, which the capture invariant forbids.
- **The menu-bar dropdown as drawn** — the tray menu is a native menu and
  cannot be styled; only its wording and the LIVE title stay aligned.
- **Phone-specific layouts** — screens stay responsive as today, but no
  phone-only redesign.
- **Windows** — `platform_win.cpp` is still uncompiled; this plan does not
  change that.
- **Figma variables** — the token names stay the same; syncing new values to
  Figma is not part of this.
- **Light theme.**

## Verification
- `web-client`: `npm run lint`, `npm test`, `npm run build`.
- `desktop-host/ui`: `npm run lint`, `npm test`, `npm run build`.
- `desktop-host`: CMake build + `ctest` (the UI is embedded at build time).
- Screenshots of each screen from the dev servers, compared with the canvas.
- Live capture and the real window cannot be checked from the agent's shell
  (no Screen Recording grant) — that pass is the reviewer's.
