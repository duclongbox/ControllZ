include(FetchContent)

# ---------------------------------------------------------------------------
# libdatachannel — DTLS-SRTP media + data channels, without libwebrtc's build
# footprint (CLAUDE.md). We feed it already-hardware-encoded frames, so we need
# transport only. Pinned to a tag, never master.
#
# Kept enabled deliberately:
#   * media support  — required for H.264 RTP/SRTP.
#   * WebSocket client — the desktop's signaling client uses rtc::WebSocket
#     instead of pulling in a second networking library.
# ---------------------------------------------------------------------------

set(NO_EXAMPLES ON CACHE BOOL "" FORCE)
set(NO_TESTS ON CACHE BOOL "" FORCE)
set(USE_OPENSSL ON CACHE BOOL "" FORCE)

FetchContent_Declare(
    libdatachannel
    GIT_REPOSITORY https://github.com/paullouisageneau/libdatachannel.git
    GIT_TAG v0.24.5
    GIT_SHALLOW TRUE
)

# ---------------------------------------------------------------------------
# Catch2 v3 — unit tests for the module seams (encoder output format,
# packetizer), never the GPU pipeline itself.
# ---------------------------------------------------------------------------
FetchContent_Declare(
    Catch2
    GIT_REPOSITORY https://github.com/catchorg/Catch2.git
    GIT_TAG v3.15.3
    GIT_SHALLOW TRUE
)

# ---------------------------------------------------------------------------
# nlohmann/json — signaling messages only.
#
# Control plane exclusively: it parses and builds the small JSON envelopes in
# shared/schemas/ and never touches a pixel, so the GPU-resident capture path
# (CLAUDE.md) is unaffected. Header-only, so it costs build time and nothing at
# runtime. libdatachannel vendors this same library but only wires it up when
# its examples are enabled, which they are not.
# ---------------------------------------------------------------------------
set(JSON_BuildTests OFF CACHE BOOL "" FORCE)

FetchContent_Declare(
    nlohmann_json
    GIT_REPOSITORY https://github.com/nlohmann/json.git
    GIT_TAG v3.11.3
    GIT_SHALLOW TRUE
)

# ---------------------------------------------------------------------------
# libopus — the audio encoder.
#
# One portable encoder rather than per-platform ones: AudioToolbox on macOS
# can produce Opus, Media Foundation on Windows cannot, and a CPU encoder for
# 48 kHz stereo costs well under a millisecond per 20 ms frame. Audio is CPU
# data by nature, so the GPU-resident rule (CLAUDE.md) — which is about pixels
# — is not in play here. Static, no programs or tests, pinned to a tag.
# ---------------------------------------------------------------------------
set(OPUS_BUILD_SHARED_LIBRARY OFF CACHE BOOL "" FORCE)
set(OPUS_BUILD_TESTING OFF CACHE BOOL "" FORCE)
set(OPUS_BUILD_PROGRAMS OFF CACHE BOOL "" FORCE)
set(OPUS_INSTALL_PKG_CONFIG_MODULE OFF CACHE BOOL "" FORCE)
set(OPUS_INSTALL_CMAKE_CONFIG_MODULE OFF CACHE BOOL "" FORCE)

FetchContent_Declare(
    opus
    GIT_REPOSITORY https://github.com/xiph/opus.git
    GIT_TAG v1.5.2
    GIT_SHALLOW TRUE
)

# ---------------------------------------------------------------------------
# webview — the host window (src/ui/app_main.cpp).
#
# A thin wrapper over the OS's own web view (WKWebView, WebView2), so the
# window is a web page and the installer carries no browser engine. Used
# header-only. It draws the control-plane UI and nothing else: it never sees
# a frame, so the GPU-resident capture path (CLAUDE.md) is unaffected.
# Windows also needs the WebView2 SDK headers, which webview's own CMake
# fetches (the runtime itself ships with Windows 11 and current Windows 10).
# ---------------------------------------------------------------------------
if(APPLE OR WIN32)
    option(DESKTOPHOST_BUILD_APP "Build the windowed host app" ON)
else()
    set(DESKTOPHOST_BUILD_APP OFF)
endif()

if(DESKTOPHOST_BUILD_APP)
    set(WEBVIEW_BUILD_TESTS OFF CACHE BOOL "" FORCE)
    set(WEBVIEW_BUILD_EXAMPLES OFF CACHE BOOL "" FORCE)
    set(WEBVIEW_BUILD_DOCS OFF CACHE BOOL "" FORCE)
    set(WEBVIEW_INSTALL_DOCS OFF CACHE BOOL "" FORCE)
    set(WEBVIEW_INSTALL_TARGETS OFF CACHE BOOL "" FORCE)
    set(WEBVIEW_BUILD_SHARED_LIBRARY OFF CACHE BOOL "" FORCE)
    set(WEBVIEW_BUILD_STATIC_LIBRARY OFF CACHE BOOL "" FORCE)
    set(WEBVIEW_ENABLE_CHECKS OFF CACHE BOOL "" FORCE)
    set(WEBVIEW_ENABLE_PACKAGING OFF CACHE BOOL "" FORCE)

    FetchContent_Declare(
        webview
        GIT_REPOSITORY https://github.com/webview/webview.git
        GIT_TAG 0.12.0
        GIT_SHALLOW TRUE
    )
endif()

FetchContent_MakeAvailable(libdatachannel)

# libdatachannel declares option(BUILD_SHARED_LIBS ... ON), which lands in the
# cache and silently makes every later dependency a shared library too. For
# Catch2 that is harmless on macOS (rpath finds the dylib) but fatal on
# Windows, which has no rpath: the test runner exits with 0xC0000135 (DLL not
# found) the moment catch_discover_tests runs it. A normal variable shadows
# the cache entry for everything declared below.
set(BUILD_SHARED_LIBS OFF)
FetchContent_MakeAvailable(Catch2 nlohmann_json opus)
if(DESKTOPHOST_BUILD_APP)
    FetchContent_MakeAvailable(webview)
endif()
