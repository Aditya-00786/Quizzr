/**
 * Runs the integration suites against the HOSTED project.
 *
 * Why this exists: vitest.integration.config.ts loads env via Vite's loadEnv,
 * which reads .env AND .env.local, with .env.local winning. That is correct for
 * `npm run dev` — local development should point at the local stack — but it
 * means `npm run test:rls` silently tests the local database even when you meant
 * the hosted one.
 *
 * This reads .env only, passes those values as real environment variables (which
 * the config lets win over anything in a file), and never prints them.
 */

import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'

const wanted = ['SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY']

const env = {}
for (const line of readFileSync('.env', 'utf8').split('\n')) {
  if (!line.includes('=') || line.trim().startsWith('#')) continue
  const i = line.indexOf('=')
  const key = line.slice(0, i).trim()
  const value = line
    .slice(i + 1)
    .trim()
    .replace(/^["']|["']$/g, '')
  if (wanted.includes(key)) env[key] = value
}

// The anon key is only present under its VITE_ name in .env.example's layout, so
// accept either spelling rather than failing on a naming detail.
if (!env.SUPABASE_ANON_KEY) {
  for (const line of readFileSync('.env', 'utf8').split('\n')) {
    if (line.trim().startsWith('VITE_SUPABASE_ANON_KEY=')) {
      env.SUPABASE_ANON_KEY = line.slice(line.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '')
    }
  }
}

const missing = wanted.filter((k) => !env[k])
if (missing.length > 0) {
  console.error(`.env is missing: ${missing.join(', ')}`)
  process.exit(1)
}

const host = new URL(env.SUPABASE_URL).host
console.log(`Running integration suites against ${host}\n`)

const child = spawn(
  'npx',
  ['vitest', 'run', '--config', 'vitest.integration.config.ts', ...process.argv.slice(2)],
  { stdio: 'inherit', env: { ...process.env, ...env } },
)
child.on('exit', (code) => process.exit(code ?? 1))
