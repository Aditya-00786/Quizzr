import { defineConfig, loadEnv } from 'vite'
import { resolve } from 'node:path'

// Load the whole .env (no prefix filter) into the test process, so the harness
// can read SUPABASE_SERVICE_ROLE_KEY without a dotenv dependency.
//
// Anything already in the real environment wins, so a one-off run against a
// local `supabase start` stack can override .env from the command line instead
// of editing it.
const env = Object.fromEntries(
  Object.entries(loadEnv('', process.cwd(), '')).filter(([key]) => !process.env[key]),
)

export default defineConfig({
  test: {
    globals: true,
    include: ['tests/integration/**/*.test.ts'],
    environment: 'node',
    // Personas share one seeded course; running files in parallel would let one
    // suite's teardown pull the rug from under another.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env,
  },
  resolve: {
    alias: {
      '@core': resolve(__dirname, 'src/core'),
      '@data': resolve(__dirname, 'src/data'),
    },
  },
})
