/**
 * Quizzes and their per-section sessions.
 *
 * §16 schedules this for Phase 2; the minimum lands now because Phase 1's exit
 * criterion needs a join code for a student to be admitted against. The live
 * control panel, the scheduling-window warning and the projector stay in Phase 2.
 *
 * The quiz is the graded unit and one session delivers it per section (§1), so
 * this screen is organised by quiz with sessions nested inside — never a flat
 * list of sessions, which is the shape that makes cross-section standings look
 * incoherent.
 */

import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { listSections } from '@data/courses.ts'
import { listPublishedVersions } from '@data/banks.ts'
import {
  createQuiz,
  createSession,
  listManualPicks,
  listPoolQuestions,
  listQuizzes,
  preflight,
  redrawSession,
  setCountsTowardStandings,
  setManualPicks,
  updateQuizSettings,
  DEFAULT_FOCUS_RULES,
  FOCUS_AWAY_LIMIT_SECONDS,
  FOCUS_MAX_LEAVES,
  type FocusRules,
  type Quiz,
} from '@data/quizzes.ts'
import { sectionsBeforeReuse } from '@core/questionDraw.ts'
import { estimateQuizDuration, formatDuration, paperDuration } from '@core/quizDuration.ts'
import { MarkdownMath } from '../../components/MarkdownMath.tsx'
import { useToast } from '../../components/Toast.tsx'
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Notice,
  Select,
  Textarea,
} from '../../components/primitives.tsx'
import { LoadingScreen } from '../../auth/AuthProvider.tsx'
import { DeleteWithImpact } from '../../components/DeleteWithImpact.tsx'
import { Icon, Lamp } from '../../components/board.tsx'
import { describeError } from '../../errors.ts'

export function QuizzesPanel({
  courseId,
  canManage,
  canRun,
  canDelete = false,
}: {
  courseId: string
  canManage: boolean
  canRun: boolean
  canDelete?: boolean
}) {
  const queryClient = useQueryClient()
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)
  const [openError, setOpenError] = useState<string | null>(null)

  const quizzes = useQuery({ queryKey: ['quizzes', courseId], queryFn: () => listQuizzes(courseId) })
  const sections = useQuery({ queryKey: ['sections', courseId], queryFn: () => listSections(courseId) })
  const versions = useQuery({
    queryKey: ['published-versions', courseId],
    queryFn: () => listPublishedVersions(courseId),
  })

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['quizzes', courseId] })
    // Preflight is keyed ['preflight', quizId, sectionId], and opening a section
    // changes the answer for that section on EVERY OTHER quiz — a section may
    // only be live in one place at a time. Invalidating just this quiz left the
    // other quizzes' buttons enabled until something else made them refetch,
    // which read as "it is not detected as live until you visit the lobby".
    void queryClient.invalidateQueries({ queryKey: ['preflight'] })
  }

  const toggleCounts = useMutation({
    mutationFn: (input: { quizId: string; counts: boolean }) =>
      setCountsTowardStandings(input.quizId, input.counts),
    onSuccess: () => void invalidate(),
  })

  const openSession = useMutation({
    mutationFn: (input: { quizId: string; sectionId: string }) => createSession(input),
    onSuccess: () => void invalidate(),
    // Previously absent, which made a failed open completely silent: the button
    // returned to normal, no session appeared, and the panel looked stale rather
    // than the call looking failed. That is how a 401 from an expired token read
    // as "the panel does not refresh".
    onError: (e: unknown) => setOpenError(describeError(e)),
  })

  if (quizzes.isLoading || sections.isLoading || versions.isLoading) return <LoadingScreen />

  const sectionList = sections.data ?? []
  const versionList = versions.data ?? []

  return (
    <div className="space-y-4">
      <Card
        title="Quizzes"
        description="A quiz binds one published bank version as its pool. Each section is dealt its own questions from that pool, avoiding what the other sections were given."
        actions={
          canManage && !creating ? (
            <Button
              size="sm"
              variant="primary"
              disabled={versionList.length === 0 || sectionList.length === 0}
              onClick={() => setCreating(true)}
            >
              New quiz
            </Button>
          ) : null
        }
      >
        {versionList.length === 0 && (
          <div className="px-5 py-4">
            <Notice tone="warn" title="No published bank versions yet">
              A quiz has to bind a published version. Author a bank, then publish it.
            </Notice>
          </div>
        )}

        {openError && (
          <div className="px-5 pt-4">
            <Notice tone="bad" title="Could not open that section">
              {openError}
            </Notice>
          </div>
        )}

        {(quizzes.data ?? []).length === 0 ? (
          <EmptyState title="No quizzes yet">
            Each quiz is one graded unit. Every student has exactly one slot per quiz, filled by their
            own section's delivery.
          </EmptyState>
        ) : (
          // One heavy-ruled row per quiz, fixed columns, so four quizzes across
          // three sections can be read down a column ("which sections have sat
          // Quiz 3?") rather than block by block.
          <div>
            <div className="hidden grid-cols-[minmax(0,1.2fr),minmax(0,1.5fr),9.5rem,9rem] gap-6 px-5 py-2.5 lg:grid">
              <span className="board-label">Quiz</span>
              <span className="board-label">Sections</span>
              <span className="board-label">Standings</span>
              <span className="board-label sr-only">Actions</span>
            </div>
            <ul>
            {(quizzes.data ?? []).map((quiz) => {
              const missing = sectionList.filter(
                (s) => !quiz.sessions.some((session) => session.sectionId === s.id),
              )

              return (
                <li key={quiz.id} className="border-t-[3px] border-ink px-5 py-5">
                  <div className="grid gap-x-6 gap-y-4 lg:grid-cols-[minmax(0,1.2fr),minmax(0,1.5fr),9.5rem,9rem]">
                    <div className="min-w-0">
                      <h3 className="text-[22px] font-bold leading-tight">{quiz.title}</h3>
                      <p className="mt-1.5 text-[14px] text-ink-muted">
                        {quiz.scheduledFor
                          ? new Date(quiz.scheduledFor).toLocaleString()
                          : 'Not scheduled'}
                      </p>
                      {/* What each section actually sits, and out of what. The
                          ratio is the useful part: it is what decides how much a
                          leaked paper is worth in the next room. */}
                      <p className="mt-0.5 text-[13px] text-ink-muted">
                        {quiz.questionCount} of {quiz.poolSize} in the pool
                        {durationLabel(quiz, quiz.questionCount, quiz.transitionMs)}
                        {' · '}
                        {quiz.transitionMs === 0 ? 'no gap' : `${quiz.transitionMs / 1000}s between`}
                      </p>
                      <p className="mt-0.5 text-[13px] text-ink-muted">{focusSummary(quiz.focus)}</p>
                    </div>

                    {/* One line per section: name, code, state. The sections
                        still to open sit in the same column, so a gap in the
                        board is visible as a gap. */}
                    <ul className="section-rows min-w-0 space-y-1.5">
                      {quiz.sessions.map((session) => {
                        const finished = session.state === 'ENDED' || session.state === 'ABANDONED'
                        return (
                          <li key={session.id}>
                            <Link
                              to={`/admin/sessions/${session.id}`}
                              className={[
                                // A section that is running is a solid red bar; one
                                // that has finished is a hairline outline. The columns
                                // are in .section-row.
                                'section-row min-h-[40px] px-3 py-1.5 transition-colors duration-150',
                                finished
                                  ? 'border-2 border-line hover:border-ink'
                                  : 'bg-accent text-paper hover:bg-accent-hover',
                              ].join(' ')}
                            >
                              <span className="min-w-0">
                                <span className="block truncate text-[15px] font-bold">
                                  {session.sectionName}
                                </span>
                                {/* The paper's running time, under the name, so it is
                                    plain the sections were dealt papers of about one
                                    length. */}
                                {session.questionTimesMs.length > 0 && (
                                  <span className="tabular block text-[12px] font-medium opacity-80">
                                    {formatDuration(paperDuration(session.questionTimesMs, quiz.transitionMs))}
                                  </span>
                                )}
                              </span>
                              <code className="led font-sans text-[18px] tracking-[0.08em]">
                                {session.joinCode}
                              </code>
                              <span
                                className={[
                                  'section-row-state flex items-center gap-1.5 whitespace-nowrap text-[12px] font-bold uppercase tracking-[0.14em]',
                                  finished ? 'text-ink-muted' : 'text-paper',
                                ].join(' ')}
                              >
                                <Lamp on={!finished} onColour={!finished} />
                                {boardStateLabel(session.state)}
                              </span>
                            </Link>
                          </li>
                        )
                      })}

                      {canRun &&
                        missing.map((section) => (
                          <li key={section.id}>
                            <OpenSessionButton
                              quizId={quiz.id}
                              section={section}
                              liveElsewhere={liveElsewhere(quizzes.data ?? [], quiz.id, section.id)}
                              busy={
                                openSession.isPending &&
                                openSession.variables?.sectionId === section.id
                              }
                              onOpen={() =>
                                openSession.mutate({ quizId: quiz.id, sectionId: section.id })
                              }
                            />
                          </li>
                        ))}
                    </ul>

                    <div className="space-y-2">
                      <div className="flex flex-wrap gap-1.5">
                        <Badge tone={quiz.state === 'complete' ? 'good' : 'neutral'}>
                          {quiz.state.replace('_', ' ')}
                        </Badge>
                        {!quiz.countsTowardStandings && <Badge tone="warn">Excluded</Badge>}
                      </div>
                      {canManage && (
                        <label
                          className="flex items-center gap-2 text-[14px] text-ink-muted"
                          // All sections at once, deliberately: excluding one
                          // section's delivery would corrupt the comparison.
                          title="Applies to every section at once — excluding one delivery would corrupt the comparison."
                        >
                          <input
                            type="checkbox"
                            checked={quiz.countsTowardStandings}
                            onChange={(e) =>
                              toggleCounts.mutate({ quizId: quiz.id, counts: e.target.checked })
                            }
                            className="h-4 w-4 shrink-0"
                          />
                          Counts toward standings
                        </label>
                      )}
                    </div>

                    <div className="flex flex-wrap items-start gap-x-4 gap-y-2 lg:flex-col lg:items-end">
                      <Link
                        to={`/admin/quizzes/${quiz.id}/analytics`}
                        className="text-[12px] font-bold uppercase tracking-[0.16em] text-ink underline-offset-4 hover:underline"
                      >
                        Comparison
                      </Link>
                      {(canManage || canDelete) && (
                        <button
                          type="button"
                          onClick={() => setEditing(editing === quiz.id ? null : quiz.id)}
                          aria-expanded={editing === quiz.id}
                          className="text-[12px] font-bold uppercase tracking-[0.16em] text-ink underline-offset-4 hover:underline"
                        >
                          {editing === quiz.id ? 'Close settings' : 'Settings'}
                        </button>
                      )}
                    </div>
                  </div>

                  {editing === quiz.id && (
                    <div className="mt-4">
                      {canManage && (
                        <QuizSettings
                          quiz={quiz}
                          sections={sectionList}
                          onClose={() => setEditing(null)}
                          onSaved={invalidate}
                        />
                      )}
                      {/* Deleting lives behind Settings rather than in the row:
                          it is the one action on this board that cannot be
                          taken back casually, and a row is where hands go to
                          open a section during class. */}
                      {canDelete && (
                        <div className="mt-4 flex flex-wrap items-center gap-3 border-t-[3px] border-ink pt-4">
                          <DeleteWithImpact
                            target="quiz"
                            id={quiz.id}
                            label={quiz.title}
                            onDone={() => void invalidate()}
                          />
                          <span className="text-[13px] text-ink-muted">
                            Removes the quiz and every section's session of it.
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </li>
              )
            })}
            </ul>
          </div>
        )}
      </Card>

      {Boolean(openSession.error) && <Notice tone="bad">{describeError(openSession.error)}</Notice>}

      {creating && (
        <CreateQuizForm
          courseId={courseId}
          versions={versionList}
          onClose={() => setCreating(false)}
          onDone={() => {
            setCreating(false)
            void invalidate()
          }}
        />
      )}
    </div>
  )
}

/**
 * Pre-flight runs before the session is created rather than after it fails:
 * §9.3 wants an empty roster, an empty bank, or another live session for that
 * section caught at the point of decision.
 */
/**
 * Where else this section is currently live.
 *
 * A section may only be live in one place at a time, so a section already
 * running another quiz cannot be opened here. The panel already holds every
 * quiz and its sessions, so this needs no extra query — and knowing WHICH quiz
 * turns a refusal into somewhere to go.
 */
function liveElsewhere(
  quizzes: readonly Quiz[],
  exceptQuizId: string,
  sectionId: string,
): { quizTitle: string; sessionId: string } | null {
  for (const quiz of quizzes) {
    if (quiz.id === exceptQuizId) continue
    const session = quiz.sessions.find(
      (s) => s.sectionId === sectionId && s.state !== 'ENDED' && s.state !== 'ABANDONED',
    )
    if (session) return { quizTitle: quiz.title, sessionId: session.id }
  }
  return null
}

function OpenSessionButton({
  quizId,
  section,
  liveElsewhere: live,
  busy,
  onOpen,
}: {
  quizId: string
  section: { id: string; name: string }
  liveElsewhere: { quizTitle: string; sessionId: string } | null
  busy: boolean
  onOpen: () => void
}) {
  const toast = useToast()
  const check = useQuery({
    queryKey: ['preflight', quizId, section.id],
    queryFn: () => preflight(quizId, section.id),
  })

  const problems = check.data?.problems ?? []
  const blocked = problems.length > 0

  // Blocked: a compact chip carrying only the section name, with the reason in a
  // toast on click.
  //
  // It was a full-width link to the other quiz's session. Two problems: it took
  // as much room as an open button while saying less that mattered, and jumping
  // the instructor into a DIFFERENT quiz on a click they made in this one is
  // disorienting — they were trying to open a section, not go somewhere.
  if (blocked) {
    const reason = problems.includes('ERR_SECTION_ALREADY_LIVE') && live
      ? {
          title: `${section.name} is live on ${live.quizTitle}`,
          detail:
            'A section can only run one quiz at a time. End or delete that session before opening this one.',
        }
      : {
          title: `${section.name} cannot be opened`,
          detail: explainPreflight(problems[0]!),
        }

    return (
      <button
        type="button"
        onClick={() => toast.show({ ...reason, tone: 'warn' })}
        className="flex min-h-[40px] w-full items-center justify-between gap-3 bg-warn-fill px-3 py-1.5 text-left text-ink transition-colors duration-150 hover:bg-warn-wash"
        title={reason.title}
      >
        <span className="truncate text-[15px] font-bold">{section.name}</span>
        <span className="flex items-center gap-1.5 text-[12px] font-bold uppercase tracking-[0.14em]">
          <Icon name="info" />
          Unavailable
        </span>
      </button>
    )
  }

  // An unopened section is a row waiting on the board: dashed, so it reads as
  // an empty slot rather than one more thing that already happened.
  return (
    <Button
      size="sm"
      busy={busy}
      disabled={check.isLoading}
      onClick={onOpen}
      className="h-10 w-full justify-between border-2 border-dashed normal-case tracking-normal hover:bg-surface-raised hover:text-ink"
    >
      <span className="text-[15px] font-medium">{section.name}</span>
      <span className="flex items-center gap-1.5 text-action">
        <Icon name="plus" />
        <span className="text-[12px] font-bold uppercase tracking-[0.14em]">Open</span>
      </span>
    </Button>
  )
}

/**
 * The state as this board shows it. Shorter than the state's own name, so the
 * longest label ("leaderboard") fits the fixed column that keeps every row's
 * join code aligned; "transition countdown" in full would run over the code.
 */
function boardStateLabel(state: string): string {
  switch (state) {
    case 'QUESTION_ACTIVE':
      return 'question'
    case 'SHOWING_STATS':
      return 'stats'
    case 'TRANSITION_COUNTDOWN':
      return 'countdown'
    default:
      return state.replace(/_/g, ' ').toLowerCase()
  }
}

function explainPreflight(code: string): string {
  switch (code) {
    case 'ERR_EMPTY_ROSTER':
      return 'no students in this section'
    case 'ERR_EMPTY_BANK':
      return 'the bound version has no questions'
    case 'ERR_SECTION_ALREADY_LIVE':
      return 'this section already has a live session'
    case 'ERR_FORBIDDEN':
      return 'needs the run_sessions capability'
    default:
      return 'it is not ready to open yet'
  }
}

/**
 * Delivery settings for one quiz, and the hand-picked questions per section.
 *
 * Editable until a section STARTS. Changing the question count re-deals every
 * section that has not started yet — their papers were drawn under the old
 * count, and leaving them would put sections on different numbers of questions,
 * which is what keeps marks on one scale (§6.3).
 */
function QuizSettings({
  quiz,
  sections,
  onClose,
  onSaved,
}: {
  quiz: Quiz
  sections: Array<{ id: string; name: string }>
  onClose: () => void
  onSaved: () => void
}) {
  const [questionCount, setQuestionCount] = useState(String(quiz.questionCount))
  const [transitionS, setTransitionS] = useState(String(quiz.transitionMs / 1000))
  const [focus, setFocus] = useState(() => focusDraftOf(quiz.focus, quiz.studentNote))
  const [error, setError] = useState<string | null>(null)
  const [pickingFor, setPickingFor] = useState<string | null>(null)

  const picks = useQuery({
    queryKey: ['manual-picks', quiz.id],
    queryFn: () => listManualPicks(quiz.id),
  })

  const save = useMutation({
    mutationFn: async () => {
      const rules = focusRulesOf(focus)
      const { staleSessionIds } = await updateQuizSettings({
        quizId: quiz.id,
        questionCount: Number(questionCount),
        transitionMs: Number(transitionS) * 1000,
        ...(rules ? { focus: rules } : {}),
        studentNote: focus.note,
      })
      // Papers drawn under the old settings. Redealt one at a time; each is a
      // session that has delivered nothing, so nothing is lost.
      for (const sessionId of staleSessionIds) await redrawSession(sessionId)
    },
    onSuccess: () => {
      setError(null)
      onSaved()
      onClose()
    },
    onError: (e: unknown) => setError(describeError(e)),
  })

  if (quiz.settingsLocked) {
    return (
      <Notice tone="neutral" title="Settings are locked" className="mt-3">
        <p>
          A section has already started this quiz, so its questions and timing are fixed. Changing
          them now would mark sections on different papers.
        </p>
        <Button size="sm" variant="ghost" className="mt-2" onClick={onClose}>
          Close
        </Button>
      </Notice>
    )
  }

  const fresh = sectionsBeforeReuse(quiz.poolSize, Number(questionCount) || 1)

  return (
    <div className="mt-3 border border-line bg-surface-sunken p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Questions per section" hint={`Pool has ${quiz.poolSize}`}>
          <Input
            type="number"
            min={1}
            max={quiz.poolSize}
            value={questionCount}
            onChange={(e) => setQuestionCount(e.target.value)}
          />
        </Field>
        <Field label="Between questions (s)">
          <Input
            type="number"
            min={0}
            max={60}
            value={transitionS}
            onChange={(e) => setTransitionS(e.target.value)}
          />
        </Field>
      </div>

      {/* Time is the question's own now, set in the bank; the quiz only says
          how many and how far apart, so its length follows from the draw. */}
      <p className="mt-2 text-xs text-ink-muted">
        Each question keeps the time set for it in the bank, and each section is dealt questions
        of about the same total time: a section's quiz runs
        {durationLabel(quiz, Number(questionCount) || 0, (Number(transitionS) || 0) * 1000, true)}.
      </p>

      {/* The number that decides how much a leaked paper is worth next door. */}
      <p className="mt-2 text-xs text-ink-faint">
        {fresh >= sections.length
          ? `Every section gets a completely different paper (${quiz.poolSize} ÷ ${questionCount || 1} = ${fresh} sections before anything repeats).`
          : `${fresh} section${fresh === 1 ? ' gets' : 's get'} a wholly fresh paper; after that questions start to repeat. Add ${Math.max(0, sections.length * (Number(questionCount) || 1) - quiz.poolSize)} more to the pool for no overlap at all.`}
      </p>

      <FocusFields value={focus} onChange={setFocus} />

      <div className="mt-4 border-t border-line pt-3">
        <p className="board-label">
          Questions per section
        </p>
        <p className="mt-1 text-xs text-ink-muted">
          Drawn automatically unless you pick them. A section you pick for is left alone by the
          draw, and the other sections avoid your picks.
        </p>
        <ul className="mt-2 space-y-1.5">
          {sections.map((section) => {
            const chosen = picks.data?.get(section.id) ?? []
            return (
              <li key={section.id} className="flex items-center justify-between gap-3 text-sm">
                <span>{section.name}</span>
                <span className="flex items-center gap-2">
                  <span className="text-xs text-ink-faint">
                    {chosen.length > 0 ? `${chosen.length} chosen by hand` : 'drawn automatically'}
                  </span>
                  <Button size="sm" variant="ghost" onClick={() => setPickingFor(section.id)}>
                    {chosen.length > 0 ? 'Change' : 'Pick'}
                  </Button>
                </span>
              </li>
            )
          })}
        </ul>
      </div>

      {pickingFor !== null && (
        <ManualPicker
          quiz={quiz}
          sectionId={pickingFor}
          sectionName={sections.find((s) => s.id === pickingFor)?.name ?? ''}
          initial={picks.data?.get(pickingFor) ?? []}
          onClose={() => setPickingFor(null)}
          onSaved={() => {
            void picks.refetch()
            setPickingFor(null)
          }}
        />
      )}

      {error && (
        <Notice tone="bad" className="mt-3">
          {error}
        </Notice>
      )}

      <div className="mt-4 flex gap-2">
        <Button
          variant="primary"
          busy={save.isPending}
          disabled={focusRulesOf(focus) === null}
          onClick={() => save.mutate()}
        >
          Save settings
        </Button>
        <Button variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </div>
  )
}

/**
 * Choosing a section's questions by hand.
 *
 * Exactly the quiz's question count, so every section still sits the same
 * number. Clearing the selection returns the section to the draw.
 */
function ManualPicker({
  quiz,
  sectionId,
  sectionName,
  initial,
  onClose,
  onSaved,
}: {
  quiz: Quiz
  sectionId: string
  sectionName: string
  initial: readonly string[]
  onClose: () => void
  onSaved: () => void
}) {
  const [selected, setSelected] = useState<string[]>([...initial])
  const [error, setError] = useState<string | null>(null)

  const pool = useQuery({
    queryKey: ['pool', quiz.bankVersionId],
    queryFn: () => listPoolQuestions(quiz.bankVersionId),
  })

  const save = useMutation({
    mutationFn: () => setManualPicks({ quizId: quiz.id, sectionId, questionIds: selected }),
    onSuccess: onSaved,
    onError: (e: unknown) => setError(describeError(e)),
  })

  const toggle = (id: string) =>
    setSelected((current) =>
      current.includes(id) ? current.filter((x) => x !== id) : [...current, id],
    )

  const exact = selected.length === quiz.questionCount

  return (
    <div className="mt-3 border-t-[6px] border-ink bg-surface-raised p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h4 className="text-[15px] font-bold uppercase tracking-[0.06em]">{sectionName}</h4>
        <span className={`text-xs font-bold ${exact ? 'text-good' : 'text-ink-muted'}`}>
          {selected.length} of {quiz.questionCount} chosen
        </span>
      </div>

      {pool.isLoading ? (
        <p className="mt-3 text-sm text-ink-muted">Loading the pool…</p>
      ) : (
        <ul className="mt-3 max-h-72 space-y-1 overflow-y-auto">
          {(pool.data ?? []).map((question) => {
            const isOn = selected.includes(question.id)
            return (
              <li key={question.id}>
                <button
                  type="button"
                  onClick={() => toggle(question.id)}
                  className={[
                    'flex w-full items-start gap-2.5 border-2 px-3 py-2 text-left text-sm transition-colors duration-150',
                    isOn ? 'border-action bg-action-wash' : 'border-line bg-paper hover:border-ink',
                  ].join(' ')}
                >
                  <span
                    className={[
                      'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center border-2 text-[12px]',
                      isOn ? 'border-action bg-action text-paper' : 'border-ink',
                    ].join(' ')}
                  >
                    {isOn && <Icon name="check" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <MarkdownMath source={question.textMd} />
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}

      {error && (
        <Notice tone="bad" className="mt-3">
          {error}
        </Notice>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button
          variant="primary"
          size="sm"
          busy={save.isPending}
          disabled={!exact}
          onClick={() => save.mutate()}
        >
          Use these {quiz.questionCount}
        </Button>
        {initial.length > 0 && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setSelected([])
              save.mutate()
            }}
          >
            Back to the draw
          </Button>
        )}
        <Button size="sm" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      </div>
      {!exact && (
        <p className="mt-2 text-xs text-ink-faint">
          Pick exactly {quiz.questionCount} — every section sits the same number, which is what
          keeps their marks comparable.
        </p>
      )}
    </div>
  )
}

function CreateQuizForm({
  courseId,
  versions,
  onClose,
  onDone,
}: {
  courseId: string
  versions: Array<{ id: string; label: string; questionCount: number }>
  onClose: () => void
  onDone: () => void
}) {
  const [title, setTitle] = useState('')
  const [bankVersionId, setBankVersionId] = useState(versions[0]?.id ?? '')
  const [scheduledFor, setScheduledFor] = useState('')
  const [questionCount, setQuestionCount] = useState('')
  const [transitionS, setTransitionS] = useState('5')
  const [focus, setFocus] = useState(() => focusDraftOf(DEFAULT_FOCUS_RULES, null))

  const poolSize = versions.find((v) => v.id === bankVersionId)?.questionCount ?? 0
  // Default to the whole pool, so leaving the field alone delivers everything
  // rather than silently drawing some arbitrary subset.
  const count = questionCount === '' ? poolSize : Number(questionCount)

  const create = useMutation({
    mutationFn: () =>
      createQuiz({
        courseId,
        title: title.trim(),
        bankVersionId,
        scheduledFor: scheduledFor ? new Date(scheduledFor).toISOString() : null,
        questionCount: count,
        transitionMs: Number(transitionS) * 1000,
        focus: focusRulesOf(focus) ?? DEFAULT_FOCUS_RULES,
        studentNote: focus.note,
      }),
    onSuccess: onDone,
  })

  return (
    <Card
      title="New quiz"
      actions={
        <Button size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="space-y-4 p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Title">
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Quiz 3"
              autoFocus
            />
          </Field>
          <Field label="Scheduled for (optional)">
            <Input
              type="datetime-local"
              value={scheduledFor}
              onChange={(e) => setScheduledFor(e.target.value)}
            />
          </Field>
        </div>

        <Field
          label="Bank version"
          hint="The pool each section's questions are drawn from."
        >
          <Select value={bankVersionId} onChange={(e) => setBankVersionId(e.target.value)}>
            {versions.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label} — {v.questionCount} question{v.questionCount === 1 ? '' : 's'}
              </option>
            ))}
          </Select>
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Questions per section"
            hint={poolSize > 0 ? `Blank uses all ${poolSize}` : 'Pick a version first'}
          >
            <Input
              type="number"
              min={1}
              max={poolSize || undefined}
              value={questionCount}
              onChange={(e) => setQuestionCount(e.target.value)}
              placeholder={String(poolSize)}
            />
          </Field>
          <Field label="Between questions (s)" hint="Each question's own time is set in the bank.">
            <Input
              type="number"
              min={0}
              max={60}
              value={transitionS}
              onChange={(e) => setTransitionS(e.target.value)}
            />
          </Field>
        </div>

        {/* Said at creation as well as in settings, because this is the number
            that decides how much a leaked paper is worth in the next room. */}
        {poolSize > 0 && count > 0 && (
          <p className="text-xs text-ink-faint">
            {sectionsBeforeReuse(poolSize, count)} section
            {sectionsBeforeReuse(poolSize, count) === 1 ? ' gets' : 's get'} a wholly different
            paper before any question repeats. Each section is dealt {count} of the {poolSize},
            avoiding what the others were given.
          </p>
        )}

        {count > poolSize && poolSize > 0 && (
          <Notice tone="warn">This version has only {poolSize} questions.</Notice>
        )}

        <FocusFields value={focus} onChange={setFocus} />

        {create.error && <Notice tone="bad">{describeError(create.error)}</Notice>}

        <div className="flex gap-2">
          <Button
            variant="primary"
            busy={create.isPending}
            disabled={
              !title.trim() || !bankVersionId || count < 1 || count > poolSize || focusRulesOf(focus) === null
            }
            onClick={() => create.mutate()}
          >
            Create quiz
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </div>
    </Card>
  )
}

// ---------------------------------------------------------------------------
// Focus rules: suspending students who leave the quiz
// ---------------------------------------------------------------------------

interface FocusDraft {
  enforced: boolean
  awayS: string
  maxLeaves: string
  note: string
}

const NOTE_MAX_LENGTH = 600

function focusDraftOf(rules: FocusRules, note: string | null): FocusDraft {
  return {
    enforced: rules.enforced,
    awayS: String(Math.round(rules.awayLimitMs / 1000)),
    maxLeaves: String(rules.maxLeaves),
    note: note ?? '',
  }
}

function awayError(draft: FocusDraft): string | null {
  const n = Number(draft.awayS)
  const { min, max } = FOCUS_AWAY_LIMIT_SECONDS
  return Number.isInteger(n) && n >= min && n <= max ? null : `Whole seconds, ${min} to ${max}.`
}

function leavesError(draft: FocusDraft): string | null {
  const n = Number(draft.maxLeaves)
  const { min, max } = FOCUS_MAX_LEAVES
  return Number.isInteger(n) && n >= min && n <= max ? null : `A whole number, ${min} to ${max}.`
}

/** The rules a draft describes, or null while a field is out of range. */
function focusRulesOf(draft: FocusDraft): FocusRules | null {
  if (draft.enforced && (awayError(draft) || leavesError(draft))) return null
  if (draft.note.length > NOTE_MAX_LENGTH) return null
  return {
    enforced: draft.enforced,
    // Switched off, the limits are kept as they were for when it is switched on.
    awayLimitMs: awayError(draft) ? DEFAULT_FOCUS_RULES.awayLimitMs : Number(draft.awayS) * 1000,
    maxLeaves: leavesError(draft) ? DEFAULT_FOCUS_RULES.maxLeaves : Number(draft.maxLeaves),
  }
}

/** The rules in one line, for the quiz list. */
function focusSummary(rules: FocusRules): string {
  if (!rules.enforced) return 'Students may leave the quiz'
  const s = Math.round(rules.awayLimitMs / 1000)
  return `Suspends anyone away more than ${s} s or leaving more than ${rules.maxLeaves} ${rules.maxLeaves === 1 ? 'time' : 'times'}`
}

/**
 * The focus rules and the note to students. Students are told that leaving
 * can get them suspended; the limits themselves are not in their note.
 */
function FocusFields({ value, onChange }: { value: FocusDraft; onChange: (next: FocusDraft) => void }) {
  return (
    <div className="mt-4 space-y-4 border-t border-line pt-4">
      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          checked={value.enforced}
          onChange={(e) => onChange({ ...value, enforced: e.target.checked })}
          className="mt-0.5 h-4 w-4 shrink-0"
        />
        <span className="text-sm">
          <span className="font-semibold">Suspend students who leave the quiz</span>
          <span className="mt-0.5 block text-ink-muted">
            From Start to the end, students stay on the quiz page in full screen. Switching app,
            tab or window, or leaving full screen, counts as leaving. You can reinstate anyone from
            live control.
          </span>
        </span>
      </label>

      {value.enforced && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Away for more than (s)" error={awayError(value)}>
            <Input
              type="number"
              min={FOCUS_AWAY_LIMIT_SECONDS.min}
              max={FOCUS_AWAY_LIMIT_SECONDS.max}
              value={value.awayS}
              onChange={(e) => onChange({ ...value, awayS: e.target.value })}
            />
          </Field>
          <Field
            label="Or leaving more than (times)"
            hint="Absences under 2 seconds are not counted."
            error={leavesError(value)}
          >
            <Input
              type="number"
              min={FOCUS_MAX_LEAVES.min}
              max={FOCUS_MAX_LEAVES.max}
              value={value.maxLeaves}
              onChange={(e) => onChange({ ...value, maxLeaves: e.target.value })}
            />
          </Field>
        </div>
      )}

      <Field
        label="Note to students (optional)"
        hint="Shown on every phone before the quiz, under the standard instructions."
        error={
          value.note.length > NOTE_MAX_LENGTH
            ? `${value.note.length} of ${NOTE_MAX_LENGTH} characters — shorten it.`
            : null
        }
      >
        <Textarea
          rows={3}
          value={value.note}
          onChange={(e) => onChange({ ...value, note: e.target.value })}
          placeholder="Calculators are allowed. No notes."
        />
      </Field>
    </div>
  )
}

/**
 * " · about 3 min 15 s per section", from the times of the questions in the
 * pool. The draw matches every section's paper to this length, so it is the
 * one figure to expect; with `bare`, just the figure.
 */
function durationLabel(
  quiz: Pick<Quiz, 'poolTimesMs'>,
  questionCount: number,
  transitionMs: number,
  bare = false,
): string {
  const range = estimateQuizDuration(quiz.poolTimesMs, questionCount, transitionMs)
  if (!range) return bare ? ' for as long as its questions take' : ''
  const text = `about ${formatDuration(range.typicalMs)}`
  return bare ? ` ${text}` : ` · ${text} per section`
}
