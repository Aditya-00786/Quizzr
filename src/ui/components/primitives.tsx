/**
 * Interface primitives. Deliberately few and deliberately plain.
 *
 * The brief is clean and minimal, which here means: one accent colour, borders
 * instead of shadows, generous spacing, and no component that exists only to
 * look designed. Status is never conveyed by colour alone (§13 — WCAG 2.1 AA),
 * so every tone carries a word or a glyph as well.
 */

import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react'

type Tone = 'neutral' | 'good' | 'warn' | 'bad' | 'accent'

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ')
}

// ---------------------------------------------------------------------------

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger'
  size?: 'sm' | 'md'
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
  const base =
    'inline-flex items-center justify-center gap-2 rounded-md font-medium transition-colors disabled:opacity-50 disabled:pointer-events-none'
  const sizes = { sm: 'h-8 px-3 text-sm', md: 'h-10 px-4 text-[15px]' }
  const variants = {
    primary: 'bg-accent text-white hover:bg-accent-hover',
    secondary: 'border border-line-strong bg-surface text-ink hover:bg-surface-sunken',
    ghost: 'text-ink-muted hover:bg-surface-sunken hover:text-ink',
    danger: 'border border-bad/30 bg-bad/5 text-bad hover:bg-bad/10',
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
        <span className="mt-1 block text-xs text-bad">
          <span aria-hidden="true">✗ </span>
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
    neutral: 'bg-surface-sunken text-ink-muted border-line',
    good: 'bg-good-wash text-good border-good/20',
    warn: 'bg-warn-wash text-warn border-warn/20',
    bad: 'bg-bad-wash text-bad border-bad/20',
    accent: 'bg-accent-wash text-accent border-accent/20',
  }
  return (
    <span
      className={cx(
        'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-xs font-medium',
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
            {title && <h2 className="text-[15px] font-semibold">{title}</h2>}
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
    neutral: 'border-line bg-surface-sunken text-ink-muted',
    good: 'border-good/20 bg-good-wash text-good',
    warn: 'border-warn/20 bg-warn-wash text-warn',
    bad: 'border-bad/20 bg-bad-wash text-bad',
    accent: 'border-accent/20 bg-accent-wash text-accent',
  }
  const glyphs = { neutral: 'i', good: '✓', warn: '!', bad: '✗', accent: 'i' }

  return (
    <div className={cx('rounded-md border px-4 py-3 text-sm', tones[tone], className)}>
      <div className="flex gap-2.5">
        <span aria-hidden="true" className="font-semibold">
          {glyphs[tone]}
        </span>
        <div className="min-w-0 flex-1">
          {title && <p className="font-medium">{title}</p>}
          {children && <div className={cx(title ? 'mt-1' : undefined, 'text-[13px] leading-relaxed')}>{children}</div>}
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
      <p className="text-sm font-medium text-ink">{title}</p>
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
          <tr className="text-xs uppercase tracking-wide text-ink-faint">
            {head.map((h, i) => (
              <th key={i} className="px-5 py-2.5 font-medium">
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

export function PageHeader({
  eyebrow,
  title,
  actions,
  children,
}: {
  eyebrow?: ReactNode
  title: ReactNode
  actions?: ReactNode
  children?: ReactNode
}) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        {eyebrow && <p className="text-xs font-medium uppercase tracking-wide text-ink-faint">{eyebrow}</p>}
        <h1 className="mt-0.5 text-xl font-semibold tracking-tight">{title}</h1>
        {children && <p className="mt-1 max-w-readable text-sm text-ink-muted">{children}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </header>
  )
}
