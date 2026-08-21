import js from '@eslint/js'
import tseslint from 'typescript-eslint'

/**
 * Layer rules (PRD §2.3, acceptance test 47).
 *
 *   core/  pure domain — ZERO I/O, ZERO vendor imports. Not even zod, so the
 *          same files can be imported verbatim by Deno Edge Functions.
 *   data/  the ONLY module that may import @supabase/*.
 *   ui/    may import core/ and data/ only.
 */
const NO_VENDOR_SDK = {
  patterns: [
    {
      group: ['@supabase/*', 'supabase'],
      message:
        'Only src/data/ may import the Supabase SDK (PRD §2.3). Route this through a function in src/data/.',
    },
  ],
}

const CORE_IS_PURE = {
  patterns: [
    ...NO_VENDOR_SDK.patterns,
    {
      group: ['@data/*', '../data/*', '../../data/*', '@ui/*', '../ui/*', '../../ui/*'],
      message: 'src/core/ is pure domain and must not depend on data/ or ui/ (PRD §2.3).',
    },
    {
      group: ['zod', 'react', 'react-dom', '@tanstack/*', 'framer-motion', 'recharts'],
      message:
        'src/core/ must stay free of vendor imports so Edge Functions can import it verbatim (PRD §2.3).',
    },
  ],
}

export default tseslint.config(
  { ignores: ['dist', 'node_modules', 'supabase/.temp'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', NO_VENDOR_SDK],
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      eqeqeq: ['error', 'always'],
    },
  },
  {
    files: ['src/core/**/*.ts'],
    rules: { 'no-restricted-imports': ['error', CORE_IS_PURE] },
  },
  {
    // The single exception in src/: this is the layer that owns the SDK.
    files: ['src/data/**/*.ts'],
    rules: { 'no-restricted-imports': 'off' },
  },
  {
    // The RLS harness must speak to the real API as several different
    // identities at once, which is precisely what src/data/ does not do. It
    // ships no application code, so it is outside the §2.3 blast radius.
    files: ['tests/integration/**/*.ts'],
    rules: { 'no-restricted-imports': 'off' },
  },
  {
    // Repo tooling: plain Node scripts, never bundled into the app. They need
    // the Node globals that browser code must not touch.
    files: ['scripts/**/*.{js,mjs}'],
    languageOptions: {
      globals: {
        console: 'readonly',
        process: 'readonly',
        Buffer: 'readonly',
        URL: 'readonly',
        performance: 'readonly',
        fetch: 'readonly',
        setTimeout: 'readonly',
      },
    },
  },
)
