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
  download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  upload: 'M12 16V5M7 10l5-5 5 5M5 20h14',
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

/**
 * An answer option's marker: the same plain square on every row.
 *
 * Options used to carry a letter, each with its own shape and colour (A a red
 * circle, B a blue square…). But every student's options are shuffled, so a
 * letter, a shape or a colour named a different answer on every phone — and on
 * the projector, which lists them in authored order. "The answer is C" was
 * wrong for most of the room. So nothing about an option tells it from another
 * except its text, which is the one thing that reads the same everywhere.
 *
 * Idle is an ink outline; chosen fills it Bauhaus Blue with a paper tick.
 */
/**
 * A list row's mark: the brand's circle, square and triangle in turn, solid,
 * with no letter. Decoration only — it identifies nothing, so it cannot be
 * mistaken for an answer the way the old A, B, C markers could.
 */
export function RowMark({ index, size = 22 }: { index: number; size?: number }) {
  const marks = [
    { kind: 'circle', colour: 'red' },
    { kind: 'square', colour: 'blue' },
    { kind: 'triangle', colour: 'yellow' },
  ] as const
  const mark = marks[index % marks.length]!
  return <Shape kind={mark.kind} colour={mark.colour} size={size} className="shrink-0" />
}

export function TickBox({
  chosen = false,
  size = 'md',
  onDark = false,
}: {
  chosen?: boolean
  size?: 'md' | 'lg'
  /** On an ink row: the idle outline is drawn in paper. */
  onDark?: boolean
}) {
  const px = { md: 30, lg: 44 }[size]
  const outline = onDark ? '#f1efe9' : '#151515'
  return (
    <svg
      viewBox="0 0 40 40"
      width={px}
      height={px}
      aria-hidden="true"
      className="block shrink-0 overflow-visible"
    >
      <path
        d="M3 3h34v34H3z"
        fill={chosen ? '#2455a4' : 'transparent'}
        stroke={chosen ? '#2455a4' : outline}
        strokeWidth={3}
        strokeLinejoin="miter"
        style={{ transition: 'fill 200ms cubic-bezier(0.16, 1, 0.3, 1)' }}
      />
      {chosen && (
        <path
          d="M10.5 20.5l6.5 6.5L30 13.5"
          fill="none"
          stroke="#f1efe9"
          strokeWidth={4}
          strokeLinecap="square"
        />
      )}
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
