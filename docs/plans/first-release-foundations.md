# Plan — First-release foundations

**Status: APPROVED 2026-11-14; steps 1–4 implemented on
`feat/first-release-foundations`. The Windows half of step 4
(`src/ui/platform_win.cpp`) is written but has not been compiled or run.**

Deviations from the approved text, made while implementing:
- Tests run against embedded Postgres binaries (zonky), not Testcontainers —
  no Docker daemon needed locally or in CI.
- The account API is WebSocket messages (`shared/schemas/`), not REST: both
  clients speak only WebSocket, and the host needed WS messages for its
  devices screen anyway. `listDevices`/`deviceList`/`removeDevice` therefore
  landed in step 3, and desktop-host's signaling client already handles them.
- `devices.metadata jsonb` was left out: nothing writes it yet.
- The windowed host is its own target (`Remote Host.app` / `RemoteHost.exe`)
  rather than a `--headless` flag on one binary: macOS needs an app bundle for
  the window, the permission grants and start-at-login, and the console
  `desktop-host` stays exactly as it was for dev, tests and recording.
- Tray and the other OS pieces are one file per platform
  (`src/ui/platform_mac.mm`, `platform_win.cpp`), not `tray_*`.
- The UI is embedded as one HTML file compiled into the binary; without npm
  the app builds around a placeholder page instead of failing.
- web-client's `/pair/code` accepts `?c=` so the host's QR code can be scanned.

Four pieces, in this order: alphanumeric pairing codes (quick), Postgres,
accounts, desktop-host UI. Step 4 does not depend on steps 2–3 except for its
sign-in screen, so it can run in parallel.

Pairing hardening (desktop approval prompt, desktop-bound QR token) is
**explicitly deferred**; step 1 is the only pairing change here.

---

## 1. Alphanumeric pairing codes

8 characters from a 31-symbol alphabet with no look-alikes
(`23456789ABCDEFGHJKMNPQRSTUVWXYZ`, no `0 O 1 I L`), shown as `XXXX-XXXX`.
That is ~8.5 × 10¹¹ codes vs 10⁶ today, so guessing any desktop's live code
stops being practical even with many codes outstanding. (With same-account
access in step 3 the UI stops using codes for your own devices, but the flow
stays reachable on the server, so it still needs to be safe.) Input is normalised
(uppercase, `-`/spaces stripped) on both client and server.

| Package | Change |
|---|---|
| `shared/` | `pairCodeIssued` / `pairCodeSubmit`: pattern `^[2-9A-HJKMNP-Z]{8}$`, descriptions updated; regenerate types |
| `signaling-server/` | `PairingCodeStore` generator; normalise in `SignalingWebSocketHandler`; `PairingCodeStoreTest`, `PairingServiceTest`, `PairingRateLimitIntegrationTest` |
| `web-client/` | `CodeInput` → 8 cells, `inputMode="text"`, `autoCapitalize="characters"`, paste of `XXXX-XXXX`; `PairCode` auto-submits on the 8th; tests |
| `desktop-host/` | print as `XXXX-XXXX` |
| `docs/` | `ui-spec.md` PairCode row |

---

## 2. Postgres (activate the existing schema)

**Why not NoSQL:** the data is small but relational — users own devices,
pairings join two devices, "one active pairing per pair" is a uniqueness rule,
and deleting a device must cascade to its pairings. Postgres enforces all of
that (`V1__initial_schema.sql` already does); a document store would leave it
to application code. Anything genuinely free-form (device OS/version,
capabilities) goes in a `jsonb` column, so there is no flexibility lost.

- **Access layer: Spring `JdbcClient`, not JPA.** The domain types are
  immutable records behind hand-written ports (`DeviceRepository`,
  `PairingRepository`); JPA wants mutable entities and would leak into them.
- **Dependencies:** `spring-boot-starter-jdbc`, `postgresql`, `flyway-core` +
  `flyway-database-postgresql`; test: Testcontainers Postgres.
- **Adapter selection:** `repository/jdbc/Jdbc*Repository` when a datasource
  is configured; the `InMemory*` adapters stay for unit tests only.
- **Environments:** local = `signaling-server/compose.yaml` (Postgres 17);
  prod = Neon via `SPRING_DATASOURCE_URL` / `_USERNAME` / `_PASSWORD`.
- **Tests:** `JdbcDeviceRepositoryIT`, `JdbcPairingRepositoryIT`
  (Testcontainers) covering the partial unique index, revoke-then-re-pair, and
  cascade; existing integration tests run against Postgres. CI already has
  Docker on `ubuntu-latest`.
- Pairing codes, presence and sessions **stay in memory** (unchanged).

---

## 3. Accounts

**Model (decided):** an account *owns* devices. A device still enrols
anonymously and gets its credential exactly as today; signing in **binds that
device to the account** (`devices.user_id`). The device credential remains the
only session token — no separate session/JWT layer, and signing out = deleting
the device.

**Access (decided):** a signed-in phone may connect to any desktop **in the
same account** with no code. `verifyPairing` becomes "same `user_id`, or an
active pairing row". The pairing-code flow and `pairings` table stay, unused
by the UI for now, as the future mechanism for sharing a desktop with someone
else's account. The phone's device list comes from the account
(`GET /me/devices`) instead of local pairings.

**Sign-in (decided): Google only (OIDC ID token).**
- **Phone / browser:** Google Identity Services returns an ID token →
  `POST /auth/oidc {provider, idToken, nonce}`. The server
  verifies the signature against the provider's JWKS
  (`spring-security-oauth2-jose`'s `NimbusJwtDecoder`), checks `iss`, `aud`,
  `exp` and the nonce, upserts the user by `(provider, sub)`, and binds the
  calling device.
- **Desktop host:** no OAuth inside C++. The host asks the server for a
  short-lived, single-use **link request** (128-bit, 10 min) and opens the
  system browser at `web-client /link?req=…`. The user signs in there (or is
  already signed in), sees "Add *Long's MacBook* to your account?", confirms →
  `POST /auth/link {req}` binds the desktop that created the request; the
  server pushes `accountLinked` to the host over its WebSocket.
- **Accounts are keyed by `(provider, sub)`, never by email.** Emails can
  change hands, and keying on them is an account-takeover hole. Keeping
  `provider` in the key means another provider can be added later without a
  migration of existing users.
- **Setup you need to do:** a Google OAuth client ID (free), with the
  web-client origins as authorised JavaScript origins.

```
V2__accounts.sql
users
  id            uuid pk
  display_name  text
  created_at    timestamptz
  disabled_at   timestamptz
user_identities
  provider      enum('google')  -- extensible later
  subject       text            -- the ID token's `sub`
  user_id       uuid fk -> users.id on delete cascade
  email         text            -- display only, never a lookup key
  primary key (provider, subject)
devices.user_id   uuid fk -> users.id on delete cascade (nullable until signed in)
devices.metadata  jsonb    -- os, app version; free-form
audit_events
  id, user_id, device_id, kind ('signIn'|'deviceLinked'|'deviceRemoved'|'sessionStarted'|...),
  ip, created_at
```

Link requests live in memory like pairing codes (ephemeral by definition).

**Server (REST, alongside `DeviceController`):**
- `POST /auth/oidc`, `POST /auth/link-requests` (host), `POST /auth/link`
- `GET /me`, `GET /me/devices`, `DELETE /me/devices/{id}` — removing a device
  revokes its credential and closes its live socket (the lost-phone case)
- `connectRequest` requires both devices signed in to the same account (or a
  pairing row); unknown, other-account and unpaired all stay the same
  `notPaired` rejection.
- New WS message `accountLinked` in `shared/` (server + desktop-host + types).
- Config: `GOOGLE_CLIENT_ID`; a `dev` profile accepts a
  fake issuer so tests and local runs need no real Google account.
- Tests: token verification (bad signature, wrong `aud`, expired, replayed
  nonce) against a locally generated JWKS; link-request expiry/single-use;
  integration tests for each endpoint, same-account connect, cross-account
  rejection, and device removal killing a live session.

**web-client:** `SignIn` screen (Google button) and route guard,
`/link` confirm screen, `Devices` fed by the account, account + Remove device
+ sign out in `Settings`.

**Deferred:** Apple sign-in, email sign-in, passkeys, account deletion UI,
sharing a desktop with another account.

---

## 4. Desktop-host UI

**Toolkit (recommended): system webview** via `webview/webview` (MIT,
header-only; WKWebView on macOS, WebView2 on Windows) rendering a small React
app that reuses `web-client`'s tokens and components, plus a **native tray**
(`NSStatusItem` / `Shell_NotifyIcon`, ~150 lines each — the webview library
has no tray). The UI never touches capture, so the GPU-resident rule is
unaffected. Alternatives considered: Qt (large, LGPL, a second design
system), native per OS (two UIs to build), Dear ImGui (no accessibility,
non-native).

**Refactor first:** `runServe` in `main.cpp` (~450 lines) becomes a
`HostEngine` class with a state/event callback API, running on a worker
thread — macOS requires the UI on the main thread. `--headless` keeps today's
console mode for dev and tests.

**Screens** (from `ui-spec.md` host rows): `HostPermissionsMac`, `HostSignIn`
(new, needs step 3), `HostReady`, `HostPairingCode` (code + QR, rendered in
JS), `HostSessionActive` (who, how long, **Stop**), `HostDevices` (paired
phones, Revoke), `HostSettings` (start at login), `HostTray` (status, open,
stop session, quit).

**Protocol:** `HostDevices` shows the account's devices, which needs
`listDevices` / `deviceList` / `removeDevice` on the WebSocket (the host only
speaks WebSocket). Schema change → server + desktop-host (+ web-client types)
in the same PR. Until step 3 lands, `HostDevices` and `HostSignIn` render
against a stub.

**Files:** `desktop-host/ui/` (Vite + React, built and embedded as a
resource), `src/app/host_engine.{h,cpp}`, `src/ui/ui_bridge.{h,cpp}` (JSON
messages over `webview::bind`), `src/ui/tray_mac.mm`, `src/ui/tray_win.cpp`,
`.app` bundle target (also makes macOS permission grants stick to the app).
**Tests:** `HostEngine` state transitions, bridge message parsing (ctest);
UI components (vitest).

**Deferred:** installer, code signing/notarization, auto-update.

---

## Decisions (made 2026-11-14)

- **Access:** same account, no code. Pairing codes kept only for future sharing.
- **Sign-in:** Google only (OIDC). Apple and email sign-in deferred.
- **Host UI:** system webview + React, native tray.
