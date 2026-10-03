/**
 * Interface primitives, drawn in the Bauhaus world.
 *
 * Square corners, heavy black rules instead of boxes and shadows, bold capitals
 * for anything that names an action or a state, and the three primaries each
 * with one job: blue to act, red for what is live or wrong, yellow for what
 * wants attention. Status is never conveyed by colour alone (§13 — WCAG 2.1 AA),
 * so every tone carries a word or an icon as well.
 */

import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react'
import { Icon, type IconName } from './board.tsx'

type Tone = 'neutral' | 'good' | 'warn' | 'bad' | 'accent'

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ')
}

// ---------------------------------------------------------------------------

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** primary is the action blue; accent is red, for the rare screen whose
      composition is red. */
  variant?: 'primary' | 'accent' | 'secondary' | 'ghost' | 'danger' | 'hold' | 'stop'
  /** lg is the thumb-zone action on a phone: Submit, Join. */
  size?: 'sm' | 'md' | 'lg'
  busy?: boolean
}

export function Button({
  variant = 'secondary',
  size = 'md',
  busy = false,
  className,
  children,
  disabled,
  ...rest
}: ButtonProps) {
  // Bold spaced capitals on a flat block: a button is a sign naming its action.
  const base =
    'inline-flex items-center justify-center gap-2 rounded-none font-bold uppercase tracking-[0.14em] transition-colors duration-150 disabled:opacity-40 disabled:pointer-events-none'
  const sizes = {
    sm: 'h-9 whitespace-nowrap px-3.5 text-[12px]',
    md: 'h-11 whitespace-nowrap px-5 text-[13px]',
    // The full-width action. Its label can be long ("Sign in with Google") and
    // the button as narrow as a small phone, so it wraps and grows rather than
    // spilling past its own edges.
    lg: 'min-h-16 px-6 py-2.5 text-center text-[18px] leading-tight',
  }
  const variants = {
    primary: 'bg-action text-action-ink hover:bg-action-hover',
    accent: 'bg-accent text-accent-ink hover:bg-accent-hover',
    secondary: 'border-[3px] border-ink bg-transparent text-ink hover:bg-ink hover:text-paper',
    ghost: 'text-ink underline decoration-2 underline-offset-4 hover:bg-surface-raised',
    danger: 'border-[3px] border-bad text-bad hover:bg-bad hover:text-paper',
    // Live control's two brakes, framed in their colour and filled on hover:
    // Hold (Pause) in yellow, the colour of attention; Stop (End session) in
    // red. Both keep ink text, which holds on both fills.
    hold: 'border-[3px] border-shape-yellow bg-transparent text-ink hover:bg-shape-yellow',
    stop: 'border-[3px] border-shape-red bg-transparent text-ink hover:bg-shape-red',
  }

  return (
    <button
      className={cx(base, sizes[size], variants[variant], className)}
      disabled={disabled || busy}
      {...rest}
    >
      {busy && <Spinner />}
      {children}
    </button>
  )
}

/** The busy mark: a ring with one quarter open, turning. */
export function Spinner({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cx(
        'inline-block h-3.5 w-3.5 animate-spin rounded-full border-[3px] border-current border-t-transparent',
        className,
      )}
    />
  )
}

// ---------------------------------------------------------------------------

export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string
  hint?: ReactNode
  error?: string | null
  children: ReactNode
}) {
  return (
    <label className="block">
      <span className="field-label">{label}</span>
      {children}
      {hint && !error && <span className="mt-1.5 block text-[13px] text-ink-muted">{hint}</span>}
      {error && (
        <span className="mt-1.5 flex items-center gap-1.5 text-[13px] font-semibold text-bad">
          <Icon name="cross" />
          {error}
        </span>
      )}
    </label>
  )
}

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cx('input', className)} {...rest} />
}

export function Textarea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cx('input resize-y', className)} {...rest} />
}

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cx('input pr-9', className)} {...rest}>
      {children}
    </select>
  )
}

// ---------------------------------------------------------------------------

export function Badge({
  tone = 'neutral',
  children,
  className,
}: {
  tone?: Tone
  children: ReactNode
  className?: string
}) {
  // Flat blocks of colour, the way a Bauhaus label is a printed bar rather
  // than a pill. Every tone keeps its word, so colour is never the message.
  const tones = {
    neutral: 'border-2 border-ink text-ink',
    good: 'bg-good-fill text-paper',
    warn: 'bg-warn-fill text-ink',
    bad: 'bg-bad text-paper',
    accent: 'bg-accent text-accent-ink',
  }
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1 px-2 py-0.5 text-[12px] font-bold uppercase leading-[1.35] tracking-[0.14em]',
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  )
}

export function Card({
  title,
  description,
  actions,
  children,
  className,
}: {
  title?: ReactNode
  description?: ReactNode
  actions?: ReactNode
  children?: ReactNode
  className?: string
}) {
  return (
    <section className={cx('card', className)}>
      {(title || actions) && (
        <header className="flex flex-wrap items-start justify-between gap-4 px-5 py-4">
          <div className="min-w-0">
            {title && <h2 className="text-[22px] font-extrabold uppercase leading-tight tracking-[-0.005em]">{title}</h2>}
            {description && <p className="mt-1 max-w-readable text-[15px] text-ink-muted">{description}</p>}
          </div>
          {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  )
}

/**
 * Inline messages: a flat block of the tone's colour with its icon. `tone`
 * sets the colour, but the icon and the wording carry the meaning on their own,
 * so a colour-blind reader loses nothing.
 */
export function Notice({
  tone = 'neutral',
  title,
  children,
  className,
}: {
  tone?: Tone
  title?: ReactNode
  children?: ReactNode
  className?: string
}) {
  const tones = {
    neutral: 'border-[3px] border-ink text-ink',
    good: 'bg-good-wash text-ink',
    warn: 'bg-warn-wash text-ink',
    bad: 'bg-bad-wash text-ink',
    accent: 'bg-accent-wash text-ink',
  }
  const marks = {
    neutral: 'text-ink',
    good: 'text-good',
    warn: 'text-ink',
    bad: 'text-bad',
    accent: 'text-accent',
  }
  const icons: Record<Tone, IconName> = {
    neutral: 'info',
    good: 'check',
    warn: 'alert',
    bad: 'cross',
    accent: 'info',
  }

  return (
    <div className={cx('px-4 py-3.5 text-sm', tones[tone], className)}>
      <div className="flex gap-3">
        <Icon name={icons[tone]} className={cx('mt-0.5 text-[18px]', marks[tone])} />
        <div className="min-w-0 flex-1">
          {title && <p className="font-bold">{title}</p>}
          {children && (
            <div className={cx(title ? 'mt-1' : undefined, 'text-[14px] leading-relaxed')}>{children}</div>
          )}
        </div>
      </div>
    </div>
  )
}

export function EmptyState({
  title,
  children,
  action,
}: {
  title: string
  children?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="flex flex-col items-center px-5 py-12 text-center">
      {/* The three primaries, small and quiet: an empty composition. */}
      <span aria-hidden="true" className="mb-4 flex items-end gap-2 opacity-90">
        <span className="h-4 w-4 rounded-full border-[3px] border-shape-red" />
        <span className="h-4 w-4 border-[3px] border-shape-blue" />
        <svg viewBox="0 0 20 20" className="h-[18px] w-[18px]">
          <path d="M10 2L18.5 18H1.5z" fill="none" stroke="#f2b91d" strokeWidth={3} />
        </svg>
      </span>
      <p className="text-lg font-extrabold uppercase tracking-[0.02em] text-ink">{title}</p>
      {children && <p className="mx-auto mt-1.5 max-w-md text-[15px] text-ink-muted">{children}</p>}
      {action && <div className="mt-5 flex justify-center">{action}</div>}
    </div>
  )
}

export function Table({ head, children }: { head: ReactNode[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="board-label border-b-[3px] border-ink">
            {head.map((h, i) => (
              <th key={i} className="px-4 py-2.5 font-bold">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  )
}

/**
 * The top of a screen: the title shouted in heavy capitals. A course code, when
 * there is one, sits on the title line in spaced blue capitals, so it reads as
 * part of the heading rather than a label above it.
 */
export function PageHeader({
  code,
  title,
  actions,
  children,
}: {
  code?: ReactNode
  title: ReactNode
  actions?: ReactNode
  children?: ReactNode
}) {
  return (
    <header className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {/* No wrapping between the code and the title: a long title wraps
            inside its own span, so the code never ends up stacked above it
            like a label. */}
        <h1 className="flex items-baseline gap-4">
          {code && (
            <span className="shrink-0 text-[18px] font-bold uppercase tracking-[0.16em] text-action">{code}</span>
          )}
          <span className="display min-w-0 text-[40px] sm:text-[52px]">{title}</span>
        </h1>
        {children && <p className="mt-3 max-w-readable text-[15px] text-ink-muted">{children}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </header>
  )
}
