/**
 * Interface primitives, drawn as parts of the station board.
 *
 * Clean and minimal here means: a flat black board, rules instead of shadows,
 * amber for the one thing that is live or actionable, and no component that
 * exists only to look designed. Status is never conveyed by colour alone (§13 —
 * WCAG 2.1 AA), so every tone carries a word or an icon as well.
 */

import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react'
import { Icon, type IconName } from './board.tsx'

type Tone = 'neutral' | 'good' | 'warn' | 'bad' | 'accent'

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ')
}

// ---------------------------------------------------------------------------

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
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
  // Semi-condensed caps: the signage cut. A button names its action the way a
  // platform sign names a destination — short, upper case, unmistakable.
  const base =
    'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-card font-cond font-semibold uppercase tracking-[0.06em] transition-colors duration-150 disabled:opacity-40 disabled:pointer-events-none'
  const sizes = {
    sm: 'h-8 px-3 text-[13px]',
    md: 'h-10 px-4 text-[15px]',
    lg: 'h-14 px-6 text-lg',
  }
  const variants = {
    primary: 'bg-accent text-accent-ink hover:bg-accent-hover active:bg-accent',
    secondary: 'border border-line-strong text-ink hover:border-ink-faint hover:bg-surface-raised',
    ghost: 'text-ink-muted hover:bg-surface-raised hover:text-ink',
    danger: 'border border-bad/60 text-bad hover:bg-bad-wash',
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

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cx(
        'inline-block h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent',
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
      {hint && !error && <span className="mt-1 block text-xs text-ink-faint">{hint}</span>}
      {error && (
        <span className="mt-1 flex items-center gap-1 text-xs text-bad">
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
    <select className={cx('input pr-8', className)} {...rest}>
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
  const tones = {
    neutral: 'text-ink-muted border-line-strong',
    good: 'bg-good-wash text-good border-good/40',
    warn: 'bg-warn-wash text-warn border-warn/40',
    bad: 'bg-bad-wash text-bad border-bad/40',
    accent: 'bg-accent-wash text-accent border-accent/40',
  }
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1 rounded-[3px] border px-1.5 py-px font-cond text-[12px] font-semibold uppercase tracking-[0.08em]',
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
        <header className="flex items-start justify-between gap-4 border-b border-line px-5 py-4">
          <div className="min-w-0">
            {title && (
              <h2 className="font-cond text-[17px] font-semibold tracking-[0.01em]">{title}</h2>
            )}
            {description && (
              <p className="mt-0.5 max-w-readable text-sm text-ink-muted">{description}</p>
            )}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  )
}

/**
 * Inline messages. `tone` sets the colour, but the icon and the wording carry
 * the meaning on their own — a colour-blind reader loses nothing.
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
    neutral: 'border-line-strong/60 bg-surface text-ink-muted',
    good: 'border-good/40 bg-good-wash text-good',
    warn: 'border-warn/40 bg-warn-wash text-warn',
    bad: 'border-bad/40 bg-bad-wash text-bad',
    accent: 'border-accent/40 bg-accent-wash text-accent',
  }
  const icons: Record<Tone, IconName> = {
    neutral: 'info',
    good: 'check',
    warn: 'alert',
    bad: 'cross',
    accent: 'info',
  }

  return (
    <div className={cx('rounded-card border px-4 py-3 text-sm', tones[tone], className)}>
      <div className="flex gap-2.5">
        <Icon name={icons[tone]} className="mt-0.5 text-base" />
        <div className="min-w-0 flex-1">
          {title && <p className="font-semibold">{title}</p>}
          {/* The body is warm white on every tone: a paragraph in amber or red
              is shouting, and only the title needs to carry the tone. */}
          {children && (
            <div
              className={cx(
                title ? 'mt-1' : undefined,
                'text-[14px] leading-relaxed',
                tone !== 'neutral' && 'text-ink/85',
              )}
            >
              {children}
            </div>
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
    <div className="px-5 py-12 text-center">
      <p className="font-cond text-base font-semibold text-ink">{title}</p>
      {children && <p className="mx-auto mt-1 max-w-md text-sm text-ink-muted">{children}</p>}
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  )
}

export function Table({ head, children }: { head: ReactNode[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead>
          <tr className="board-label">
            {head.map((h, i) => (
              <th key={i} className="px-5 py-2.5 font-semibold">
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
 * The top of a screen. A course code, when there is one, sits on the title line
 * as a lit board code — not above it as a label, where it would compete with
 * the title for which line is the heading.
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
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="flex flex-wrap items-baseline gap-x-3 gap-y-1 font-cond text-[28px] font-semibold leading-tight tracking-[0.005em]">
          {code && <span className="led text-[22px] text-accent">{code}</span>}
          <span className="min-w-0">{title}</span>
        </h1>
        {children && <p className="mt-1.5 max-w-readable text-[15px] text-ink-muted">{children}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </header>
  )
}
