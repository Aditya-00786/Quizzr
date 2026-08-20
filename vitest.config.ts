import { defineConfig } from 'vitest/config'
import { resolve } from 'node:path'

export default defineConfig({
  test: {
    globals: true,
    include: ['tests/**/*.test.ts'],
    // The integration suite talks to a live Supabase project and needs
    // credentials; it runs from `npm run test:rls`, not from the default gate.
    exclude: ['tests/integration/**'],
    environment: 'node',
  },
  resolve: {
    alias: {
      '@core': resolve(__dirname, 'src/core'),
      '@data': resolve(__dirname, 'src/data'),
      '@ui': resolve(__dirname, 'src/ui'),
    },
  },
})
