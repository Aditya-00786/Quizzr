/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        // Bauhaus. Warm paper, black ink, and three primaries that each have one
        // job: red is what is live now (the clock, the current question, a live
        // section, an error), blue is the action and the right answer, yellow is
        // what wants attention. Black is the structure: rules, bars, code cells.
        //
        // The semantic names are the ones every screen already speaks in (ink /
        // line / surface / accent), so the world changes here first. The quiet
        // tones are variables so the projector can deepen them — see
        // `.projector` in styles.css.
        paper: '#f1efe9',
        ink: {
          DEFAULT: '#151515',
          muted: '#5f5b54',
          faint: 'rgb(var(--c-ink-faint) / <alpha-value>)',
        },
        line: {
          // Hairline rules between rows. Decorative, so below 3:1 is fine.
          DEFAULT: 'rgb(var(--c-line) / <alpha-value>)',
          // The structure: the heavy black rules, bars and control borders.
          strong: '#151515',
        },
        surface: {
          // There are no raised panels in this world; a panel is the paper,
          // marked off by its rules.
          DEFAULT: 'rgb(var(--c-surface) / <alpha-value>)',
          sunken: '#f1efe9',
          raised: '#e7e3da',
          // Inside a field: a shade lighter than the paper so it reads as a hole
          // to type into.
          field: '#fbfaf6',
        },
        // Live: the clock, the current question, a section that is running, the
        // active tab. Deep enough to carry small paper-coloured text.
        accent: {
          DEFAULT: '#c62f24',
          hover: '#a8261c',
          ink: '#f1efe9',
          wash: '#f6d8d3',
          // What used to be an unlit LED: the hollow state, drawn in black.
          dim: 'rgb(var(--c-accent-dim) / <alpha-value>)',
        },
        // The action: Submit, Join, Save. One button colour across the product.
        action: { DEFAULT: '#2455a4', hover: '#1c4688', ink: '#f1efe9', wash: '#dbe3f0' },
        // Status is never colour alone (WCAG 2.1 AA, §13): each carries an icon
        // and a word as well. Text tones are the DEFAULTs; `fill` is the flat
        // colour a block of it is painted in.
        good: { DEFAULT: '#2455a4', fill: '#2455a4', wash: '#dbe3f0' },
        warn: { DEFAULT: '#7a5600', fill: '#f2b91d', wash: '#f8e6b0' },
        bad: { DEFAULT: '#c62f24', fill: '#e03a2f', wash: '#f6d8d3' },
        // The primaries at full strength, for shapes and fields that carry no
        // small text: the option shapes, the clock disc, the big compositions.
        shape: { red: '#e03a2f', blue: '#2455a4', yellow: '#f2b91d', ink: '#151515' },
      },
      fontFamily: {
        // One geometric face for everything, set heavy and in capitals for what
        // is shouted and plain for what is read.
        sans: ['"Jost Variable"', 'Jost', 'Futura', '"Century Gothic"', 'system-ui', 'sans-serif'],
        // Kept as aliases so existing heads and numbers pick up the same face.
        cond: ['"Jost Variable"', 'Jost', 'Futura', '"Century Gothic"', 'system-ui', 'sans-serif'],
        led: ['"Jost Variable"', 'Jost', 'Futura', '"Century Gothic"', 'system-ui', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
      },
      fontSize: {
        // Projector sizes (§13: question >= 44px, options >= 32px at 1920x1080).
        'projector-q': ['4.5rem', { lineHeight: '1.08', letterSpacing: '-0.01em' }],
        'projector-o': ['2.125rem', { lineHeight: '1.25' }],
      },
      // Square. The only round things are circles.
      borderRadius: { card: '0px' },
      borderWidth: { 3: '3px', 6: '6px', 10: '10px' },
      maxWidth: { readable: '68ch' },
    },
  },
  plugins: [],
}
