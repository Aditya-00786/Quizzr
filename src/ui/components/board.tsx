/**
 * The pieces of the station board that every surface shares.
 *
 * Quizzr's screens are drawn as a platform indicator board: a black ground, rows
 * and columns, amber LED for what is live. These are the parts that make that
 * more than a colour scheme — the dot-matrix characters, the way a changing
 * value rolls over in its cell, the line of stops a quiz travels along, and the
 * lettered cell each option sits in.
 *
 * All of it is presentational. Nothing here knows about sessions or answers.
 */

import { useEffect, useRef, type ReactNode, type SVGProps } from 'react'

// Local rather than imported from primitives: primitives imports the icons from
// here, and a cycle between the two would be one refactor away from a crash.
function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ')
}

// ---------------------------------------------------------------------------
// Icons. Drawn, one stroke weight, sized by the surrounding text. Glyphs like
// ✓ and ✗ render in whatever the platform's fallback font happens to be, which
// is a different shape on every phone in the room.

const PATHS = {
  check: 'M4.5 12.5l4.5 4.5L19.5 6.5',
  cross: 'M6 6l12 12M18 6L6 18',
  arrowLeft: 'M19 12H5M11 6l-6 6 6 6',
  arrowRight: 'M5 12h14M13 6l6 6-6 6',
  external: 'M14 5h5v5M19 5l-8 8M18 14v5H5V6h5',
  alert: 'M12 8v5M12 16.5v.5M10.3 3.9 2.6 17.5A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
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
      strokeWidth={2.25}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={cx('inline-block h-[1em] w-[1em] shrink-0', className)}
      {...rest}
    >
      <path d={PATHS[name]} />
    </svg>
  )
}

// ---------------------------------------------------------------------------

/** Dot-matrix text. For codes, clocks and counts — never for anything read. */
export function Led({ children, className }: { children: ReactNode; className?: string | undefined }) {
  return <span className={cx('led', className)}>{children}</span>
}

/**
 * A value that rolls over in place when it changes, character by character.
 *
 * The board's one motion. A countdown ticking, a state changing from LIVE to
 * CLOSED, a rank moving: each changed character drops into its cell and the rest
 * hold still, so the eye goes to exactly what moved. Characters that did not
 * change are not re-rendered, which is what keeps a ticking clock from
 * flickering its unchanged digits.
 *
 * The first render does not animate — a screen arriving is not a value changing.
 * Reduced motion collapses the roll to an instant swap (styles.css).
 */
export function Roll({ value, className }: { value: string; className?: string | undefined }) {
  const settled = useRef(false)
  useEffect(() => {
    settled.current = true
  }, [])

  return (
    <span className={cx('inline-flex', className)}>
      <span className="sr-only">{value}</span>
      {Array.from(value).map((char, i) => (
        <span
          // Keyed by position AND character: a changed character remounts its
          // cell, and the mount is what plays the roll.
          key={`${i}:${char}`}
          aria-hidden="true"
          className="inline-block overflow-hidden"
        >
          <span
            className={cx(
              'inline-block whitespace-pre',
              settled.current && 'animate-[roll-in_220ms_cubic-bezier(0.16,1,0.3,1)]',
            )}
          >
            {char}
          </span>
        </span>
      ))}
    </span>
  )
}

// ---------------------------------------------------------------------------

/**
 * The quiz as a line of stops.
 *
 * Delivered questions are dim and filled, the current one is lit, the ones still
 * to come are hollow. The student sees how far along they are without reading a
 * number; the instructor sees the same line with the same meaning.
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
  // The projector's stops are heavier: a 2px outline is the first thing a
  // washed-out projection loses.
  const dot = size === 'lg' ? 'h-5 w-5 border-[3px]' : 'h-2.5 w-2.5 border-2'
  const rail = size === 'lg' ? 'h-1' : 'h-0.5'
  const reached = current ?? -1

  return (
    <div
      className={cx('flex items-center', className)}
      role="img"
      aria-label={current === null ? `${total} questions` : `Question ${current + 1} of ${total}`}
    >
      {Array.from({ length: total }, (_, i) => {
        const done = i < reached
        const now = i === reached
        return (
          <span key={i} className="flex flex-1 items-center last:flex-none">
            <span
              className={cx(
                'shrink-0 rounded-full',
                dot,
                now
                  ? 'border-accent bg-accent'
                  : done
                    ? 'border-accent-dim bg-accent-dim'
                    : 'border-accent-dim bg-transparent',
              )}
            />
            {i < total - 1 && (
              <span
                className={cx(rail, 'flex-1', i < reached ? 'bg-accent-dim' : 'bg-line')}
              />
            )}
          </span>
        )
      })}
    </div>
  )
}

// ---------------------------------------------------------------------------

export type CellState = 'idle' | 'chosen' | 'correct' | 'wrong' | 'muted'

/**
 * The fixed cell an option's letter sits in.
 *
 * The same mark means the same thing on every screen: hollow is unchosen, lit
 * amber is chosen, green is correct, red is this student's wrong answer. Shape
 * and the words beside the row carry the meaning too, so nothing depends on
 * telling amber from green.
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
  // Below about 20px the dot matrix stops reading as letters, so the small
  // cell sets its letter in the signage face instead. Same cell, same states.
  const sizes = {
    sm: 'h-6 w-6 font-cond text-[14px] font-bold',
    md: 'led h-9 w-9 text-[22px]',
    lg: 'led h-16 w-16 text-[40px]',
  }
  const states: Record<CellState, string> = {
    idle: 'border-accent-dim text-accent',
    chosen: 'border-accent bg-accent text-accent-ink',
    correct: 'border-good bg-good text-surface-sunken',
    wrong: 'border-bad bg-bad text-surface-sunken',
    muted: 'border-line text-ink-faint',
  }
  return (
    <span
      aria-hidden="true"
      className={cx(
        'flex shrink-0 items-center justify-center rounded-[3px] border-2 transition-colors duration-150',
        sizes[size],
        states[state],
      )}
    >
      {letter}
    </span>
  )
}

// ---------------------------------------------------------------------------

/**
 * A lit dot beside a state word: the board's way of saying "this is live".
 * Solid when live, hollow when not — so the difference survives greyscale.
 */
export function Lamp({ on, className }: { on: boolean; className?: string | undefined }) {
  return (
    <span
      aria-hidden="true"
      className={cx(
        'inline-block h-2 w-2 shrink-0 rounded-full border-2',
        on ? 'border-accent bg-accent' : 'border-accent-dim',
        className,
      )}
    />
  )
}

/** The product's wordmark, in the board's own characters. */
export function Wordmark({ className }: { className?: string | undefined }) {
  return <span className={cx('led text-accent', className)}>QUIZZR</span>
}

// ---------------------------------------------------------------------------

/**
 * A code shown the way the board shows a train number: each character in its
 * own fixed cell. Used for join codes on the projector and the phone, where
 * "is that an O or a 0" is a real question asked from row twenty.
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
    md: 'h-14 w-11 text-[34px]',
    // Hall size: 150px characters on a 1080p board, readable from the back.
    xl: 'h-52 w-36 text-[150px] rounded-md',
  }
  return (
    <span
      className={cx(
        'flex',
        align === 'center' ? 'justify-center' : 'justify-start',
        size === 'xl' ? 'gap-3' : 'gap-1.5',
        className,
      )}
      aria-hidden="true"
    >
      {cells.map((char, i) => (
        <span
          key={i}
          className={cx(
            'led flex items-center justify-center rounded-[3px] border-2 bg-surface-sunken text-accent transition-colors',
            sizes[size],
            active === i ? 'border-accent' : char ? 'border-line-strong' : 'border-line',
          )}
        >
          {char || (active === i ? <span className="h-[55%] w-0.5 bg-accent" /> : null)}
        </span>
      ))}
    </span>
  )
}
