/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // The four quiet tones (faint text, rules, panels, unlit LEDs) are
        // variables so the projector can raise them — see `.projector` in
        // styles.css. Everything else is a fixed value.
        //
        // The station indicator board. A black board, warm white for anything
        // read, and amber LED for the one thing that is live or actionable.
        // The semantic names are unchanged from the old palette on purpose:
        // every screen already speaks in ink / line / surface / accent, so the
        // world changes here and nowhere else.
        ink: {
          DEFAULT: '#f3efe6',
          muted: '#b8b0a2',
          faint: 'rgb(var(--c-ink-faint) / <alpha-value>)',
        },
        line: {
          // Row rules. Decorative, so below 3:1 is fine.
          DEFAULT: 'rgb(var(--c-line) / <alpha-value>)',
          // Control boundaries (inputs, secondary buttons). WCAG 1.4.11 wants
          // 3:1 against the board for these.
          strong: '#6b6253',
        },
        surface: {
          // A panel sits one step up from the board.
          DEFAULT: 'rgb(var(--c-surface) / <alpha-value>)',
          sunken: '#0d0c0a',
          raised: '#1f1c16',
        },
        accent: {
          DEFAULT: '#ffb200',
          hover: '#ffc53d',
          // Text on a lit amber field.
          ink: '#1a1200',
          wash: '#2a1f06',
          // An unlit LED: the hollow state of a cell or a stop.
          dim: 'rgb(var(--c-accent-dim) / <alpha-value>)',
        },
        // Status is never colour alone (WCAG 2.1 AA, §13): each carries an icon
        // and a word as well.
        good: { DEFAULT: '#4fd98a', wash: '#0f2619' },
        warn: { DEFAULT: '#ffb200', wash: '#2a1f06' },
        bad: { DEFAULT: '#ff6b5a', wash: '#2c120e' },
      },
      fontFamily: {
        sans: ['Barlow', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
        // Headings, labels and the projector question: the signage cut.
        cond: ['"Barlow Semi Condensed"', 'Barlow', 'system-ui', 'sans-serif'],
        // Dot matrix. Codes, clocks, counts and the wordmark only, never prose:
        // LaTeX or a sentence set in it would be unreadable.
        led: ['"Doto Variable"', 'ui-monospace', 'monospace'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      fontSize: {
        // Projector sizes (§13: question >= 44px, options >= 32px at 1920x1080).
        'projector-q': ['4.5rem', { lineHeight: '1.1', letterSpacing: '-0.005em' }],
        'projector-o': ['2.125rem', { lineHeight: '1.25' }],
      },
      borderRadius: { card: '4px' },
      maxWidth: { readable: '68ch' },
    },
  },
  plugins: [],
}
