/**
 * The projector view (PRD §3.6, §4.1, §13).
 *
 * Read-only public state ONLY. No controls, no roster, no answer key before
 * SHOWING_STATS, no other sessions, and no access requests — that last one
 * matters because the pending queue carries student emails, and this screen is
 * pointed at a lecture theatre.
 *
 * The lobby shows a COUNT of who has joined, never the names. It used to list
 * them, which was already in tension with "no roster" on a screen a whole room
 * is looking at, and became plainly wrong once display names went from "Aarav S."
 * to the full name. The names are not hidden here — they are not fetched, so the
 * projector never receives them.
 *
 * It runs under the running staff member's own session: no separate token, no
 * second identity (§3.6). Kiosk mode means no navigation is rendered; the only
 * way out is closing the window.
 *
 * Type sizes are set for 1920×1080 legible at 15 m — question ≥ 44px, options
 * ≥ 32px (§13). Those are the `projector-q` and `projector-o` scales.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  podiumDisplayOrder,
  podiumHeight,
  splitPodium,
  type PodiumEntry,
} from '@core/podium.ts'
import { LoadingScreen } from '../auth/AuthProvider.tsx'
import { NotAuthorised, RequireCourseCapability } from '../auth/RequireStaff.tsx'
import { QRCodeSVG } from 'qrcode.react'
import {
  getLeaderboardTop,
  getLiveSession,
  getProgress,
  listSessionQuestions,
  watchSessionRow,
  type LeaderboardRow,
  type LiveSession,
  type SessionQuestion,
} from '@data/liveSession.ts'
import { formatClock, useCountdown, useServerClock } from '../hooks/useServerClock.ts'
import { MarkdownMath, preloadMathFonts } from '../components/MarkdownMath.tsx'
import { cx } from '../components/primitives.tsx'
import {
  ClockDisc,
  CodeCells,
  Icon,
  Pedestal,
  Roll,
  Shape,
  Stops,
} from '../components/board.tsx'
const IDLE_LOCK_MS = 30 * 60 * 1000

/**
 * §3.1 lists "launch and run sessions, open projector" as a capability, and this
 * route enforced none of it: anyone signed in who had the URL got the projector,
 * including students. That matters more here than the wording suggests — the
 * projector reveals the correct answer at SHOWING_STATS and shows the full
 * leaderboard, where a student's own screen shows the top ten.
 */
export function Projector() {
  const { sessionId = '' } = useParams()

  const meta = useQuery({
    queryKey: ['session-course', sessionId],
    queryFn: () => getLiveSession(sessionId),
    retry: false,
  })

  if (meta.isLoading) return <LoadingScreen />
  // Not visible is not distinguishable from not permitted, and should not be.
  if (meta.error || !meta.data) {
    return <NotAuthorised detail="This session is not available to your account." />
  }

  return (
    <RequireCourseCapability courseId={meta.data.courseId} capability="run_sessions">
      <ProjectorView sessionId={sessionId} />
    </RequireCourseCapability>
  )
}

function ProjectorView({ sessionId }: { sessionId: string }) {
  const { clock } = useServerClock()
  const [session, setSession] = useState<LiveSession | null>(null)
  const [questions, setQuestions] = useState<SessionQuestion[]>([])
  const [answered, setAnswered] = useState({ answered: 0, participants: 0 })
  const [leaders, setLeaders] = useState<LeaderboardRow[]>([])
  const [locked, setLocked] = useState(false)

  const refresh = useCallback(async () => {
    const next = await getLiveSession(sessionId)
    setSession(next)
    if (questions.length === 0) setQuestions(await listSessionQuestions(sessionId))
    if (next.state === 'LEADERBOARD' || next.state === 'ENDED') {
      setLeaders(await getLeaderboardTop(sessionId))
    }
  }, [sessionId, questions.length])

  useEffect(() => {
    // The projector renders maths at 48px, where a font swap is visible from the
    // back of the room.
    preloadMathFonts()
    void refresh()
    return watchSessionRow(sessionId, () => void refresh())
  }, [sessionId, refresh])

  // The joined count and the answered counter are the only polling this screen
  // does, and each is scoped to the state that shows it (§12).
  //
  // The lobby polls session_progress, not the participant list: it needs one
  // number, and asking for the roll would pull every student's name onto a
  // projector to render none of them.
  useEffect(() => {
    if (!session) return
    if (session.state === 'LOBBY') {
      const tick = () => void getProgress(sessionId).then(setAnswered)
      tick()
      const timer = window.setInterval(tick, 2000)
      return () => window.clearInterval(timer)
    }
    if (session.state === 'QUESTION_ACTIVE') {
      const tick = () => void getProgress(sessionId).then(setAnswered)
      tick()
      const timer = window.setInterval(tick, 1000)
      return () => window.clearInterval(timer)
    }
    return undefined
  }, [session?.state, sessionId])

  // §3.6 — idle auto-lock after 30 minutes in a terminal state, so a finished
  // quiz is not left on a screen in an empty room.
  useEffect(() => {
    if (!session) return
    if (session.state !== 'ENDED' && session.state !== 'ABANDONED') {
      setLocked(false)
      return
    }
    const timer = window.setTimeout(() => setLocked(true), IDLE_LOCK_MS)
    return () => window.clearTimeout(timer)
  }, [session?.state])

  const { remainingMs } = useCountdown(session?.deadlineAt ?? null, clock)
  const transition = useCountdown(session?.nextQuestionStartAt ?? null, clock)

  if (!session) {
    return (
      <Stage>
        <Centred>
          <Waiting label="Connecting" />
        </Centred>
      </Stage>
    )
  }

  if (locked) {
    return (
      <Stage>
        <Centred>
          <p className="display text-[96px]">Session closed</p>
          <p className="mt-6 text-3xl text-ink-muted">Reload to show it again.</p>
        </Centred>
      </Stage>
    )
  }

  const current = session.currentIndex !== null ? questions[session.currentIndex] : undefined
  const total = questions.length || session.totalQuestions

  switch (session.state) {
    case 'LOBBY':
      return <Lobby session={session} joined={answered.participants} />

    case 'QUESTION_ACTIVE': {
      if (!current) return <Stage><Centred><Waiting /></Centred></Stage>
      const window_ =
        session.deadlineAt && session.questionStartedAt
          ? Date.parse(session.deadlineAt) - Date.parse(session.questionStartedAt)
          : 0
      return (
        <Stage>
          <BoardHeader
            session={session}
            total={total}
            clock={
              <ClockDisc
                seconds={formatClock(remainingMs)}
                fraction={remainingMs !== null && window_ > 0 ? remainingMs / window_ : null}
                size={312}
                label="seconds"
              />
            }
            hero
          />
          {/* The question and nothing else. The options are on the phones, and
              splitting them this way is what makes being in the room matter: a
              shared join code delivers four options and no question.

              It also buys legibility. With the option list gone the question has
              the whole board, which is the thing §13 needs readable at 15 m. */}
          <FittedQuestion
            textMd={current.snapshot.textMd}
            className={cx('font-bold tracking-[-0.01em]', questionSize(current.snapshot.textMd))}
            floorPx={44}
          />
          {/* Answered count only — never the distribution while the question is
              open, which would tell the room what to pick (§4.1). */}
          <Footer>
            <AnsweredMeter answered={answered.answered} of={answered.participants} />
          </Footer>
        </Stage>
      )
    }

    case 'SHOWING_STATS': {
      if (!current) return <Stage><Centred><Waiting /></Centred></Stage>
      const payload = session.revealPayload
      const most = Math.max(1, ...Object.values(payload?.distribution ?? { x: 1 }))
      return (
        <Stage>
          {/* The answers are out: the clock's corner takes a yellow disc,
              bleeding off the edge, where the red one stood. */}
          <Shape kind="circle" colour="yellow" size={300} className="absolute -right-20 -top-20" />
          <BoardHeader session={session} total={total} clock={null} />
          {payload?.voided ? (
            <Centred>
              <p className="display flex items-center gap-6 text-projector-q">
                <Icon name="alert" />
                Question voided
              </p>
              <p className="mt-6 text-3xl text-ink-muted">It scores nothing and counts for no one.</p>
            </Centred>
          ) : (
            <>
              {/* The question again, so the room reads the answers against it.
                  It takes the height the answers and the footer leave, and steps
                  its size down to fit rather than giving the space up: a long
                  question with six options still shows, smaller. */}
              <FittedQuestion
                textMd={current.snapshot.textMd}
                className="max-w-[64ch] text-[4.25rem] font-bold leading-[1.1] tracking-[-0.01em]"
                floorPx={36}
                // With an explanation below, the question still keeps two lines
                // at its floor: the explanation gives way first, never it.
                minHeightClassName={current.snapshot.explanationMd ? 'min-h-[5.5rem]' : 'min-h-0'}
              />
              <ul className="mt-8 shrink-0">
                {current.snapshot.options.map((option) => {
                  const count = payload?.distribution[option.optionId] ?? 0
                  const isCorrect = payload?.correctOptionIds.includes(option.optionId) ?? false
                  return (
                    <li
                      key={option.optionId}
                      className={cx(
                        'grid grid-cols-[minmax(0,34rem),minmax(0,1fr),7.5rem,14rem] items-center gap-6 py-1.5',
                        // A little tighter when an explanation needs the room.
                        current.snapshot.explanationMd ? 'min-h-[4.75rem]' : 'min-h-[5.5rem]',
                        isCorrect ? 'border-t-[6px] border-ink' : 'border-t-2 border-ink',
                      )}
                    >
                      {/* The text, and only the text: no letter, shape or colour
                          per option. Option order is per-student (§5.2), so "B
                          won" or "the triangle won" would name a different answer
                          on every phone. The text is the one thing that reads the
                          same on the board and in every hand — and with the
                          options off the board while the question is open, this
                          is the room's only sight of them. */}
                      <span className={cx('text-projector-o', isCorrect ? 'font-black' : 'font-medium')}>
                        <MarkdownMath source={option.textMd} />
                      </span>
                      <span className="h-11 bg-surface-raised">
                        <span
                          className={cx(
                            'block h-full transition-[width] duration-500 ease-out',
                            isCorrect ? 'bg-action' : 'bg-ink',
                          )}
                          // Ink bars, the right answer's in Bauhaus Blue — colour
                          // marks right, never which option is which. The row
                          // says it too: the heavy rule, the bold text, Correct.
                          style={{
                            width: `${(count / most) * 100}%`,
                            minWidth: count > 0 ? '0.75rem' : 0,
                          }}
                        />
                      </span>
                      <span className="led text-right text-[4.5rem]">{count}</span>
                      {/* The tick slot is always present, empty when the option
                          is wrong, so every bar's track is the same width and the
                          lengths are comparable at all. */}
                      <span
                        aria-hidden={!isCorrect}
                        className="flex items-center gap-3 text-[1.75rem] font-bold uppercase tracking-[0.16em]"
                      >
                        {isCorrect && (
                          <>
                            <Icon name="check" className="text-[2.75rem]" />
                            Correct
                          </>
                        )}
                      </span>
                    </li>
                  )
                })}
              </ul>
              {/* The author's explanation, for the teacher to talk through. Only
                  here, once the answer is out: it gives the answer away, so it is
                  never on the board while the question is open. The phones show
                  it at the same moment, from the reveal payload. Priority when
                  the board is full: the answers keep their
                  rows, the question keeps two lines, and this band gives way —
                  it shrinks, steps its text down to the floor, and past that is
                  cut at the bottom. The whole text is in the student's breakdown. */}
              {current.snapshot.explanationMd && (
                <div className="mt-6 flex max-h-[13rem] min-h-[5rem] shrink items-baseline gap-10 overflow-hidden border-t-[6px] border-shape-yellow pt-5">
                  <span className="shrink-0 text-[1.75rem] font-bold uppercase leading-[1.375] tracking-[0.16em]">
                    Explanation
                  </span>
                  <FittedText
                    textMd={current.snapshot.explanationMd}
                    className="text-[2.75rem] font-medium leading-[1.375]"
                    floorPx={32}
                    boxClassName="max-h-full min-h-0 min-w-0 flex-1 self-stretch"
                  />
                </div>
              )}
            </>
          )}
          <Footer>
            <AnsweredMeter answered={payload?.answered ?? 0} of={payload?.participants ?? 0} />
          </Footer>
        </Stage>
      )
    }

    case 'TRANSITION_COUNTDOWN':
      return (
        <Stage>
          <BoardHeader session={session} total={total} clock={null} />
          <Centred>
            <ClockDisc
              seconds={formatClock(transition.remainingMs)}
              fraction={
                transition.remainingMs !== null && session.transitionMs > 0
                  ? transition.remainingMs / session.transitionMs
                  : null
              }
              size={420}
              label={null}
            />
            <p className="mt-10 text-[2rem] font-bold uppercase tracking-[0.16em]">Until the next question</p>
          </Centred>
        </Stage>
      )

    case 'LEADERBOARD':
    case 'ENDED':
      return (
        <Stage>
          <div className="mb-8 flex items-baseline gap-8">
            <h1 className="display text-[6rem]">
              {session.state === 'ENDED' ? 'Final standings' : 'Leaderboard'}
            </h1>
            <span className="truncate text-[1.5rem] font-bold uppercase tracking-[0.16em] text-ink-muted">
              {session.quizTitle}
            </span>
          </div>
          <Podium rows={leaders} />
          {/* Stated on the projector deliberately: without it a student
              screenshots a board that later changes (§6.6). */}
          <Footer>
            <span className="text-[1.5rem] font-bold uppercase tracking-[0.16em] text-ink-muted">
              Provisional — the published standing is the authoritative one
            </span>
          </Footer>
        </Stage>
      )

    case 'PAUSED':
      return (
        <Stage>
          <BoardHeader session={session} total={total} clock={null} />
          <Centred>
            <p className="display flex items-center gap-10 text-[8rem]">
              <Icon name="pause" className="text-accent" />
              Paused
            </p>
          </Centred>
        </Stage>
      )

    default:
      return (
        <Stage>
          <Centred>
            <p className="display text-[96px]">Session {session.state.toLowerCase()}</p>
          </Centred>
        </Stage>
      )
  }
}

function Lobby({ session, joined }: { session: LiveSession; joined: number }) {
  const joinUrl = `${window.location.origin}/join/${session.joinCode}`

  return (
    <BoardCanvas>
      <div className="projector relative flex h-full w-full overflow-hidden bg-paper text-ink">
        {/* The left third is a blue field carrying the section's name; a yellow
            disc laid over its lower edge holds the two halves together. */}
        <div className="relative flex w-[33%] shrink-0 flex-col bg-shape-blue px-16 py-14 text-paper">
          <h1 className="display text-[7.5rem]">{session.sectionName}</h1>
          <p className="mt-6 text-[1.75rem] font-bold leading-snug">{session.quizTitle}</p>
        </div>
        <Shape
          kind="circle"
          colour="yellow"
          size={380}
          className="absolute bottom-[-150px] left-[calc(33%-300px)]"
        />

        <div className="relative flex min-w-0 flex-1 flex-col px-20 py-14">
          <div className="flex items-start gap-16">
            <div>
              <CodeCells value={session.joinCode} size="xl" align="start" className="w-[486px] flex-wrap" />
              <span className="sr-only">Join code {session.joinCode}</span>
              <p aria-hidden="true" className="mt-6 text-[1.75rem] font-bold uppercase tracking-[0.16em]">Join code</p>
            </div>

            <div className="flex flex-col items-start">
              {/* The code stays dark-on-light. Phone cameras read an inverted QR
                  code unreliably, and a failed scan in a hall of sixty is sixty
                  people typing the code instead. */}
              {/* As large as the board allows beside the code, so it scans from the
                  back rows: 520px is about 16px a module. The quiet zone is part of the code, two
                  modules of paper inside the frame, so a camera does not read the
                  black frame as part of the pattern. */}
              <div className="border-[6px] border-ink bg-paper">
                <QRCodeSVG
                  value={joinUrl}
                  size={520}
                  marginSize={2}
                  level="M"
                  bgColor="#f1efe9"
                  fgColor="#151515"
                />
              </div>
              <p className="mt-6 max-w-[30rem] text-[1.5rem] leading-snug text-ink-muted">
                Scan, or go to <span className="font-bold text-ink">{window.location.host}</span> and enter
                the code
              </p>
            </div>
          </div>

          <div className="mt-auto flex items-baseline gap-6 border-t-[10px] border-ink pt-6">
            <Roll value={String(joined)} className="led text-[7rem] text-accent" />
            <span className="text-[2.5rem] font-bold uppercase tracking-[0.04em]">joined</span>
          </div>
        </div>
      </div>
    </BoardCanvas>
  )
}

/**
 * The board is laid out for 1920×1080 (§13) and scaled as one piece to the
 * window, so a projector at 1280×720 shows the board that was checked at full
 * size rather than the same rem sizes crammed into less height (which is how a
 * long question came to run up over the header).
 *
 * The board takes the screen's shape rather than letterboxing it: it is at
 * least 1920 wide and 1080 tall, and grows in whichever direction the screen is
 * longer — a 16:10 laptop gets a 1920×1200 board, an ultrawide a wider one — so
 * the layout uses the extra room and the board always fills the screen.
 */
const BOARD_W = 1920
const BOARD_H = 1080

function boardSize() {
  const aspect = window.innerWidth / window.innerHeight
  const width = Math.max(BOARD_W, BOARD_H * aspect)
  const height = Math.max(BOARD_H, BOARD_W / aspect)
  return { width, height, scale: window.innerWidth / width }
}

function BoardCanvas({ children }: { children: React.ReactNode }) {
  const [board, setBoard] = useState(boardSize)
  useEffect(() => {
    const onResize = () => setBoard(boardSize())
    window.addEventListener('resize', onResize)
    // Entering and leaving full screen resizes the window, but some browsers
    // report the new size only after the change event; measure on both.
    document.addEventListener('fullscreenchange', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      document.removeEventListener('fullscreenchange', onResize)
    }
  }, [])
  return (
    <div className="fixed inset-0 overflow-hidden bg-paper">
      <div
        className="absolute left-0 top-0 origin-top-left"
        style={{ width: board.width, height: board.height, transform: `scale(${board.scale})` }}
      >
        {children}
      </div>
      <FullscreenControl />
    </div>
  )
}

// ---------------------------------------------------------------------------
// Full screen
//
// A browser lets a page go full screen only from a click or key press inside
// that page, so "Open projector" cannot open it full screen. It is manual: the
// button in the corner whenever the board is not full screen, or F.
// ---------------------------------------------------------------------------

type FullscreenDocument = Document & { webkitFullscreenElement?: Element | null }
type FullscreenElement = HTMLElement & { webkitRequestFullscreen?: () => void }

function isFullscreen(): boolean {
  const doc = document as FullscreenDocument
  return Boolean(doc.fullscreenElement ?? doc.webkitFullscreenElement)
}

function enterFullscreen() {
  if (isFullscreen()) return
  const root = document.documentElement as FullscreenElement
  if (root.requestFullscreen) void root.requestFullscreen().catch(() => undefined)
  else root.webkitRequestFullscreen?.()
}

function exitFullscreen() {
  if (isFullscreen()) void document.exitFullscreen?.().catch(() => undefined)
}

function FullscreenControl() {
  const [on, setOn] = useState(isFullscreen)
  // The button sits over the board's corner, so it shows only while someone
  // is using the mouse (and for a moment after the board opens), then fades.
  const [awake, setAwake] = useState(true)

  useEffect(() => {
    let timer = window.setTimeout(() => setAwake(false), 4000)
    const wake = () => {
      setAwake(true)
      window.clearTimeout(timer)
      timer = window.setTimeout(() => setAwake(false), 3000)
    }
    window.addEventListener('pointermove', wake)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('pointermove', wake)
    }
  }, [])

  useEffect(() => {
    const sync = () => setOn(isFullscreen())
    document.addEventListener('fullscreenchange', sync)
    document.addEventListener('webkitfullscreenchange', sync)

    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'f' && event.key !== 'F') return
      if (event.metaKey || event.ctrlKey || event.altKey) return
      if (isFullscreen()) exitFullscreen()
      else enterFullscreen()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('fullscreenchange', sync)
      document.removeEventListener('webkitfullscreenchange', sync)
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  if (on) return null
  return (
    <button
      type="button"
      onClick={enterFullscreen}
      className={cx(
        'fixed bottom-6 right-6 z-50 flex h-12 items-center gap-3 bg-ink px-5 text-[14px] font-bold uppercase tracking-[0.14em] text-paper transition-opacity duration-300 hover:bg-shape-blue focus-visible:opacity-100',
        awake ? 'opacity-100' : 'pointer-events-none opacity-0',
      )}
    >
      <Icon name="expand" className="text-[18px]" />
      Full screen
      <span className="border-l border-paper/40 pl-3 text-paper/70">F</span>
    </button>
  )
}

function Stage({ children }: { children: React.ReactNode }) {
  return (
    <BoardCanvas>
      <div className="projector relative flex h-full w-full flex-col overflow-hidden bg-paper px-[4.5rem] py-12 text-ink">
        <div className="relative flex min-h-0 flex-1 flex-col">{children}</div>
      </div>
    </BoardCanvas>
  )
}

/**
 * A question set as large as its class says, then stepped down until it fits
 * the height it has been given, never below floorPx. Centred in that height;
 * if even the floor does not fit, it starts at the top and the overflow is cut
 * at the bottom, so it can never paint over the header above it.
 */
function FittedQuestion({
  minHeightClassName = 'min-h-0',
  ...props
}: {
  textMd: string
  className: string
  floorPx: number
  /** A height the question keeps even when something below wants its room. */
  minHeightClassName?: string
}) {
  return <FittedText {...props} boxClassName={cx(minHeightClassName, 'flex-1')} centred />
}

/**
 * Markdown and maths, stepped down from its class's size until it fits its
 * box, never below floorPx. The box is the question's remaining height, or a
 * capped band (the explanation) — whichever the caller's classes make it.
 */
function FittedText({
  textMd,
  className,
  floorPx,
  boxClassName,
  centred = false,
}: {
  textMd: string
  className: string
  floorPx: number
  boxClassName: string
  centred?: boolean
}) {
  const box = useRef<HTMLDivElement | null>(null)
  const text = useRef<HTMLDivElement | null>(null)

  useLayoutEffect(() => {
    const fitNow = () => {
      const outer = box.current
      const inner = text.current
      if (!outer || !inner) return
      inner.style.fontSize = ''
      const base = parseFloat(getComputedStyle(inner).fontSize)
      let size = base
      while (inner.offsetHeight > outer.clientHeight && size > floorPx) {
        size = Math.max(floorPx, size * 0.92)
        inner.style.fontSize = `${size}px`
      }
      // Still too long at the floor: it is cut at the bottom, and the last line
      // fades so the cut reads as "continues", not as the end of the text.
      const cut = inner.offsetHeight > outer.clientHeight + 1
      outer.style.maskImage = cut ? 'linear-gradient(to bottom, black 70%, transparent)' : ''
    }
    fitNow()
    // KaTeX and Jost change the measure when they finish loading.
    void document.fonts?.ready.then(fitNow)
  }, [textMd, className, floorPx])

  return (
    <div
      ref={box}
      data-fitted-question={centred ? '' : undefined}
      className={cx('flex flex-col overflow-hidden', centred && 'justify-center', boxClassName)}
      // "safe" keeps a question taller than its box from centring up past the
      // top; a browser without it centres, and overflow-hidden still clips.
      style={centred ? { justifyContent: 'safe center' } : undefined}
    >
      <div ref={text} className={className}>
        <MarkdownMath source={textMd} block />
      </div>
    </div>
  )
}

function Centred({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-1 flex-col items-center justify-center text-center">{children}</div>
}

/** Waiting, in the world's grammar: the three shapes filling in turn. */
function Waiting({ label = 'Loading' }: { label?: string }) {
  return (
    <span role="status" className="flex flex-col items-center gap-8">
      <span aria-hidden="true" className="flex items-end gap-5">
        <span className="h-14 w-14 rounded-full border-[6px] border-shape-red animate-[shape-fill-red_1.2s_ease-out_infinite]" />
        <span className="h-14 w-14 border-[6px] border-shape-blue animate-[shape-fill-blue_1.2s_ease-out_infinite]" />
        <svg viewBox="0 0 20 20" className="h-14 w-14 animate-[shape-fill-yellow-svg_1.2s_ease-out_infinite]"><path d="M10 1.5L18.5 18.5H1.5z" fill="currentColor" stroke="#f2b91d" strokeWidth={2} /></svg>
      </span>
      <span className="text-[2.5rem] font-bold uppercase tracking-[0.16em] text-ink-muted">{label}</span>
    </span>
  )
}

/**
 * The board's top row: the question number shouted with its row of squares,
 * which quiz and section underneath, and — while a question is open — the clock
 * disc. A heavy black bar closes it off.
 *
 * `hero` is the open question, where the number and the clock are the two
 * things the room reads; the stats screen uses the compact row so the answers
 * get the height.
 */
function BoardHeader({
  session,
  total,
  clock,
  hero = false,
}: {
  session: LiveSession
  total: number
  clock: React.ReactNode
  hero?: boolean
}) {
  const index = session.currentIndex
  return (
    <div className="mb-10 shrink-0">
      <div className={cx('flex items-start justify-between gap-12', hero ? 'h-[20rem]' : 'h-[13.5rem]')}>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-10">
            {index !== null && (
              <span className={cx('display', hero ? 'text-[11.25rem]' : 'text-[9rem]')}>
                <span className="sr-only">Question </span>Q{index + 1}
                <span className="sr-only"> of {total}</span>
              </span>
            )}
            <Stops total={total} current={index} size="lg" />
          </div>
          <p className="mt-5 truncate text-[1.5rem] font-bold uppercase tracking-[0.16em]">
            {session.quizTitle} · {session.sectionName}
          </p>
        </div>
        {/* The clock's slot is kept whenever the row is hero-sized, so nothing
            on the top row moves while a question is open. */}
        <div className={cx('flex shrink-0 justify-end', hero ? 'w-[19.5rem]' : 'w-0')}>{clock}</div>
      </div>
      <span aria-hidden="true" className="block h-2.5 bg-ink" />
    </div>
  )
}

/** How many of the room have answered, as a count and a filling bar. */
function AnsweredMeter({ answered, of }: { answered: number; of: number }) {
  const fraction = of > 0 ? Math.min(1, answered / of) : 0
  return (
    <div className="flex items-center gap-8">
      <span className="flex shrink-0 items-baseline gap-5">
        <Roll value={String(answered)} className="led text-[4.5rem] text-shape-blue" />
        <span className="text-[1.5rem] font-bold uppercase tracking-[0.16em]">of {of} answered</span>
      </span>
      <span className="h-5 flex-1 bg-surface-raised" aria-hidden="true">
        <span
          className="block h-full bg-shape-blue transition-[width] duration-500 ease-out"
          style={{ width: `${fraction * 100}%` }}
        />
      </span>
    </div>
  )
}

/**
 * The top three on a pedestal, the remainder as rows beside it.
 *
 * The split is core/podium.ts, because the tie cases are what make it more than
 * a slice: two students on equal points are both rank 1 and nobody is rank 2, so
 * a podium built from the first three rows would hand out a second place nobody
 * earned.
 */
function Podium({ rows }: { rows: LeaderboardRow[] }) {
  const { steps, rest, crowded } = splitPodium(rows)

  // Too many tied inside the top three for three steps to hold legibly — early
  // in a quiz a whole cohort can share rank 1. A list is the better answer.
  if (crowded || steps.length === 0) return <LeaderRows rows={rows} from={1} />

  return (
    <div className="flex min-h-0 flex-1 items-end gap-16">
      {/* Fixed-width steps on a base rule exactly as wide as they are, so a
          board with one or two finishers still reads as steps rather than a
          banner across the screen. */}
      <div className="flex min-w-0 flex-1 justify-center">
        <div className="flex items-end gap-6 border-b-[10px] border-ink">
          {podiumDisplayOrder(steps).map((step) => (
            <div key={step.rank} className="flex w-[22rem] min-w-0 flex-col items-center">
              {/* Names above the block, so the tallest step does not push its
                  own label off the board. They wrap rather than truncate: a long
                  full name loses the surname to an ellipsis, the exact ambiguity
                  full names were adopted to remove. break-words only triggers
                  when a single word genuinely cannot fit. */}
              <div className="mb-5 w-full text-center">
                {step.entries.map((entry) => (
                  <p key={entry.displayName} className="break-words text-[2.25rem] font-bold leading-tight">
                    {entry.displayName}
                  </p>
                ))}
                <p className="mt-2 text-[1.5rem] font-bold uppercase tracking-[0.16em]">
                  {step.entries[0]!.correctCount}/{step.entries[0]!.deliveredCount}
                </p>
              </div>
              <Pedestal
                rank={step.rank}
                height={`${podiumHeight(step.rank) * 26}rem`}
                numeralClassName="pt-6 text-[7rem] leading-none"
              />
            </div>
          ))}
        </div>
      </div>

      {rest.length > 0 && <LeaderRows rows={rest} from={4} className="w-[24rem] shrink-0 self-center" />}
    </div>
  )
}

function LeaderRows({
  rows,
  className = '',
}: {
  // Narrower than LeaderboardRow on purpose: a row needs a rank, a name and a
  // score, and nothing here should be able to print the points.
  rows: PodiumEntry[]
  /** Kept for readability at the call sites; the rank comes from the row. */
  from: number
  className?: string
}) {
  return (
    <ol className={cx('border-b-2 border-ink', className)}>
      {rows.map((row, i) => (
        <li
          key={`${row.rank}-${row.displayName}-${i}`}
          className="flex items-baseline gap-6 border-t-2 border-ink py-3 text-[1.75rem]"
        >
          <span className="led w-14 shrink-0">{row.rank}</span>
          <span className="min-w-0 flex-1 truncate font-medium">{row.displayName}</span>
          {/* Must match the phones in the room. Showing points here and
              fractions there would have the class comparing two different
              numbers for the same board. */}
          <span className="shrink-0 font-black">
            {row.correctCount}/{row.deliveredCount}
          </span>
        </li>
      ))}
    </ol>
  )
}

function Footer({ children }: { children: React.ReactNode }) {
  return <div className="mt-auto shrink-0 pt-10">{children}</div>
}

/**
 * The question owns the board, so its size is set by its length: a short
 * question is set monumental, a long one steps down until it fits — never
 * below §13's 44px floor.
 */
function questionSize(textMd: string): string {
  // A display equation sets on its own lines at a larger optical size, so it
  // costs the height of a much longer sentence: count it as one.
  const displayMath = (textMd.match(/\$\$/g) ?? []).length / 2
  const n = textMd.length + displayMath * 140
  if (n <= 90) return 'text-[6.5rem] leading-[1.05]'
  if (n <= 170) return 'text-[5.25rem] leading-[1.08]'
  if (n <= 300) return 'text-[4.25rem] leading-[1.1]'
  return 'text-[3.25rem] leading-[1.15]'
}
