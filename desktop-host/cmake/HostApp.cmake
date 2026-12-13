# The windowed host app. Included from the top-level CMakeLists.txt when
# DESKTOPHOST_BUILD_APP is on.

set(DESKTOPHOST_DEFAULT_SIGNALING_URL "ws://localhost:8080/ws" CACHE STRING
    "Signaling server the app connects to when started with no arguments")
set(DESKTOPHOST_DEFAULT_WEB_URL "http://localhost:5173" CACHE STRING
    "Web client the app's sign-in links point at when started with no arguments")

# ---------------------------------------------------------------------------
# The UI: desktop-host/ui is a Vite + React app that builds to ONE html file
# (scripts and styles inlined), which is compiled into the binary. The window
# therefore loads nothing from disk or the network.
#
# Building it needs Node. Without npm the app still builds, around a page that
# says so, rather than failing a C++ build over a JavaScript toolchain.
# ---------------------------------------------------------------------------
set(_ui_dir "${CMAKE_CURRENT_SOURCE_DIR}/ui")
set(_ui_html "${_ui_dir}/dist/index.html")
set(_ui_cpp "${CMAKE_CURRENT_BINARY_DIR}/generated/ui_html.cpp")

# npm.cmd first: on Windows the install also ships an extensionless `npm`
# shell script, which find_program would pick and CreateProcess cannot run.
find_program(DESKTOPHOST_NPM NAMES npm.cmd npm)
option(DESKTOPHOST_BUILD_UI "Build the host UI with npm and embed it" ON)

if(DESKTOPHOST_BUILD_UI AND DESKTOPHOST_NPM AND EXISTS "${_ui_dir}/package.json")
    file(GLOB_RECURSE _ui_sources CONFIGURE_DEPENDS
        "${_ui_dir}/src/*"
        # The design tokens are web-client's; the host UI imports them.
        "${CMAKE_CURRENT_SOURCE_DIR}/../web-client/src/styles/tokens.css")
    # npm is a script that looks `node` up on PATH. An IDE or a build started
    # from a login-less shell may not have it there (nvm, fnm), so the
    # directory npm was found in — where node lives too — goes first.
    get_filename_component(_npm_dir "${DESKTOPHOST_NPM}" DIRECTORY)
    if(WIN32)
        # Forward slashes throughout. A PATH entry ending in a backslash
        # (Windows ships one: ...\WindowsPowerShell\v1.0\) lands right before
        # a closing quote in the generated command line, where `\"` reads as
        # an escaped quote: the rest of the line, npm included, is swallowed
        # into PATH and the build fails with "no such file or directory".
        file(TO_CMAKE_PATH "$ENV{PATH}" _env_path)
        set(_ui_path "${_npm_dir};${_env_path}")
        string(REPLACE ";" "\\;" _ui_path "${_ui_path}")
    else()
        set(_ui_path "${_npm_dir}:$ENV{PATH}")
    endif()
    set(_npm "${CMAKE_COMMAND}" -E env "PATH=${_ui_path}" "${DESKTOPHOST_NPM}")
    add_custom_command(
        OUTPUT "${_ui_html}"
        COMMAND ${_npm} ci --no-audit --no-fund
        COMMAND ${_npm} run build
        WORKING_DIRECTORY "${_ui_dir}"
        DEPENDS ${_ui_sources}
                "${_ui_dir}/package.json"
                "${_ui_dir}/package-lock.json"
                "${_ui_dir}/vite.config.ts"
                "${_ui_dir}/index.html"
        COMMENT "Building the host UI (npm ci && npm run build)"
        VERBATIM
    )
    set(_ui_input "${_ui_html}")
else()
    message(STATUS "Host UI: npm not found or disabled — embedding the fallback page")
    set(_ui_input "${CMAKE_CURRENT_SOURCE_DIR}/src/ui/fallback.html")
endif()

add_custom_command(
    OUTPUT "${_ui_cpp}"
    COMMAND "${CMAKE_COMMAND}"
            "-DINPUT=${_ui_input}" "-DOUTPUT=${_ui_cpp}"
            -DSYMBOL=kUiHtml -DNAMESPACE=desktophost::ui
            -P "${CMAKE_CURRENT_SOURCE_DIR}/cmake/EmbedFile.cmake"
    DEPENDS "${_ui_input}" "${CMAKE_CURRENT_SOURCE_DIR}/cmake/EmbedFile.cmake"
    COMMENT "Embedding the host UI"
    VERBATIM
)

# ---------------------------------------------------------------------------
# The executable
# ---------------------------------------------------------------------------
set(_app_sources src/ui/app_main.cpp "${_ui_cpp}")

if(APPLE)
    # A bundle, not a bare binary: macOS attaches the Screen Recording and
    # Accessibility grants to the app's identity, shows its name in those
    # lists, and only a bundle can register itself to start at login.
    add_executable(remote-host MACOSX_BUNDLE ${_app_sources} src/ui/platform_mac.mm)
    set_source_files_properties(src/ui/platform_mac.mm PROPERTIES COMPILE_OPTIONS "-fobjc-arc")
    set_target_properties(remote-host PROPERTIES
        OUTPUT_NAME "Remote Host"
        MACOSX_BUNDLE_INFO_PLIST "${CMAKE_CURRENT_SOURCE_DIR}/src/ui/Info.plist.in"
    )
    target_link_libraries(remote-host PRIVATE
        "-framework AppKit"
        "-framework ServiceManagement"
    )
    # Same reason as desktop-host's signature above: without a stable identity
    # every rebuild is a new app to TCC and the grants are asked for again.
    add_custom_command(TARGET remote-host POST_BUILD
        COMMAND codesign --force --sign - --identifier com.remotehost.app
                "$<TARGET_BUNDLE_DIR:remote-host>"
        COMMENT "Ad-hoc codesigning Remote Host.app (keeps the TCC grants)"
        VERBATIM
    )
elseif(WIN32)
    # WIN32 subsystem so no console window opens behind the app; the entry
    # point stays the ordinary main().
    add_executable(remote-host WIN32 ${_app_sources} src/ui/platform_win.cpp
        # The same per-monitor DPI manifest as the console host: the capture
        # and input code is shared, and so is its need for physical pixels.
        src/platform/win/desktop-host.manifest)
    set_target_properties(remote-host PROPERTIES OUTPUT_NAME "RemoteHost")
    target_link_options(remote-host PRIVATE /ENTRY:mainCRTStartup)
    target_compile_options(remote-host PRIVATE /utf-8 /EHsc)
    target_compile_definitions(remote-host PRIVATE
        WIN32_LEAN_AND_MEAN NOMINMAX UNICODE _UNICODE
        _WIN32_WINNT=0x0A00 NTDDI_VERSION=0x0A000007)
    target_link_libraries(remote-host PRIVATE comctl32 shell32 advapi32)
endif()

target_include_directories(remote-host PRIVATE src/ui)
target_compile_definitions(remote-host PRIVATE
    "DESKTOPHOST_DEFAULT_SIGNALING_URL=\"${DESKTOPHOST_DEFAULT_SIGNALING_URL}\""
    "DESKTOPHOST_DEFAULT_WEB_URL=\"${DESKTOPHOST_DEFAULT_WEB_URL}\"")
target_link_libraries(remote-host PRIVATE desktophost_core webview::core)
