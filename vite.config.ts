import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * Serves the demo accounts written by `scripts/seed-dev.mjs` to the dev sign-in
 * panel.
 *
 * It lives at the repo root and is served by this middleware rather than sitting
 * in `public/`, because Vite copies `public/` verbatim into `dist/` — the demo
 * password did ship in a production build until this replaced that approach.
 * `apply: 'serve'` means there is no build path for it to travel down at all,
 * which is a stronger guarantee than remembering to gitignore it.
 */
function devPersonas(): Plugin {
  return {
    name: 'quizzr-dev-personas',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/dev-personas.json', (_req, res) => {
        try {
          res.setHeader('Content-Type', 'application/json')
          res.end(readFileSync(resolve(__dirname, '.dev-personas.json'), 'utf8'))
        } catch {
          // Not seeded. The panel treats this as "no personas" and shows only
          // the email and password fields.
          res.statusCode = 404
          res.end('{}')
        }
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), devPersonas()],
  resolve: {
    alias: {
      '@core': resolve(__dirname, 'src/core'),
      '@data': resolve(__dirname, 'src/data'),
      '@ui': resolve(__dirname, 'src/ui'),
    },
  },
  build: {
    // §13 budgets the phone bundle at 250 KB gzipped. Warn well before that so a
    // careless import shows up in review rather than in a lecture theatre.
    chunkSizeWarningLimit: 300,
    rollupOptions: {
      output: {
        manualChunks(id) {
          // KaTeX is needed on the phone (questions carry LaTeX), but it is the
          // single largest dependency — isolating it keeps it cacheable and
          // makes its cost visible in the build output.
          if (id.includes('katex')) return 'katex'
          // Everything admin-only stays out of the student's critical path.
          // qrcode.react is used only by the projector, which no phone loads.
          if (id.includes('papaparse') || id.includes('qrcode')) return 'admin-vendor'
          if (id.includes('node_modules')) return 'vendor'
          return undefined
        },
      },
    },
  },
})
