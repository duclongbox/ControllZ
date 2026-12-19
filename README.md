# RemoteHost

Remote control of a desktop from any browser — a phone, a tablet or another
computer. The client (a PWA in the browser, called the "phone" in the protocol
whatever the device is) receives a WebRTC video stream of the desktop screen
and sends touch, mouse and keyboard input back over WebRTC DataChannels. The backend only brokers session setup — video and input
never touch our servers once a session is established.

- Architecture and message catalog: [`docs/system-design.md`](docs/system-design.md)
- Milestone scope and acceptance criteria: [`docs/implementation-plan.md`](docs/implementation-plan.md)
- Architecture invariants (read before changing anything): [`CLAUDE.md`](CLAUDE.md)

## Packages

| Path | Stack | What it is |
|---|---|---|
| `web-client/` | React + TypeScript, Vite | PWA phone client — renders the video, captures touch input |
| `signaling-server/` | Java 25 + Spring Boot 4.1 | WebSocket signaling, pairing/identity, presence |
| `desktop-host/` | C++20 / Objective-C++, libdatachannel | Screen capture, hardware encode, WebRTC host |
| `shared/` | JSON Schema | Message-schema source of truth; both sides generate types from it |

## Prerequisites

macOS on Apple Silicon (Windows setup is in its own section below), plus:

```bash
brew install cmake ninja pkg-config openssl@3
```

Node ≥ 22.12, JDK 25, and full Xcode (for the ScreenCaptureKit and
VideoToolbox SDKs).

##  Mac commands

```bash
# web-client — pick ONE, they are mutually exclusive:
#
#   npm run dev          direct LAN access Add
#                        HTTPS=1 for a secure context, which service workers
#                        and the PWA install prompt both require.
#   npm run dev:tunnel   access through the tunnel URL only. This pins the HMR
#                        socket to wss://<host>:443, so loading the LAN address
#                        under it fails with ERR_CONNECTION_REFUSED and an
#                        uncaught "WebSocket closed without opened".
cd web-client && npm install && npm run dev:tunnel

# Google sign-in (one-time) — both sides need the same OAuth client id ("Web
# application" type; add http://localhost:5173 and your tunnel URL as
# Authorized JavaScript origins). Only the client id: there is no client
# secret anywhere in this project, and one must never go in a VITE_ variable.
cp web-client/.env.example web-client/.env.local     # then set VITE_GOOGLE_CLIENT_ID
export GOOGLE_CLIENT_ID=<the same client id>         # in the signaling-server shell

# TURN relay (optional) — the fallback for networks where the two devices
# cannot reach each other directly (cellular, hotel and office Wi-Fi). Create a
# TURN key in the Cloudflare dashboard (Realtime > TURN) and give the server
# its id and API token. Without them sessions are direct-only, as before.
export TURN_KEY_ID=<turn key id>                     # in the signaling-server shell
export TURN_KEY_API_TOKEN=<turn key api token>       # a secret: never commit it
# To prove the relay works on a network where a direct route would win, open
# the web client with ?forceRelay=1 (per tab; ?forceRelay=0 turns it off). The
# viewer shows "Relayed" and the stats read "relay".

# signaling-server — http://localhost:8080, health at /actuator/health
# It needs Postgres; compose.yaml starts one matching the defaults (Docker).
# Tests do not need it: they start their own embedded Postgres.
cd signaling-server && docker compose up -d
cd signaling-server && ./mvnw spring-boot:run

# the tunnel — ngrok rather than cloudflared. Cloudflare Tunnel needs outbound
# port 7844, which guest and public Wi-Fi routinely block; the symptom is a
# Cloudflare "Error 1033" page while the local dev server is perfectly healthy.
# ngrok runs over 443, so it survives those networks.
cd web-client
brew install --cask ngrok
ngrok config add-authtoken <token>   # one-time, from dashboard.ngrok.com
npm run tunnel                       # = ngrok http 5173

# First visit on the phone shows ngrok's ERR_NGROK_6024 warning page instead of
# the app — tap "Visit Site" once; a cookie then suppresses it for 7 days. Use
# the tunnel URL on every network, including your own Wi-Fi: it is the one
# address that works everywhere, so nothing needs reconfiguring per network.

# ngrok's free tier allows 20k requests/month, and the dev server spends
# hundreds of them per phone reload (one request per module). For a long phone
# session, tunnel a production build instead — a handful of requests:
cd web-client && npm run build && npm run preview     
cd web-client && npm run tunnel:preview               
cd desktop-host && cmake --preset debug && cmake --build --preset debug
./build/debug/desktop-host --serve --name "Studio Mac"     # console host
open "./build/debug/Remote Host.app"                       # or the windowed app (tray + window)
# the app takes the same --signaling / --web-url / --name / --stun; pass them with:
#   open "./build/debug/Remote Host.app" --args --signaling ws://host:8080/ws
# through a tunnel, point both at it (wss for the signaling address):
#   open "./build/debug/Remote Host.app" --args \
#     --signaling wss://<signaling-tunnel-host>/ws --web-url https://<web-tunnel-host>
# the app's UI lives in desktop-host/ui and is embedded at build time, so
# rebuild desktop-host after changing it. To work on it in a browser:
cd desktop-host/ui && npm install && npm run dev -- --port 5174   # also: lint / test / build
# restart validated devices:
rm ~/.remotehost/desktop-identity.json

# desktop-host

```

## Windows commands (PowerShell, Windows 10 1903+ / 11)

Everything that runs on a Mac runs on Windows too: the web client, the
signaling server, and the host — both the console host (`desktop-host.exe`)
and the windowed app with a tray icon (`RemoteHost.exe`).

```powershell
# 1. One-time setup
winget install Git.Git Kitware.CMake OpenJS.NodeJS.LTS
winget install Microsoft.VisualStudio.2022.BuildTools --override "--quiet --wait --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
git clone https://github.com/microsoft/vcpkg C:\vcpkg
C:\vcpkg\bootstrap-vcpkg.bat
# Optional when vcpkg is at C:\vcpkg (the build finds it there). Needed if it
# lives elsewhere. setx only affects NEW windows, so set it for this one too:
setx VCPKG_ROOT C:\vcpkg
$env:VCPKG_ROOT = "C:\vcpkg"
# Only to run the signaling server on this PC as well: JDK 25 and Docker Desktop.

git clone https://github.com/duclongbox/ControllZ.git
cd ControllZ

# 2. Google sign-in (one-time) — the same client id on both sides, as on a Mac.
# Only the client id: never a client secret.
Copy-Item web-client\.env.example web-client\.env.local   # then set VITE_GOOGLE_CLIENT_ID
$env:GOOGLE_CLIENT_ID = "<the same client id>"            # in the signaling-server window
# TURN relay (optional, see the Mac section): same two variables.
$env:TURN_KEY_ID = "<turn key id>"
$env:TURN_KEY_API_TOKEN = "<turn key api token>"

# 3. signaling-server — http://localhost:8080 (needs Postgres; Docker Desktop)
cd signaling-server
docker compose up -d
.\mvnw.cmd spring-boot:run

# 4. web-client — http://localhost:5173
cd web-client
npm install
npm run dev
# `npm run dev:tunnel` sets its variable the Unix way and fails on Windows.
# The equivalent here:
$env:TUNNEL = "1"; npx vite
npm run tunnel                       # = ngrok http 5173 (winget install ngrok.ngrok)

# 5. desktop-host — build and test (the first configure also builds OpenSSL
# via vcpkg: minutes). Node is what embeds the app's UI; without it the app
# still builds, around a page saying the UI is missing.
cd desktop-host
cmake --preset windows-release
cmake --build --preset windows-release
ctest --preset windows-release

# 6. Run the app: a window plus an icon in the notification area. Closing the
# window keeps it running; quit from the tray icon.
$app = ".\build\windows-release\RelWithDebInfo\RemoteHost.exe"
& $app
# the same flags as on a Mac: --signaling / --web-url / --name / --stun
& $app --signaling ws://<signaling-host-ip>:8080/ws --web-url http://<web-host-ip>:5173
& $app --signaling wss://<signaling-tunnel-host>/ws --web-url https://<web-tunnel-host>
# Allow it through the Windows Firewall when prompted.

# Or the console host, one step at a time
$exe = ".\build\windows-release\RelWithDebInfo\desktop-host.exe"
& $exe --test-pattern --seconds 5 --record test.h264          # encoder only
& $exe --seconds 5 --record screen.h264                       # real screen capture
& $exe --serve --signaling ws://<signaling-host-ip>:8080/ws   # stream to the phone
# --display 2 picks the second monitor.

# the app's UI in a browser (as on a Mac):
cd desktop-host\ui; npm install; npm run dev -- --port 5174

# restart validated devices:
Remove-Item $env:USERPROFILE\.remotehost\desktop-identity.json
```

Troubleshooting:

- **`Could not find toolchain file: "/scripts/buildsystems/vcpkg.cmake"`**:
  an older checkout read `VCPKG_ROOT` from the preset, and it was empty in
  that window. Pull the latest branch, then reconfigure with
  `cmake --preset windows-release --fresh`.
- **`vcpkg not found`**: vcpkg is not at `C:\vcpkg` and `VCPKG_ROOT` is not
  set in this window. Run `$env:VCPKG_ROOT = "<path to vcpkg>"` and configure again.
- **`No CMAKE_CXX_COMPILER could be found`** / **`could not find any instance
  of Visual Studio`**: the C++ workload of Build Tools is missing. Re-run the
  second `winget` line. Any Visual Studio 2022 or newer works: the preset uses
  whichever version is installed.

## Target repository structure

End state of Milestone 0. Files marked `←` are the ones you actually
hand-write; everything else comes from a generator.

```
RemoteHost/
├── CLAUDE.md                      ← moved from Docs/ (§1.1)
├── README.md                      ← what this is, how to run each package
├── .gitignore                     ←
├── .gitattributes                 ←
├── .editorconfig                  ← shared indent/EOL rules across 3 languages
├── .github/
│   └── workflows/ci.yml           ← one job per package (§7)
│
├── docs/
│   ├── system-design.md
│   ├── implementation-plan.md
│   └── setup.md                   ← this file
│
├── shared/                        # message-schema source of truth
│   ├── README.md                  ← documents the codegen flow
│   └── schemas/                   # empty in M0; first schema lands in M1
│       └── .gitkeep
│
├── web-client/                    # PWA phone client — React + TS + Vite
│   ├── package.json               # scripts: dev lint test test:e2e build
│   ├── vite.config.ts             # + basic-ssl and host:true for phone testing (§6.1)
│   ├── tsconfig.json / tsconfig.app.json / tsconfig.node.json
│   ├── eslint.config.js
│   ├── playwright.config.ts
│   ├── index.html
│   ├── public/
│   ├── src/
│   │   ├── main.tsx
│   │   ├── App.tsx                # M0: renders a version string, nothing more
│   │   └── vite-env.d.ts
│   ├── tests/                     # Vitest unit tests
│   └── e2e/                       # Playwright specs
│
├── signaling-server/              # Java 25 + Spring Boot 4.1
│   ├── pom.xml                    # + spotless (lint) bound to verify
│   ├── mvnw / mvnw.cmd / .mvn/
│   └── src/
│       ├── main/java/com/remotehost/signaling/
│       │   └── SignalingServerApplication.java
│       ├── main/resources/application.yaml
│       └── test/java/com/remotehost/signaling/
│           └── SignalingServerApplicationTests.java
│
└── desktop-host/                  # C++20 / Objective-C++ native host
    ├── CMakeLists.txt             ←
    ├── CMakePresets.json          ← IDEA/CLion picks these up automatically
    ├── cmake/Dependencies.cmake   ← FetchContent: libdatachannel, Catch2
    ├── include/desktophost/       # public headers for the 4 module seams
    ├── src/
    │   └── main.cpp               # M0: prints version, exits
    └── tests/
        └── smoke_test.cpp
```
