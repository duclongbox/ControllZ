import { useNavigate } from 'react-router-dom'
import { Banner } from '../components/Banner'
import { Button } from '../components/Button'
import { Bullets, Code, DocPage, FootNote, P, Section, Steps } from './DocPage'
import styles from './doc.module.css'

/**
 * What to do on the computer, and how to get this page onto a home screen.
 *
 * There is nothing to download yet, and this page says so rather than
 * presenting a button that 404s. It is also where the iOS install path lives:
 * Safari never fires `beforeinstallprompt`, so the only honest answer there is
 * instructions.
 */
export function Install() {
  const navigate = useNavigate()

  return (
    <DocPage
      navTitle="Install"
      title="Getting the desktop app"
      lede="RemoteHost streams from an app that runs on the computer you want to reach. The phone side is this page — there is nothing to install here."
    >
      <Banner tone="info" icon="download" title="No packaged build yet">
        The desktop app is pre-release and is not signed or notarised, so there is no installer to
        download. For now it is built from source.
      </Banner>

      <Section heading="Build it on the computer">
        <P>
          It runs on macOS 13 or later (Apple Silicon) and on Windows 10 version 1903 or later. Both
          builds produce the same app: a window, plus an icon in the menu bar or the notification
          area.
        </P>
        <P>
          <strong>macOS</strong>
        </P>
        <Code>{`brew install cmake ninja pkg-config openssl@3
git clone <repo> && cd RemoteHost/desktop-host
cmake --preset debug && cmake --build --preset debug
open "build/debug/Remote Host.app"`}</Code>
        <FootNote>Full Xcode is required — the ScreenCaptureKit and VideoToolbox SDKs are not in the command line tools.</FootNote>
        <P>
          <strong>Windows</strong> (PowerShell)
        </P>
        <Code>{`git clone <repo>; cd RemoteHost\\desktop-host
cmake --preset windows-release
cmake --build --preset windows-release
.\\build\\windows-release\\RelWithDebInfo\\RemoteHost.exe`}</Code>
        <FootNote>Needs the Visual Studio C++ build tools, CMake, vcpkg and Node first — the README lists the one-time setup commands.</FootNote>
      </Section>

      <Section heading="Permissions macOS will ask for">
        <Bullets
          items={[
            <>
              <strong>Screen Recording</strong> — without it the capture is a black frame. Granting
              it requires quitting and reopening the app; macOS does not apply it live.
            </>,
            <>
              <strong>Accessibility</strong> — needed only for sending touches back. Video works
              without it; the cursor will not move.
            </>,
          ]}
        />
        <P>Windows asks for neither. It may ask once to allow the app through the firewall.</P>
      </Section>

      <Section heading="Then add it to your account, once">
        <Steps
          items={[
            {
              title: 'Open the desktop app',
              body: <>It opens your browser at a RemoteHost page for adding that computer.</>,
            },
            {
              title: 'Sign in and confirm',
              body: (
                <>
                  Use the same Google account as on this phone, then press Add. The link works once
                  and lasts ten minutes.
                </>
              ),
            },
            {
              title: 'Never again',
              body: (
                <>
                  The computer stays on your account. It shows up on every phone signed in to it,
                  with no code to type.
                </>
              ),
            },
          ]}
        />
      </Section>

      <Section heading="Add this page to your home screen">
        <P>
          It then opens full screen, without browser chrome eating the top of the stream. Nothing is
          downloaded — it is the same page, launched like an app.
        </P>
        <Bullets
          items={[
            <>
              <strong>iPhone, Safari</strong> — Share, then “Add to Home Screen”. Safari has no
              install prompt; this is the only route.
            </>,
            <>
              <strong>Android, Chrome</strong> — the menu offers “Install app”, or accept the prompt
              when it appears.
            </>,
          ]}
        />
      </Section>

      <div className={styles.actions}>
        <Button label="Enter a pairing code" full onClick={() => navigate('/pair/code')} />
        <Button
          label="How it works"
          variant="secondary"
          full
          onClick={() => navigate('/landing')}
        />
      </div>
    </DocPage>
  )
}
