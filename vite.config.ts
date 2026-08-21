import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'

export default defineConfig({
  plugins: [react()],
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
