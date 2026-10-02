/**
 * The pieces of the Bauhaus world that every surface shares.
 *
 * Quizzr's screens are composed the way a Bauhaus poster is: heavy black rules,
 * square corners, and three primaries that each mean one thing. These are the
 * parts that make that more than a colour scheme — the shape each option letter
 * owns, the row of squares a quiz travels along, the clock disc, the black code
 * cells, and the flat shapes that anchor a composition.
 *
 * All of it is presentational. Nothing here knows about sessions or answers.
 */

import type { CSSProperties, ReactNode, SVGProps } from 'react'

// Local rather than imported from primitives: primitives imports the icons from
// here, and a cycle between the two would be one refactor away from a crash.
function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ')
}

// ---------------------------------------------------------------------------
// Icons. Drawn, one stroke weight, sized by the surrounding text, with square
// ends so they sit with the rules. Glyphs like ✓ and ✗ render in whatever the
// platform's fallback font happens to be, a different shape on every phone.

const PATHS = {
  check: 'M4.5 12.5l4.5 4.5L19.5 6.5',
  cross: 'M6 6l12 12M18 6L6 18',
  arrowLeft: 'M19 12H5M11 6l-6 6 6 6',
  arrowRight: 'M5 12h14M13 6l6 6-6 6',
  arrowUp: 'M12 19V5M6 11l6-6 6 6',
  arrowDown: 'M12 5v14M18 13l-6 6-6-6',
  external: 'M14 5h5v5M19 5l-8 8M18 14v5H5V6h5',
  expand: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  alert: 'M12 8v5M12 16.5v.5M12 3 2 20.5h20z',
  info: 'M12 11v6M12 7.5v.5M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M5 11h14v10H5z',
  unlock: 'M7 11V8a5 5 0 0 1 9.6-2M5 11h14v10H5z',
  pause: 'M9 5v14M15 5v14',
  play: 'M7 4.5v15l12-7.5z',
  plus: 'M12 5v14M5 12h14',
  chevronDown: 'M6 9l6 6 6-6',
  projector: 'M3 5h18v11H3zM8 20h8M12 16v4',
  pencil: 'M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  minus: 'M5 12h14',
  users: 'M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20M10 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM20 20v-1.5a3.5 3.5 0 0 0-2.5-3.35M15.5 4.15a3.5 3.5 0 0 1 0 6.7',
} as const

export type IconName = keyof typeof PATHS

export function Icon({
  name,
  className,
  ...rest
}: { name: IconName } & Omit<SVGProps<SVGSVGElement>, 'name'>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.5}
      strokeLinecap="square"
      strokeLinejoin="miter"
      aria-hidden="true"
      className={cx('inline-block h-[1em] w-[1em] shrink-0', className)}
      {...rest}
    >
      <path d={PATHS[name]} />
    </svg>
  )
}

// ---------------------------------------------------------------------------

/** Numbers and codes, set heavy. For codes, clocks and counts. */
export function Led({ children, className }: { children: ReactNode; className?: string | undefined }) {
  return <span className={cx('led', className)}>{children}</span>
}

/**
 * A value that changes. Numbers simply change in this world: the motion lives
 * in the shapes (a square filling, the clock disc draining), so a ticking digit
 * never competes with them. Kept as a component so every clock, count and state
 * word reads its value the same way, with one place to change that decision.
 */
export function Roll({ value, className }: { value: string; className?: string | undefined }) {
  return <span className={cx('inline-block', className)}>{value}</span>
}

// ---------------------------------------------------------------------------

/**
 * The quiz as a row of squares.
 *
 * Delivered questions are filled black, the current one is red, the ones still
 * to come are hollow. The student sees how far along they are without reading a
 * number; the instructor sees the same row with the same meaning. A square that
 * changes state crossfades its fill, the only movement the row makes.
 */
export function Stops({
  total,
  current,
  className,
  size = 'md',
}: {
  total: number
  /** 0-based index of the question on the board; null between questions. */
  current: number | null
  className?: string | undefined
  size?: 'md' | 'lg'
}) {
  if (total <= 0) return null
  const sq = size === 'lg' ? 'h-7 w-7 border-[3px]' : 'h-4 w-4 border-[2.5px]'
  const gap = size === 'lg' ? 'gap-3.5' : 'gap-2'
  const reached = current ?? -1

  return (
    <div
      className={cx('flex items-center', gap, className)}
      role="img"
      aria-label={current === null ? `${total} questions` : `Question ${current + 1} of ${total}`}
    >
      {Array.from({ length: total }, (_, i) => {
        const done = i < reached
        const now = i === reached
        return (
          <span
            key={i}
            className={cx(
              'shrink-0 transition-colors duration-300 ease-out',
              sq,
              now ? 'border-shape-red bg-shape-red' : done ? 'border-ink bg-ink' : 'border-ink bg-transparent',
            )}
          />
        )
      })}
    </div>
  )
}

// ---------------------------------------------------------------------------

export type CellState = 'idle' | 'chosen' | 'correct' | 'wrong' | 'muted'

type ShapeKind = 'circle' | 'square' | 'triangle' | 'diamond' | 'dome' | 'wedge'

/**
 * Every option letter owns one shape and one colour, the same on the phone, the
 * projector and the staff screens: A is a red circle, B a blue square, C a
 * yellow triangle, D a black diamond, E and F a red dome and a blue wedge. A
 * student reads the shape of their answer before its text, and nobody has to
 * tell red from blue to tell A from B.
 */
const LETTER_SHAPES: Record<string, { kind: ShapeKind; fill: string; on: string }> = {
  A: { kind: 'circle', fill: '#e03a2f', on: '#f1efe9' },
  B: { kind: 'square', fill: '#2455a4', on: '#f1efe9' },
  C: { kind: 'triangle', fill: '#f2b91d', on: '#151515' },
  D: { kind: 'diamond', fill: '#151515', on: '#f1efe9' },
  E: { kind: 'dome', fill: '#e03a2f', on: '#f1efe9' },
  F: { kind: 'wedge', fill: '#2455a4', on: '#f1efe9' },
}

/** The flat colour an option letter owns, for bars and fills that follow it. */
export function letterColour(letter: string): string {
  return LETTER_SHAPES[letter]?.fill ?? '#151515'
}

const SHAPE_PATHS: Record<ShapeKind, string> = {
  circle: 'M20 2.5a17.5 17.5 0 1 1 0 35a17.5 17.5 0 1 1 0-35z',
  square: 'M3 3h34v34H3z',
  triangle: 'M20 2.5L38 36.5H2z',
  diamond: 'M20 1.5L38.5 20L20 38.5L1.5 20z',
  dome: 'M2.5 34.5a17.5 17.5 0 0 1 35 0z',
  wedge: 'M2.5 5.5h35L20 37z',
}

// Where the letter sits inside each shape, so it lands at the optical centre.
const LETTER_Y: Record<ShapeKind, number> = {
  circle: 26,
  square: 26,
  triangle: 31,
  diamond: 26,
  dome: 31,
  wedge: 21,
}

/**
 * The shape an option's letter sits in.
 *
 * Idle is the outline in the letter's colour; chosen and correct fill it, so the
 * choice shows as the shape becoming solid. A wrong answer fills too: the row's
 * words ("Correct", "Your answer") carry right and wrong, never the colour.
 * Muted keeps the letter's own colour — a letter owns it everywhere — and is
 * only drawn fainter, for options out of play.
 */
export function LetterCell({
  letter,
  state = 'idle',
  size = 'md',
}: {
  letter: string
  state?: CellState
  size?: 'sm' | 'md' | 'lg'
}) {
  const spec = LETTER_SHAPES[letter] ?? { kind: 'square' as ShapeKind, fill: '#151515', on: '#f1efe9' }
  const px = { sm: 26, md: 42, lg: 72 }[size]
  const filled = state === 'chosen' || state === 'correct' || state === 'wrong'
  const stroke = spec.fill
  const letterColour = filled ? spec.on : '#151515'
  const fontSize = spec.kind === 'triangle' || spec.kind === 'dome' || spec.kind === 'wedge' ? 15 : 17

  return (
    <svg
      viewBox="0 0 40 40"
      width={px}
      height={px}
      aria-hidden="true"
      className="block shrink-0 overflow-visible"
      style={state === 'muted' ? { opacity: 0.55 } : undefined}
    >
      <path
        d={SHAPE_PATHS[spec.kind]}
        fill={filled ? spec.fill : 'transparent'}
        stroke={stroke}
        strokeWidth={3}
        strokeLinejoin="miter"
        style={{ transition: 'fill 200ms cubic-bezier(0.16, 1, 0.3, 1)' }}
      />
      <text
        x="20"
        y={LETTER_Y[spec.kind]}
        textAnchor="middle"
        fontFamily="'Jost Variable', Jost, sans-serif"
        fontWeight={700}
        fontSize={fontSize}
        fill={letterColour}
        style={{ transition: 'fill 200ms cubic-bezier(0.16, 1, 0.3, 1)' }}
      >
        {letter}
      </text>
    </svg>
  )
}

// ---------------------------------------------------------------------------

/**
 * Beside a state word: a solid red disc when live, a hollow ring when not, so
 * the difference survives greyscale.
 */
export function Lamp({
  on,
  onColour = false,
  className,
}: {
  on: boolean
  /** Sitting on a coloured block: drawn in paper rather than red and black. */
  onColour?: boolean
  className?: string | undefined
}) {
  const look = onColour
    ? on
      ? 'border-paper bg-paper'
      : 'border-paper'
    : on
      ? 'border-shape-red bg-shape-red'
      : 'border-ink'
  return (
    <span
      aria-hidden="true"
      className={cx('inline-block h-2.5 w-2.5 shrink-0 rounded-full border-2', look, className)}
    />
  )
}

/** The product's mark: a circle, a square and a triangle, then the name. */
export function Wordmark({ className, mark = true }: { className?: string | undefined; mark?: boolean }) {
  return (
    <span className={cx('inline-flex items-center gap-[0.35em] font-black uppercase leading-none tracking-[-0.01em]', className)}>
      {mark && (
        <span aria-hidden="true" className="inline-flex items-center gap-[0.12em]">
          <span className="inline-block h-[0.62em] w-[0.62em] rounded-full bg-shape-red" />
          <span className="inline-block h-[0.62em] w-[0.62em] bg-shape-blue" />
          <svg viewBox="0 0 10 10" className="inline-block h-[0.66em] w-[0.66em] fill-shape-yellow">
            <path d="M5 0L10 10H0z" />
          </svg>
        </span>
      )}
      Quizzr
    </span>
  )
}

// ---------------------------------------------------------------------------

/**
 * A code shown one character to a black cell, so "is that an O or a 0" never
 * needs asking from row twenty. Empty cells are a black outline; the cell
 * taking the next character is outlined in red with a red caret.
 */
export function CodeCells({
  value,
  length = value.length,
  size = 'md',
  active,
  align = 'center',
  className,
}: {
  value: string
  length?: number
  size?: 'md' | 'xl'
  align?: 'center' | 'start'
  /** Index of the cell that takes the next character, when entering a code. */
  active?: number | null
  className?: string | undefined
}) {
  const cells = Array.from({ length }, (_, i) => value[i] ?? '')
  const sizes = {
    md: 'h-[60px] w-[46px] text-[34px] border-[3px]',
    // Hall size: 140px characters on a 1080p projection, readable from the back.
    xl: 'h-[190px] w-[150px] text-[140px] border-[6px]',
  }
  return (
    <span
      className={cx(
        'flex',
        align === 'center' ? 'justify-center' : 'justify-start',
        size === 'xl' ? 'gap-[18px]' : 'gap-2',
        className,
      )}
      aria-hidden="true"
    >
      {cells.map((char, i) => (
        <span
          key={i}
          className={cx(
            'flex items-center justify-center font-black leading-none transition-colors duration-200',
            sizes[size],
            char
              ? 'border-ink bg-ink text-paper'
              : active === i
                ? 'border-shape-red bg-transparent'
                : 'border-ink bg-transparent',
          )}
        >
          {char || (active === i ? <span className="h-[50%] w-[3px] bg-shape-red" /> : null)}
        </span>
      ))}
    </span>
  )
}

// ---------------------------------------------------------------------------

/**
 * The clock: a red disc with the seconds in it. As time runs out the disc
 * drains clockwise to paper, so the room sees how much is left before it reads
 * the number. `fraction` is the share of the time still left (1 at the start).
 */
export function ClockDisc({
  seconds,
  fraction,
  size,
  label = 'sec',
  className,
  tone = 'red',
}: {
  seconds: string
  fraction?: number | null
  size: number
  label?: string | null
  className?: string | undefined
  tone?: 'red' | 'ink'
}) {
  const left = fraction === null || fraction === undefined ? 1 : Math.max(0, Math.min(1, fraction))
  // The ring drains in the full-strength red, uncovering yellow; the inner disc
  // carries the number and the label, so it is the deeper red that holds AA for
  // small text.
  const fill = tone === 'red' ? '#e03a2f' : '#151515'
  const inner = tone === 'red' ? '#c62f24' : '#151515'
  const style: CSSProperties & { '--drain': string } = {
    width: size,
    height: size,
    '--drain': `${(1 - left) * 100}%`,
    background: `conic-gradient(from 0deg, #f2b91d 0 var(--drain), ${fill} var(--drain) 100%)`,
    transition: '--drain 1000ms linear',
  }
  return (
    <span
      className={cx('relative flex shrink-0 flex-col items-center justify-center rounded-full', className)}
      style={style}
    >
      {/* The number sits on a solid inner disc, so it stays legible while the
          ring around it drains. */}
      <span
        className="absolute rounded-full"
        style={{ inset: Math.round(size * 0.1), background: inner }}
        aria-hidden="true"
      />
      <span
        className="led relative text-paper"
        style={{ fontSize: Math.round(size * 0.45), fontWeight: 900 }}
      >
        {seconds}
      </span>
      {label && (
        <span
          className="relative font-bold uppercase text-paper"
          style={{ fontSize: Math.max(12, Math.round(size * 0.085)), letterSpacing: '0.16em' }}
        >
          {label}
        </span>
      )}
    </span>
  )
}

// ---------------------------------------------------------------------------

/**
 * One podium step: a solid block in the rank's colour, its numeral at the top.
 * First red, second blue, third yellow — the order of the answer shapes — so the
 * podium is the world's three primaries standing at three heights.
 */
export function Pedestal({
  rank,
  height,
  numeralClassName,
}: {
  rank: 1 | 2 | 3
  /** Any CSS length; the caller scales it by podiumHeight(rank). */
  height: string
  numeralClassName: string
}) {
  const tone =
    rank === 1 ? 'bg-shape-red text-paper' : rank === 2 ? 'bg-shape-blue text-paper' : 'bg-shape-yellow text-ink'
  return (
    <div className={cx('flex w-full items-start justify-center', tone)} style={{ height }}>
      <span className={cx('led', numeralClassName)}>{rank}</span>
    </div>
  )
}

/**
 * A flat primary shape for the composition: the large circles, squares and
 * triangles that anchor a screen at its edges. Decorative, so hidden from
 * assistive tech, and never behind text that has to be read.
 */
export function Shape({
  kind,
  colour,
  size,
  className,
  style,
}: {
  kind: 'circle' | 'square' | 'triangle' | 'quarter'
  colour: 'red' | 'blue' | 'yellow' | 'ink'
  size: number | string
  className?: string | undefined
  style?: CSSProperties | undefined
}) {
  const fill = { red: '#e03a2f', blue: '#2455a4', yellow: '#f2b91d', ink: '#151515' }[colour]
  const dims: CSSProperties = { width: size, height: size, ...style }
  if (kind === 'triangle') {
    return (
      <svg
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden="true"
        className={cx('pointer-events-none', className)}
        style={dims}
      >
        <path d="M50 0L100 100H0z" fill={fill} />
      </svg>
    )
  }
  return (
    <span
      aria-hidden="true"
      className={cx('pointer-events-none block', className)}
      style={{
        ...dims,
        background: fill,
        borderRadius: kind === 'circle' ? '50%' : kind === 'quarter' ? '0 0 0 100%' : 0,
      }}
    />
  )
}
