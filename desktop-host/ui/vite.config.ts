import { defineConfig } from 'vitest/config'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'

// The built page is compiled into the host binary and handed to the webview
// as a string (desktop-host/cmake/HostApp.cmake), so it has to be ONE file
// with every script and style inline, and it must never need the network.
// The policy below makes the second half a property of the page rather than
// a habit: nothing but its own inline code and data: images can load.
//
// Build only — the dev server needs its module requests and HMR socket.
// font-src data: is the embedded display face (see the @font-face in app.css).
const csp =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:"

function contentSecurityPolicy(): Plugin {
  return {
    name: 'host-ui-csp',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: csp },
        injectTo: 'head-prepend',
      },
    ],
  }
}

// Folds the bundle's script and stylesheet into index.html and drops the
// separate files, leaving the one self-contained page the embed step wants.
function singleFile(): Plugin {
  return {
    name: 'host-ui-single-file',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const page = bundle['index.html']
      if (!page || page.type !== 'asset') {
        throw new Error('host-ui-single-file: index.html is missing from the bundle')
      }
      let html = String(page.source)
      for (const [name, file] of Object.entries(bundle)) {
        if (file.type === 'chunk') {
          const tag = new RegExp(`<script[^>]*src="\\./${name}"[^>]*></script>`)
          if (!tag.test(html)) throw new Error(`host-ui-single-file: no <script> for ${name}`)
          // A literal </script> inside the code would end the element early.
          const code = file.code.replaceAll('</script', '<\\/script')
          html = html.replace(tag, () => `<script type="module">${code}</script>`)
          delete bundle[name]
        } else if (name.endsWith('.css')) {
          const tag = new RegExp(`<link[^>]*href="\\./${name}"[^>]*>`)
          if (!tag.test(html)) throw new Error(`host-ui-single-file: no <link> for ${name}`)
          html = html.replace(tag, () => `<style>${String(file.source)}</style>`)
          delete bundle[name]
        }
      }
      page.source = html
    },
  }
}

export default defineConfig({
  plugins: [react(), singleFile(), contentSecurityPolicy()],
  base: './',
  build: {
    cssCodeSplit: false,
    // Anything imported as an asset becomes a data: URI instead of a file.
    assetsInlineLimit: Number.MAX_SAFE_INTEGER,
  },
  server: {
    port: 5174,
    // The design tokens are imported from web-client, outside this root.
    fs: { allow: ['../..'] },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/**/*.test.{ts,tsx}'],
  },
})
