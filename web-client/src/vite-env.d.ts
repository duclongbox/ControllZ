/// <reference types="vite/client" />

/** Injected by vite.config.ts from package.json. */
declare const __APP_VERSION__: string

interface ImportMetaEnv {
  /** Google OAuth client id for sign-in. The same value as the server's GOOGLE_CLIENT_ID. */
  readonly VITE_GOOGLE_CLIENT_ID?: string
}
