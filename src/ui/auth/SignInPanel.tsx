/**
 * The one sign-in surface, used by both audiences (PRD §3.3, §8.1).
 *
 * There are two entry points and they are deliberately separate:
 *
 *   /       students. Sign in, then enter a join code.
 *   /admin  staff. Sign in, then the course dashboard.
 *
 * Separate entry points, but ONE authentication path: the same Google OAuth with
 * the same domain hint, and the same domain check in the database behind it. The
 * `audience` prop changes only the wording — nothing about it grants anything.
 * A student who signs in at /admin gets a dashboard with no courses on it,
 * because capability comes from course_members, not from which page they used.
 */

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { devSignIn, signInWithGoogle } from '@data/auth.ts'
import { ALLOWED_EMAIL_DOMAIN, UserError } from '@data/client.ts'
import { forgetAccount, lapsedAccount } from './rememberedAccount.ts'
import { Button, Field, Input, Notice } from '../components/primitives.tsx'
import { Icon, Shape, Wordmark } from '../components/board.tsx'
import { describeError } from '../errors.ts'
import { useWide } from '../hooks/useWide.ts'

/**
 * The layout every pre-auth screen shares: vertically centred, phone-width, with
 * the product name and what it is.
 *
 * Extracted rather than repeated because these screens are reached from
 * different routes — `/`, `/admin`, and the domain rejection — and duplicated
 * class lists drift. They did: the staff sign-in was top-aligned and missing the
 * tagline while the student page was centred and had it.
 */
export function AuthScreen({
  children,
  variant = 'signin',
  topLine,
}: {
  children: ReactNode
  /** signin: the full composition and the name. join: a quieter corner, the
      wordmark small, the screen given to the code. */
  variant?: 'signin' | 'join'
  /** Shown beside the small wordmark on the join variant: who is signed in. */
  topLine?: ReactNode
}) {
  if (variant === 'join') {
    return (
      <SheetScreen>
        {/* The name gets its own line rather than truncating beside the
            wordmark: "Aarav S…" is exactly the ambiguity full names exist to
            remove. */}
        <header className="relative pr-[110px] pt-9 lg:pr-0 lg:pt-0">
          <Wordmark className="text-[18px] lg:text-[28px]" />
          {topLine && (
            <span className="mt-2 block text-[12px] font-bold uppercase tracking-[0.16em] text-ink-muted lg:text-[13px]">
              {topLine}
            </span>
          )}
        </header>
        <div className="relative mt-7 flex flex-1 flex-col">{children}</div>
      </SheetScreen>
    )
  }

  return (
    <FramedSheet>
      <header>
        <h1>
          <Wordmark className="text-[32px] lg:text-[64px]" />
        </h1>
        <p className="mt-2 text-[15px] font-medium leading-snug text-ink-muted lg:mt-3 lg:text-lg">
          Live Quizzing for BITS Goa
        </p>
        <span aria-hidden="true" className="mb-[22px] mt-5 block h-1 bg-ink lg:mb-8 lg:mt-7 lg:h-1.5" />
      </header>
      {children}
    </FramedSheet>
  )
}

/**
 * The framed sheet: the composition fills the screen and bleeds off its
 * corners, and the screen's content is one framed sheet laid on top. The same
 * object on a phone and a laptop; only the scale changes, set once here as
 * sizes the shapes read, so there is one composition rather than two. On a
 * phone the shapes also scale with the screen's height, capped at their
 * designed size, so a short phone gets the same arrangement smaller.
 */
export function FramedSheet({ children }: { children: ReactNode }) {
  const { screenRef, sheetRef, placement } = useCentredOnOpen()

  return (
    <div
      className={[
        'first-screen relative overflow-hidden px-5 pt-10 lg:px-10 lg:pt-20',
        '[--circle:min(300px,37vh)] [--square:min(200px,25vh)] [--tri-w:min(150px,18.5vh)] [--tri-h:min(130px,16vh)]',
        'lg:[--circle:640px] lg:[--square:380px] lg:[--tri-w:300px] lg:[--tri-h:260px]',
      ].join(' ')}
      style={placement ? { paddingTop: placement.top } : undefined}
    >
      {/* The first screen: it measures what the browser shows on opening, and
          holds the circle, which stays at the top of the page. */}
      <div ref={screenRef} aria-hidden="true" className="first-screen-layer pointer-events-none absolute inset-x-0 top-0">
        <Shape
          kind="circle"
          colour="red"
          size="var(--circle)"
          className="absolute -right-[110px] -top-[110px] lg:-right-[160px] lg:-top-[220px]"
        />
      </div>

      <div
        ref={sheetRef}
        // z-10: where a shape and the sheet meet, the shape goes under it. The
        // band below comes later in the page, so without this it would paint
        // the triangle's tip over the sheet's frame.
        className="relative z-10 mx-auto flex w-full flex-col border-[6px] border-ink bg-surface-field px-[22px] pb-7 pt-[26px] lg:w-[560px] lg:px-[54px] lg:pb-[52px] lg:pt-12"
      >
        {children}
      </div>

      {/* The screen's lower edge rides under the sheet: the square and the
          triangle sit on this band, so when the sheet grows (the dev sign-in, a
          long notice) they move down with it, keeping the overlap they were
          drawn with rather than disappearing under it. */}
      <div
        aria-hidden="true"
        className="pointer-events-none relative -mx-5 h-10 lg:-mx-10 lg:h-20"
        style={placement ? { height: placement.below } : undefined}
      >
        <Shape
          kind="square"
          colour="blue"
          size="var(--square)"
          className="absolute -bottom-[60px] -left-[60px] lg:-bottom-[90px] lg:-left-[90px]"
        />
        <Shape
          kind="triangle"
          colour="yellow"
          size="var(--tri-w)"
          style={{ height: 'var(--tri-h)' }}
          className="absolute bottom-[70px] right-6 lg:bottom-[90px] lg:right-[120px]"
        />
      </div>
    </div>
  )
}

/**
 * Centres the sheet in the first screen once, and then lets it grow downward.
 *
 * CSS centring would re-centre on every change of height, so opening the dev
 * sign-in would push the sheet up over the circle as well as down. Measuring
 * once and fixing the gap above means the top stays put and everything below
 * the sheet moves with its bottom edge. It re-measures only when the first
 * screen itself changes size (a rotation, a resized window) — not when a phone
 * hides its toolbars on scroll, since the first screen is measured in svh.
 */
function useCentredOnOpen() {
  const screenRef = useRef<HTMLDivElement | null>(null)
  const sheetRef = useRef<HTMLDivElement | null>(null)
  const [placement, setPlacement] = useState<{ top: number; below: number } | null>(null)

  useLayoutEffect(() => {
    const screen = screenRef.current
    const sheet = sheetRef.current
    if (!screen || !sheet) return

    const place = () => {
      const wide = window.matchMedia('(min-width: 1024px)').matches
      // The least space kept above the sheet, and under it for the shapes,
      // when the sheet is already taller than the screen.
      const floor = wide ? 48 : 40
      const minBelow = wide ? 200 : 120
      const centred = Math.round((screen.offsetHeight - sheet.offsetHeight) / 2)
      setPlacement(centred > floor ? { top: centred, below: centred } : { top: floor, below: minBelow })
    }

    place()
    // The sheet's height changes once Jost replaces the fallback face.
    void document.fonts?.ready.then(place)

    let size = `${screen.offsetWidth}x${screen.offsetHeight}`
    const observer = new ResizeObserver(() => {
      const next = `${screen.offsetWidth}x${screen.offsetHeight}`
      if (next === size) return
      size = next
      place()
    })
    observer.observe(screen)
    return () => observer.disconnect()
  }, [])

  return { screenRef, sheetRef, placement }
}

/**
 * The screens after sign-in and before the quiz — entering the code, joining,
 * the errors on the way. On a phone, a column with a yellow quarter in the
 * corner. From lg up, the sign-in's own framed sheet: centred in what the
 * browser shows, the shapes laid around it, so signing in and joining read as
 * one place on a laptop.
 */
export function SheetScreen({ children }: { children: ReactNode }) {
  const wide = useWide()
  if (wide) return <FramedSheet>{children}</FramedSheet>
  return (
    <div className="relative mx-auto flex min-h-screen max-w-md flex-col overflow-hidden px-6 pb-10">
      {/* A child of the padded column, not of its content, so it meets the
          screen's edge rather than stopping at the gutter. */}
      <Shape kind="quarter" colour="yellow" size={120} className="absolute right-0 top-0" />
      <div className="relative flex flex-1 flex-col">{children}</div>
    </div>
  )
}

export function SignInPanel({
  audience,
  redirectTo,
  onSignedIn,
  otherEntry = true,
}: {
  audience: 'student' | 'staff'
  /** Where Dev sign-in reloads to. Google sign-in stays on the page. */
  redirectTo: string
  /** Dev sign-in only: OAuth reloads the page and needs no callback. */
  onSignedIn?: (() => void) | undefined
  /** A link to the other audience's sign-in. Off where the page is about one
      quiz (a join link), so nothing leads away from the code it carries. */
  otherEntry?: boolean
}) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // A session that lapsed here, rather than one signed out of: say so, and sign
  // back in as the same account unless they choose another.
  const [lapsed, setLapsed] = useState(lapsedAccount)

  const copy =
    audience === 'student'
      ? {
          heading: 'Sign in to join a quiz',
          detail: 'Use the Google account your campus email is on.',
        }
      : {
          heading: 'Staff sign in',
          detail: 'Courses you own, co-teach or assist will appear after you sign in.',
        }

  return (
    <div>
      <h2 className="text-[22px] font-bold leading-tight lg:display lg:text-[40px]">{copy.heading}</h2>
      <p className="mt-2 text-base leading-relaxed text-ink-muted lg:mt-4 lg:text-lg">{copy.detail}</p>

      {lapsed && (
        <Notice tone="warn" className="mt-6" title="Your session expired">
          <p>
            Sign in again as <span className="break-all font-bold">{lapsed}</span> to carry on where
            you were.
          </p>
          <button
            type="button"
            onClick={() => {
              forgetAccount()
              setLapsed(null)
            }}
            className="mt-2 font-bold underline decoration-2 underline-offset-4 hover:text-ink-muted"
          >
            Use another account
          </button>
        </Notice>
      )}

      <Button
        variant="primary"
        size="lg"
        className="mt-8 w-full"
        busy={busy}
        onClick={() => {
          setBusy(true)
          setError(null)
          // Called straight from the click, before any await: the popup must
          // open inside the gesture. On success the page re-renders signed in.
          // Busy stays on through success: the sheet is replaced by the
          // signed-in page.
          signInWithGoogle({ loginHint: lapsed ?? undefined }).catch((e: unknown) => {
            // Closing the popup is a choice, not a failure.
            if (!(e instanceof UserError && e.code === 'ERR_GOOGLE_CANCELLED')) {
              setError(describeError(e, 'Could not start Google sign-in. Try again.'))
            }
            setBusy(false)
          })
        }}
      >
        Sign in with Google
      </Button>

      <p className="mt-3 text-[13px] text-ink-muted">
        Campus accounts only · {ALLOWED_EMAIL_DOMAIN}
      </p>

      {error && (
        <Notice tone="bad" className="mt-3">
          {error}
        </Notice>
      )}

      {/* For whoever opened the other door. Quiet, under the one button that
          matters, and only before signing in: both doors are the same sign-in,
          so this changes the wording that follows, never what anyone can do. */}
      {otherEntry && (
        <p className="mt-6 border-t border-line pt-4 text-[14px] text-ink-muted">
          {audience === 'student' ? 'Teaching a course?' : 'Here to take a quiz?'}{' '}
          <Link
            to={audience === 'student' ? '/admin' : '/'}
            className="inline-flex items-center gap-1 font-bold text-ink underline decoration-2 underline-offset-4 hover:text-ink-muted"
          >
            {audience === 'student' ? 'Staff sign in' : 'Student sign in'}
            <Icon name="arrowRight" />
          </Link>
        </p>
      )}

      {import.meta.env.DEV && <DevSignIn redirectTo={redirectTo} onSignedIn={onSignedIn} />}
    </div>
  )
}

/**
 * Development-only password sign-in.
 *
 * Google OAuth cannot be exercised against a local `supabase start` stack, and
 * the alternative is a surface nobody can log into while building it. Guarded by
 * import.meta.env.DEV, so it is removed from a production build by dead-code
 * elimination rather than by remembering to take it out.
 */
function DevSignIn({
  redirectTo,
  onSignedIn,
}: {
  redirectTo: string
  onSignedIn?: (() => void) | undefined
}) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const seeded = useSeededPersonas()

  function signIn(withEmail: string, withPassword: string) {
    setBusy(true)
    setError(null)
    void devSignIn(withEmail, withPassword)
      .then(() => {
        if (onSignedIn) onSignedIn()
        // Replace, so Back from the signed-in page does not return to the form.
        else window.location.replace(redirectTo)
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => setBusy(false))
  }

  return (
    <details className="group mt-8 border-t-[3px] border-ink pt-3">
      <summary className="board-label flex cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden">
        <Icon name="chevronDown" className="text-[14px] text-ink transition-transform duration-200 group-open:rotate-180" />
        Dev sign-in (local only)
      </summary>
      <div className="mt-3 space-y-3">
        <Notice tone="warn" title="Development affordance">
          Present only in dev builds, so the app can be exercised against a local Supabase stack.
        </Notice>

        {/* One tap per seeded account. Typing f20230104@goa.bits-pilani.ac.in on
            a phone keyboard, once per persona, is the sort of friction that stops
            people from testing on the device that actually matters. */}
        {seeded && (
          <div>
            <p className="board-label">Seeded accounts</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {seeded.personas.map((p) => (
                <button
                  key={p.email}
                  type="button"
                  disabled={busy}
                  onClick={() => signIn(p.email, seeded.password)}
                  className="border-2 border-ink px-2 py-1 text-left text-[12px] leading-tight hover:bg-ink hover:text-paper disabled:opacity-50"
                  title={p.email}
                >
                  <span className="block font-medium">{p.name}</span>
                  <span className="block opacity-70">{p.label}</span>
                </button>
              ))}
            </div>
            {/* One code per section of each demo course; they change every seed. */}
            <ul className="mt-2 space-y-0.5 text-[12px] text-ink-faint">
              {(seeded.joinCodes ?? []).map((c) => (
                <li key={c.joinCode}>
                  {c.section} <span className="font-mono text-ink-muted">{c.joinCode}</span>
                </li>
              ))}
              <li>
                Password <span className="font-mono text-ink-muted">{seeded.password}</span>
              </li>
            </ul>
          </div>
        )}

        <Field label="Email">
          <Input value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
        </Field>
        <Field label="Password" error={error}>
          <Input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="off"
          />
        </Field>
        <Button className="w-full" busy={busy} onClick={() => signIn(email, password)}>
          Sign in
        </Button>
      </div>
    </details>
  )
}

interface SeededPersonas {
  password: string
  /** One per section of each demo course, labelled with both. */
  joinCodes?: Array<{ section: string; joinCode: string }>
  personas: Array<{ email: string; name: string; kind: string; label: string }>
}

/**
 * Reads the account list `scripts/seed-dev.mjs` writes.
 *
 * A fetched file rather than an env var, so re-seeding does not need the dev
 * server restarted. It is gitignored, so it is absent from a real build — and
 * this hook is only ever called from DEV-gated code, so the fetch is dead-code
 * eliminated in production regardless.
 */
function useSeededPersonas(): SeededPersonas | null {
  const [seeded, setSeeded] = useState<SeededPersonas | null>(null)

  useEffect(() => {
    let live = true
    void fetch('/dev-personas.json')
      .then((r) => (r.ok ? (r.json() as Promise<SeededPersonas>) : null))
      .then((data) => {
        // Vite serves index.html for unknown paths, so a missing file arrives as
        // HTML that json() rejects on — hence the catch, and the shape check.
        if (live && data && Array.isArray(data.personas)) setSeeded(data)
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [])

  return seeded
}
