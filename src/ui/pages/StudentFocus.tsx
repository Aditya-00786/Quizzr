/**
 * The screens of the focus rules, on the student's phone: the note before the
 * quiz, the countdown when they leave, the notice when they come back, and the
 * suspension.
 *
 * The note gives the rules in words, not numbers — how long, how often — on
 * purpose: it is there to say that leaving matters, not to hand out an
 * allowance. The countdown, when it appears, shows the time that is left.
 */

import { useEffect, useState } from 'react'
import { suspendReasonSentence, type SuspendReason } from '@core/focusRules.ts'
import { Button, cx } from '../components/primitives.tsx'
import { ClockDisc, Icon, Shape } from '../components/board.tsx'
import { useWide } from '../hooks/useWide.ts'

type NoteVariant = 'before' | 'started' | 'reinstated'

const HEADINGS: Record<NoteVariant, string> = {
  before: 'Before you start',
  started: 'The quiz has started',
  reinstated: "You're back in",
}

/**
 * The standard instructions, the instructor's own note under them, and the
 * one tap that puts the phone in full screen and keeps it awake.
 */
export function PreQuizNote({
  variant,
  enforced,
  fullscreenSupported,
  note,
  onReady,
}: {
  variant: NoteVariant
  /** The quiz suspends students who leave it. */
  enforced: boolean
  fullscreenSupported: boolean
  note: string | null
  onReady: () => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const fullscreen = enforced && fullscreenSupported

  // Each line marked with one of the four shapes, in the mark's order.
  const rules: Array<{
    shape: 'circle' | 'square' | 'triangle' | 'quarter'
    colour: 'red' | 'blue' | 'yellow' | 'ink'
    text: string
  }> = [
    {
      shape: 'circle',
      colour: 'red',
      text: 'Each question is on the screen at the front. You answer it here.',
    },
    {
      shape: 'square',
      colour: 'blue',
      text: 'Tap an answer, then Submit. If time runs out first, your choice is submitted for you.',
    },
    ...(enforced
      ? [
          {
            shape: 'triangle' as const,
            colour: 'yellow' as const,
            text: fullscreenSupported
              ? 'Stay on this page, in full screen, until the quiz ends. Switching to another app, tab or window, or leaving full screen, can get you suspended, and then the quiz does not count for you.'
              : 'Stay on this page until the quiz ends. Switching to another app or tab can get you suspended, and then the quiz does not count for you.',
          },
        ]
      : []),
    {
      shape: enforced ? 'quarter' : 'triangle',
      colour: enforced ? 'ink' : 'yellow',
      text: 'Turn on Do Not Disturb, and stay on the Wi-Fi.',
    },
  ]

  const label = variant === 'before' ? "I'm ready" : 'Return to the quiz'
  const effect = fullscreen
    ? 'Goes full screen and keeps your screen on.'
    : 'Keeps your screen on.'

  return (
    <div className="flex flex-1 flex-col lg:mx-auto lg:w-full lg:max-w-3xl lg:pt-6">
      <h1 className="display text-[44px] lg:text-[96px]">{HEADINGS[variant]}</h1>

      {variant === 'reinstated' ? (
        <p className="mt-5 max-w-readable text-[17px] leading-relaxed lg:mt-8 lg:text-[20px]">
          Your instructor lifted the suspension, so the quiz counts for you again, with the answers
          you gave before it.
          {enforced && (fullscreenSupported
            ? ' Stay on this page, in full screen, until the quiz ends.'
            : ' Stay on this page until the quiz ends.')}
        </p>
      ) : (
        <ul className="mt-6 border-b-[3px] border-ink lg:mt-10">
          {rules.map((rule) => (
            <li
              key={rule.text}
              className="flex gap-4 border-t-[3px] border-ink py-4 text-[17px] leading-snug lg:gap-6 lg:py-5 lg:text-[20px]"
            >
              <Shape kind={rule.shape} colour={rule.colour} size={16} className="mt-1 shrink-0 lg:mt-1.5" />
              <span className="min-w-0 flex-1">{rule.text}</span>
            </li>
          ))}
        </ul>
      )}

      {note && variant !== 'reinstated' && (
        <figure className="mt-6 bg-shape-yellow px-4 py-4 text-ink lg:mt-10 lg:px-6 lg:py-5">
          <figcaption className="text-[12px] font-bold uppercase tracking-[0.16em] lg:text-[13px]">
            From your instructor
          </figcaption>
          <p className="mt-2 whitespace-pre-line text-[17px] leading-relaxed lg:text-[20px]">{note}</p>
        </figure>
      )}

      {/* Under the thumb, where Submit will be. */}
      <div className="sticky bottom-0 -mx-6 -mb-6 mt-auto bg-paper px-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-6 lg:static lg:mx-0 lg:mb-0 lg:mt-10 lg:px-0 lg:pb-0">
        <Button
          variant="primary"
          size="lg"
          className="w-full lg:w-auto lg:min-w-[22rem]"
          busy={busy}
          onClick={() => {
            setBusy(true)
            void onReady().finally(() => setBusy(false))
          }}
        >
          {label}
        </Button>
        <p className="mt-2.5 text-center text-[14px] text-ink-muted lg:text-left lg:text-[16px]">{effect}</p>
      </div>
    </div>
  )
}

/**
 * Ready, but out of full screen before the quiz has started: nothing is
 * counted yet, and the way back is one tap.
 */
export function FullscreenPrompt({ onReturn }: { onReturn: () => Promise<void> }) {
  return (
    <div className="mt-8 flex flex-col items-center gap-3 lg:mt-10">
      <p className="text-[15px] text-ink-muted lg:text-[18px]">The quiz runs in full screen.</p>
      <Button variant="secondary" onClick={() => void onReturn()}>
        <Icon name="expand" />
        Go full screen
      </Button>
    </div>
  )
}

/**
 * Away while the rules run, with the page still in view — out of full screen,
 * or another window in front. Covers the quiz until the student is back, with
 * the time they have left to come back in.
 *
 * In the grace period at Start the absence is not counting yet, so the sheet
 * is calmer: an ink clock for the grace that is left and a plain "go full
 * screen". When the grace runs out it turns into the red countdown.
 */
export function AwayOverlay({
  awaySince,
  awayLimitMs,
  fullscreenSupported,
  inFullscreen,
  onReturn,
}: {
  awaySince: number
  awayLimitMs: number
  fullscreenSupported: boolean
  inFullscreen: boolean
  onReturn: () => Promise<void>
}) {
  const wide = useWide()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 250)
    return () => window.clearInterval(timer)
  }, [])

  const graceMs = Math.max(0, awaySince - now)
  const inGrace = graceMs > 0
  const leftMs = Math.max(0, awayLimitMs - Math.max(0, now - awaySince))
  const seconds = Math.ceil((inGrace ? graceMs : leftMs) / 1000)
  const needsFullscreen = fullscreenSupported && !inFullscreen

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="away-title"
      aria-describedby="away-detail"
      className="fixed inset-0 z-50 flex flex-col items-center justify-center overflow-hidden bg-paper px-6 pb-10 text-center"
    >
      <div
        aria-hidden="true"
        className={cx(
          'pointer-events-none absolute inset-x-0 top-0 h-3 lg:h-4',
          inGrace ? 'bg-ink' : 'bg-shape-red',
        )}
      />
      <ClockDisc
        seconds={String(seconds)}
        fraction={inGrace ? null : awayLimitMs > 0 ? leftMs / awayLimitMs : 0}
        size={wide ? 300 : 200}
        tone={inGrace ? 'ink' : 'red'}
      />
      <h1 id="away-title" className="display mt-8 text-[44px] lg:mt-12 lg:text-[96px]">
        {inGrace ? 'The quiz has started' : 'You left the quiz'}
      </h1>
      <p id="away-detail" className="mt-4 max-w-sm text-[17px] text-ink-muted lg:mt-6 lg:max-w-xl lg:text-[22px]">
        {inGrace
          ? needsFullscreen
            ? 'Go full screen before the clock runs out.'
            : 'Come back to the quiz before the clock runs out.'
          : leftMs > 0
            ? 'Come back before the time runs out, or you are suspended and the quiz does not count for you.'
            : 'Time is up.'}
      </p>
      <Button
        variant="primary"
        size="lg"
        autoFocus
        className="mt-8 w-full max-w-sm lg:mt-12"
        onClick={() => void onReturn()}
      >
        {needsFullscreen && <Icon name="expand" />}
        {needsFullscreen ? (inGrace ? 'Go full screen' : 'Return to full screen') : 'Return to the quiz'}
      </Button>
    </div>
  )
}

/**
 * The quiz was opened again in another tab, and that tab is now the one that
 * counts: this one stops reporting, so a forgotten tab cannot report the
 * student as gone.
 */
export function OtherTab({ onUseThisTab }: { onUseThisTab: () => void }) {
  return (
    <div className="flex flex-1 flex-col justify-center pb-16 lg:mx-auto lg:w-full lg:max-w-3xl">
      <h1 className="display text-[44px] lg:text-[96px]">Open in another tab</h1>
      <p className="mt-5 max-w-readable text-[17px] leading-relaxed text-ink-muted lg:mt-8 lg:text-[20px]">
        This quiz is open in another tab, and that one is the quiz now. Close this tab, or use this
        one instead.
      </p>
      <Button variant="secondary" className="mt-8 self-start lg:mt-10" onClick={onUseThisTab}>
        Use this tab
      </Button>
    </div>
  )
}

/** Back from an absence that counted: said once, briefly, at the top. */
export function LeaveNotice({ text, onDismiss }: { text: string; onDismiss: () => void }) {
  return (
    <div role="status" className="flex items-start gap-3 bg-shape-yellow px-6 py-3 text-ink lg:items-center lg:px-16 lg:py-4">
      <Icon name="alert" className="mt-0.5 shrink-0 text-[18px] lg:mt-0 lg:text-[20px]" />
      <p className="min-w-0 flex-1 text-[15px] font-semibold leading-snug lg:text-[17px]">{text}</p>
      <button
        type="button"
        onClick={onDismiss}
        aria-label="Dismiss"
        className="-mr-2 -mt-1 flex h-9 w-9 shrink-0 items-center justify-center hover:bg-ink hover:text-paper lg:mt-0"
      >
        <Icon name="cross" />
      </button>
    </div>
  )
}

/**
 * Suspended. The quiz does not count for the student, and nothing more is
 * accepted from this phone, unless an instructor reinstates them — then it
 * counts again with everything they answered before. The screen carries on by
 * itself when they do.
 */
export function SuspendedView({
  reason,
  awayLimitMs,
  maxLeaves,
}: {
  reason: SuspendReason | null
  awayLimitMs: number
  maxLeaves: number
}) {
  const wide = useWide()
  return (
    <div className="flex flex-1 flex-col justify-center pb-16 lg:mx-auto lg:w-full lg:max-w-3xl">
      {/* No entry: the red disc barred across, in the composition's flat paint. */}
      <div aria-hidden="true" className="relative" style={{ width: wide ? 160 : 96, height: wide ? 160 : 96 }}>
        <Shape kind="circle" colour="red" size="100%" />
        <span className="absolute inset-x-[18%] top-1/2 h-[16%] -translate-y-1/2 bg-paper" />
      </div>
      <h1 className="display mt-8 text-[52px] lg:mt-12 lg:text-[112px]">Suspended</h1>
      <p className="mt-4 text-[19px] font-semibold leading-snug lg:mt-6 lg:text-[26px]">
        {suspendReasonSentence(reason, awayLimitMs, maxLeaves)}
      </p>
      <p
        className={cx(
          'mt-6 max-w-readable border-t-[3px] border-ink pt-5 text-[16px] leading-relaxed text-ink-muted',
          'lg:mt-10 lg:pt-6 lg:text-[20px]',
        )}
      >
        This quiz does not count for you now. If your instructor reinstates you, it counts again,
        with the answers you gave before the suspension. Ask them, and keep this page open: the
        quiz comes back here when they do.
      </p>
    </div>
  )
}
