#!/usr/bin/env node
/**
 * Opens the running dev or preview server to the internet through ngrok, so
 * Quizzr can be tried on another computer without hosting it.
 *
 *   node scripts/tunnel.mjs dev        tunnel to the dev server     (port 5173)
 *   node scripts/tunnel.mjs preview    tunnel to the preview server (port 4173)
 *
 * Start the server first (npm run dev, or npm run build && npm run preview).
 * The page and the Supabase API travel through the same tunnel: the server
 * forwards Supabase's paths to the local stack (vite.config.ts), so the stack
 * itself is never exposed directly.
 *
 * Read from .env.local / .env (never prefixed VITE_, so never in a bundle):
 *
 *   NGROK_URL         your free static domain, e.g. https://name.ngrok-free.app.
 *                     Without it ngrok picks a new random address every time,
 *                     which Google sign-in cannot follow (its redirect URI must
 *                     be registered in advance).
 *   NGROK_BASIC_AUTH  user:password. Asks every visitor for it before anything
 *                     loads. Recommended: a tunnel is reachable by anyone who
 *                     has the address, and the dev server's Dev sign-in lets
 *                     anyone act as the demo accounts.
 *
 * The ngrok account token is NOT read from here: run `ngrok config
 * add-authtoken <token>` once, and ngrok keeps it in its own config.
 */

import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const PORTS = { dev: 5173, preview: 4173 }

function loadEnv() {
  // .env.local wins over .env, matching Vite's own precedence; the shell wins
  // over both.
  const env = {}
  for (const file of ['.env', '.env.local']) {
    let text
    try {
      text = readFileSync(join(ROOT, file), 'utf8')
    } catch {
      continue
    }
    for (const line of text.split('\n')) {
      const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line)
      if (match) env[match[1]] = match[2].replace(/^["']|["']$/g, '')
    }
  }
  return { ...env, ...process.env }
}

const which = process.argv[2]
const port = PORTS[which]
if (!port) {
  console.error('Usage: node scripts/tunnel.mjs dev|preview')
  process.exit(1)
}

const env = loadEnv()
const args = ['http', `http://localhost:${port}`]

const url = env.NGROK_URL?.trim()
if (url) args.push('--url', url.startsWith('http') ? url : `https://${url}`)

// Basic auth goes in as a Traffic Policy, written to a private temp file for
// the life of the tunnel so the password is never on the command line.
let policyDir = null
const basicAuth = env.NGROK_BASIC_AUTH?.trim()
if (basicAuth) {
  if (!/^[^:\s]+:\S{8,}$/.test(basicAuth)) {
    console.error('NGROK_BASIC_AUTH must be user:password, with a password of at least 8 characters.')
    process.exit(1)
  }
  policyDir = mkdtempSync(join(tmpdir(), 'quizzr-ngrok-'))
  const policy = join(policyDir, 'policy.json')
  writeFileSync(
    policy,
    JSON.stringify({
      on_http_request: [{ actions: [{ type: 'basic-auth', config: { credentials: [basicAuth] } }] }],
    }),
    { mode: 0o600 },
  )
  args.push('--traffic-policy-file', policy)
}

const cleanUp = () => {
  if (policyDir) rmSync(policyDir, { recursive: true, force: true })
  policyDir = null
}

console.log(`Tunnelling the ${which} server (localhost:${port})${url ? ` to ${url}` : ''}.`)
if (!basicAuth) {
  console.log('No NGROK_BASIC_AUTH set: anyone with the address can open it.')
}
if (!url) {
  console.log('No NGROK_URL set: the address is random, and Google sign-in will not work on it.')
}
console.log('Ctrl+C stops the tunnel.\n')

const child = spawn('ngrok', args, { stdio: 'inherit' })
child.on('error', (error) => {
  cleanUp()
  console.error(
    error.code === 'ENOENT' ? 'ngrok is not installed. Run: brew install ngrok' : String(error),
  )
  process.exit(1)
})
child.on('exit', (code) => {
  cleanUp()
  process.exit(code ?? 0)
})
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => child.kill(signal))
}
