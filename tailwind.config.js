/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // One neutral ramp and one accent. A minimal interface earns its calm
        // by having few colours, not by having pale ones.
        ink: {
          DEFAULT: '#18181b',
          muted: '#52525b',
          faint: '#a1a1aa',
        },
        line: {
          DEFAULT: '#e4e4e7',
          strong: '#d4d4d8',
        },
        surface: {
          DEFAULT: '#ffffff',
          sunken: '#fafafa',
        },
        accent: {
          DEFAULT: '#4338ca',
          hover: '#3730a3',
          wash: '#eef2ff',
        },
        // Status colours are never the only signal (WCAG 2.1 AA, §13).
        good: { DEFAULT: '#15803d', wash: '#f0fdf4' },
        warn: { DEFAULT: '#a16207', wash: '#fefce8' },
        bad: { DEFAULT: '#b91c1c', wash: '#fef2f2' },
      },
      fontFamily: {
        sans: ['Inter var', 'Inter', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      fontSize: {
        // Projector sizes (§13: question >= 44px, options >= 32px at 1920x1080).
        'projector-q': ['3rem', { lineHeight: '1.15', letterSpacing: '-0.02em' }],
        'projector-o': ['2rem', { lineHeight: '1.3' }],
      },
      borderRadius: { card: '10px' },
      maxWidth: { readable: '68ch' },
    },
  },
  plugins: [],
}
