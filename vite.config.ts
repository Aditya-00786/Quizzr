import { defineConfig, loadEnv, type Plugin, type ProxyOptions } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

/**
 * The local Supabase stack, behind the dev and preview servers' own origin.
 *
 * A page opened from anywhere but this laptop — a phone on the Wi-Fi, another
 * computer through an ngrok tunnel — cannot reach 127.0.0.1:54321: there,
 * 127.0.0.1 is the visitor's own machine. So both servers forward Supabase's
 * paths to the stack, and the client (src/data/client.ts) talks to its own
 * origin whenever it is not on loopback. One address carries the page and the
 * API, which is what lets a single tunnel serve both.
 *
 * Only when the configured Supabase is local; a hosted project is reached
 * directly and nothing is proxied.
 */
function localSupabaseProxy(supabaseUrl: string | undefined): Record<string, ProxyOptions> {
  if (!supabaseUrl) return {}
  let target: URL
  try {
    target = new URL(supabaseUrl)
  } catch {
    return {}
  }
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)) return {}
  const to = { target: target.origin, changeOrigin: true }
  return {
    '/auth/v1': to,
    '/rest/v1': to,
    '/functions/v1': to,
    '/storage/v1': to,
    '/realtime/v1': { ...to, ws: true },
  }
}

// ngrok's hostnames. Vite refuses requests addressed to any host it does not
// know (a DNS-rebinding guard), so tunnel hosts are named here; nothing else is
// added.
const TUNNEL_HOSTS = ['.ngrok-free.app', '.ngrok-free.dev', '.ngrok.app', '.ngrok.dev', '.ngrok.io']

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

export default defineConfig(({ mode }) => {
  const proxy = localSupabaseProxy(loadEnv(mode, __dirname, 'VITE_').VITE_SUPABASE_URL)
  return {
    plugins: [react(), devPersonas()],
    server: { proxy, allowedHosts: TUNNEL_HOSTS },
    preview: { proxy, allowedHosts: TUNNEL_HOSTS },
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
            // ExcelJS is large and only staff importing or exporting a bank load
            // it, on demand; without this it would ride in the shared vendor chunk
            // every phone downloads.
            if (id.includes('exceljs')) return 'sheets'
            if (id.includes('node_modules')) return 'vendor'
            return undefined
          },
        },
      },
    },
  }
})
