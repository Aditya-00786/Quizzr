/**
 * Roster, and the CSV upload with its diff preview (PRD §9.1, §3.4.1).
 *
 * The preview is the whole point. Derivation runs in core/, every input row comes
 * back classified, and nothing is written until a human confirms — so a wrong
 * derivation rule is a visible list of rejected rows rather than 300 students
 * bound to the wrong identities.
 *
 * AC (§3.4.3): a 300-row CSV with 5 malformed IDs inserts 295 and surfaces the 5
 * by row number. Zero silent drops.
 */

import { useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import Papa from 'papaparse'
import { buildRosterPreview, type RosterCsvRow, type RosterPreview } from '@core/roster.ts'
import { listSections } from '@data/courses.ts'
import {
  addRosterEntry,
  bulkUpsertRoster,
  listRoster,
  moveStudentToSection,
  removeStudent,
  restoreStudent,
  type RosterUpsertResult,
} from '@data/roster.ts'
import { ALLOWED_EMAIL_DOMAIN } from '@data/client.ts'
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Notice,
  Select,
  Table,
} from '../../components/primitives.tsx'
import { LoadingScreen } from '../../auth/AuthProvider.tsx'
import { NoCapability } from '../../components/AdminShell.tsx'
import { Icon, type IconName } from '../../components/board.tsx'
import { describeError } from '../../errors.ts'

export function RosterPanel({ courseId, canManage }: { courseId: string; canManage: boolean }) {
  const queryClient = useQueryClient()
  const [sectionFilter, setSectionFilter] = useState<string>('')
  const [showRemoved, setShowRemoved] = useState(false)
  const [mode, setMode] = useState<'idle' | 'upload' | 'manual'>('idle')

  const sections = useQuery({
    queryKey: ['sections', courseId],
    queryFn: () => listSections(courseId),
  })

  const roster = useQuery({
    queryKey: ['roster', courseId, sectionFilter, showRemoved],
    queryFn: () =>
      listRoster(courseId, {
        ...(sectionFilter ? { sectionId: sectionFilter } : {}),
        includeRemoved: showRemoved,
      }),
  })

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['roster', courseId] })
    void queryClient.invalidateQueries({ queryKey: ['sections', courseId] })
  }

  const move = useMutation({
    mutationFn: (input: { rosterId: string; sectionId: string }) =>
      moveStudentToSection(input.rosterId, input.sectionId),
    onSuccess: invalidate,
  })

  const remove = useMutation({ mutationFn: removeStudent, onSuccess: invalidate })
  const restore = useMutation({ mutationFn: restoreStudent, onSuccess: invalidate })

  if (sections.isLoading || roster.isLoading) return <LoadingScreen />

  // A failed read must not render as "no students". An empty roster and a
  // broken query look identical otherwise, and the second one silently reads as
  // "the upload did nothing".
  if (roster.error || sections.error) {
    return (
      <Notice tone="bad" title="Could not load the roster">
        {describeError(roster.error ?? sections.error)}
      </Notice>
    )
  }

  const sectionList = sections.data ?? []
  if (sectionList.length === 0) {
    return (
      <Card>
        <EmptyState title="Add a section first">
          Students belong to a section, not to the course, so there is nowhere to put a roster yet.
        </EmptyState>
      </Card>
    )
  }

  return (
    <div className="space-y-4">
      <Card
        title="Roster"
        description={`Identity is resolved once, at upload or approval. The email column always wins over derivation.`}
        actions={
          canManage && mode === 'idle' ? (
            <>
              <Button size="sm" onClick={() => setMode('manual')}>
                Add student
              </Button>
              <Button size="sm" variant="primary" onClick={() => setMode('upload')}>
                Upload CSV
              </Button>
            </>
          ) : null
        }
      >
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-3">
          <Select
            value={sectionFilter}
            onChange={(e) => setSectionFilter(e.target.value)}
            className="h-8 w-auto py-1 text-sm"
            aria-label="Filter by section"
          >
            <option value="">All sections</option>
            {sectionList.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
          <label className="flex items-center gap-2 text-sm text-ink-muted">
            <input
              type="checkbox"
              checked={showRemoved}
              onChange={(e) => setShowRemoved(e.target.checked)}
              className="border-line-strong"
            />
            Show removed
          </label>
          <span className="tabular ml-auto text-sm text-ink-faint">
            {(roster.data ?? []).length} students
          </span>
        </div>

        {(roster.data ?? []).length === 0 ? (
          <EmptyState title="No students yet">
            Upload a CSV with <code>name</code>, <code>bits_id</code> and an optional{' '}
            <code>email</code> column.
          </EmptyState>
        ) : (
          <Table head={['Student', 'BITS ID', 'Email', 'Section', 'Added via', '']}>
            {(roster.data ?? []).map((entry) => (
              <tr key={entry.id} className="data-row">
                <td className="px-5 py-3">
                  <span className={entry.removedAt ? 'text-ink-faint line-through' : 'font-medium'}>
                    {entry.studentName}
                  </span>
                  {/* The board name, shown only when it differs from the roster
                      name. It used to be an abbreviation and so always differed;
                      now that it is the full name the two are normally identical,
                      and printing both looked like a rendering fault. */}
                  {entry.displayName !== entry.studentName && (
                    <span className="ml-2 text-xs text-ink-faint">
                      shown as {entry.displayName}
                    </span>
                  )}
                </td>
                <td className="px-5 py-3 font-mono text-xs">{entry.bitsId ?? '—'}</td>
                <td className="px-5 py-3 font-mono text-xs">{entry.email}</td>
                <td className="px-5 py-3">
                  {canManage && !entry.removedAt ? (
                    <Select
                      value={entry.sectionId}
                      onChange={(e) =>
                        move.mutate({ rosterId: entry.id, sectionId: e.target.value })
                      }
                      className="h-8 w-auto py-1 text-sm"
                      aria-label={`Section for ${entry.studentName}`}
                    >
                      {sectionList.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    (entry.sectionName ?? '—')
                  )}
                </td>
                <td className="px-5 py-3">
                  <AddedViaBadge via={entry.addedVia} />
                </td>
                <td className="px-5 py-3 text-right">
                  {canManage &&
                    (entry.removedAt ? (
                      <Button size="sm" variant="ghost" onClick={() => restore.mutate(entry.id)}>
                        Restore
                      </Button>
                    ) : (
                      <Button size="sm" variant="ghost" onClick={() => remove.mutate(entry.id)}>
                        Remove
                      </Button>
                    ))}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      {move.error && <Notice tone="bad">{describeError(move.error)}</Notice>}

      {!canManage && mode === 'idle' && <NoCapability capability="manage_roster" />}

      {mode === 'upload' && (
        <CsvUpload
          courseId={courseId}
          sections={sectionList}
          onClose={() => setMode('idle')}
          onDone={invalidate}
        />
      )}

      {mode === 'manual' && (
        <ManualAdd
          courseId={courseId}
          sections={sectionList}
          onClose={() => setMode('idle')}
          onDone={invalidate}
        />
      )}
    </div>
  )
}

function AddedViaBadge({ via }: { via: 'csv' | 'manual' | 'access_request' }) {
  // added_via and bound_by are what make an identity dispute answerable months
  // later (§11), so they are shown rather than hidden behind a detail view.
  const map = {
    csv: { label: 'CSV', tone: 'neutral' as const },
    manual: { label: 'Manual', tone: 'neutral' as const },
    access_request: { label: 'Request', tone: 'accent' as const },
  }
  const { label, tone } = map[via]
  return <Badge tone={tone}>{label}</Badge>
}

// ---------------------------------------------------------------------------

function CsvUpload({
  courseId,
  sections,
  onClose,
  onDone,
}: {
  courseId: string
  sections: Array<{ id: string; name: string }>
  onClose: () => void
  onDone: () => void
}) {
  const fileInput = useRef<HTMLInputElement>(null)
  const [sectionId, setSectionId] = useState(sections[0]?.id ?? '')
  const [rows, setRows] = useState<RosterCsvRow[] | null>(null)
  const [parseError, setParseError] = useState<string | null>(null)
  const [result, setResult] = useState<RosterUpsertResult | null>(null)
  const [dragging, setDragging] = useState(false)

  const preview: RosterPreview | null = useMemo(
    () => (rows ? buildRosterPreview(rows, ALLOWED_EMAIL_DOMAIN) : null),
    [rows],
  )

  const commit = useMutation({
    mutationFn: () =>
      bulkUpsertRoster({
        courseId,
        sectionId,
        rows: (preview?.rows ?? [])
          .filter((r) => r.status === 'derived' || r.status === 'overridden')
          .map((r) => ({ studentName: r.name, bitsId: r.bitsId || null, email: r.email! })),
      }),
    onSuccess: (r) => {
      setResult(r)
      onDone()
    },
  })

  function parseFile(file: File) {
    setParseError(null)
    setResult(null)
    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: 'greedy',
      transformHeader: (h) => h.trim().toLowerCase().replace(/\s+/g, '_'),
      complete: (out) => {
        const headers = out.meta.fields ?? []
        if (!headers.includes('name')) {
          setParseError(`Missing a "name" column. Found: ${headers.join(', ') || 'nothing'}`)
          return
        }
        setRows(
          out.data.map((row, i) => ({
            // 1-based and counting the header, so the number matches what the
            // instructor sees in their spreadsheet.
            rowNumber: i + 2,
            name: row.name ?? '',
            bitsId: row.bits_id ?? row.bitsid ?? row.id ?? '',
            ...(row.email ? { email: row.email } : {}),
          })),
        )
      },
      error: (e) => setParseError(e.message),
    })
  }

  return (
    <Card
      title="Upload roster CSV"
      description="Columns: name, bits_id, and optionally email. An email column always overrides derivation."
      actions={
        <Button size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="space-y-4 p-5">
        <Field label="Into section">
          <Select value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
            {sections.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </Field>

        {!preview && (
          <div
            onDragOver={(e) => {
              e.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDragging(false)
              const file = e.dataTransfer.files[0]
              if (file) parseFile(file)
            }}
            className={[
              'border-[3px] border-dashed px-6 py-10 text-center transition-colors duration-150',
              dragging ? 'border-action bg-action-wash' : 'border-ink',
            ].join(' ')}
          >
            <p className="text-sm text-ink-muted">Drop a CSV here</p>
            <Button size="sm" className="mt-3" onClick={() => fileInput.current?.click()}>
              Choose file
            </Button>
            <input
              ref={fileInput}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) parseFile(file)
              }}
            />
          </div>
        )}

        {parseError && <Notice tone="bad" title="Could not read that file">{parseError}</Notice>}

        {preview && !result && (
          <>
            <div className="flex flex-wrap gap-2">
              <Badge tone="good"><Icon name="check" /> {countBy(preview, 'derived')} derived</Badge>
              <Badge tone="accent">✎ {countBy(preview, 'overridden')} overridden</Badge>
              <Badge tone="bad"><Icon name="cross" /> {countBy(preview, 'unparseable')} unparseable</Badge>
              {countBy(preview, 'duplicate') > 0 && (
                <Badge tone="warn">⧗ {countBy(preview, 'duplicate')} duplicate</Badge>
              )}
            </div>

            {preview.rejected > 0 && (
              <Notice tone="warn" title={`${preview.rejected} of ${preview.rows.length} rows will not be inserted`}>
                Every rejected row is listed below by its spreadsheet row number. Add an{' '}
                <code>email</code> column for those students and upload again — nothing is guessed.
              </Notice>
            )}

            <div className="max-h-80 overflow-y-auto border border-line">
              <Table head={['Row', 'Name', 'BITS ID', 'Resolved email', 'Status']}>
                {preview.rows.map((row) => (
                  <tr key={row.rowNumber} className="data-row">
                    <td className="tabular px-5 py-2 text-xs text-ink-faint">{row.rowNumber}</td>
                    <td className="px-5 py-2">{row.name || <em className="text-ink-faint">missing</em>}</td>
                    <td className="px-5 py-2 font-mono text-xs">{row.bitsId || '—'}</td>
                    <td className="px-5 py-2 font-mono text-xs">
                      {row.email ?? <span className="text-ink-faint">—</span>}
                    </td>
                    <td className="px-5 py-2">
                      <StatusCell status={row.status} message={row.message} />
                    </td>
                  </tr>
                ))}
              </Table>
            </div>

            {commit.error && <Notice tone="bad">{describeError(commit.error)}</Notice>}

            <div className="flex items-center gap-2">
              <Button
                variant="primary"
                busy={commit.isPending}
                disabled={preview.insertable === 0}
                onClick={() => commit.mutate()}
              >
                Insert {preview.insertable} student{preview.insertable === 1 ? '' : 's'}
              </Button>
              <Button variant="ghost" onClick={() => setRows(null)}>
                Choose a different file
              </Button>
            </div>
          </>
        )}

        {result && (
          <>
            <Notice
              tone={result.conflicted.length === 0 ? 'good' : 'warn'}
              title={`${result.inserted} student${result.inserted === 1 ? '' : 's'} written`}
            >
              {result.conflicted.length === 0
                ? 'Existing students with the same email were updated rather than duplicated.'
                : `${result.conflicted.length} row${result.conflicted.length === 1 ? '' : 's'} could not be written:`}
            </Notice>
            {result.conflicted.length > 0 && (
              <ul className="space-y-1 text-sm">
                {result.conflicted.map((c) => (
                  <li key={c.email} className="flex gap-2">
                    <span className="font-mono text-xs">{c.email}</span>
                    <span className="text-ink-muted">{c.reason}</span>
                  </li>
                ))}
              </ul>
            )}
            <Button onClick={onClose}>Done</Button>
          </>
        )}
      </div>
    </Card>
  )
}

function countBy(preview: RosterPreview, status: string): number {
  return preview.rows.filter((r) => r.status === status).length
}

function StatusCell({ status, message }: { status: string; message?: string | undefined }) {
  const map: Record<string, { icon: IconName; tone: 'good' | 'accent' | 'bad' | 'warn' }> = {
    derived: { icon: 'check', tone: 'good' },
    overridden: { icon: 'pencil', tone: 'accent' },
    unparseable: { icon: 'cross', tone: 'bad' },
    duplicate: { icon: 'copy', tone: 'warn' },
  }
  const { icon, tone } = map[status] ?? { icon: 'alert' as const, tone: 'warn' as const }
  return (
    <span className="flex items-center gap-2">
      <Badge tone={tone}>
        <Icon name={icon} /> {status}
      </Badge>
      {message && <span className="text-xs text-ink-muted">{message}</span>}
    </span>
  )
}

// ---------------------------------------------------------------------------

function ManualAdd({
  courseId,
  sections,
  onClose,
  onDone,
}: {
  courseId: string
  sections: Array<{ id: string; name: string }>
  onClose: () => void
  onDone: () => void
}) {
  const [sectionId, setSectionId] = useState(sections[0]?.id ?? '')
  const [studentName, setStudentName] = useState('')
  const [bitsId, setBitsId] = useState('')
  const [email, setEmail] = useState('')

  const add = useMutation({
    mutationFn: () =>
      addRosterEntry({
        courseId,
        sectionId,
        studentName: studentName.trim(),
        bitsId: bitsId.trim() || null,
        email: email.trim(),
      }),
    onSuccess: () => {
      onDone()
      onClose()
    },
  })

  const emailValid = email.trim().toLowerCase().endsWith(`@${ALLOWED_EMAIL_DOMAIN}`)

  return (
    <Card
      title="Add a student"
      actions={
        <Button size="sm" variant="ghost" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="space-y-4 p-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name">
            <Input value={studentName} onChange={(e) => setStudentName(e.target.value)} autoFocus />
          </Field>
          <Field label="Section">
            <Select value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
              {sections.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="BITS ID (optional)">
            <Input
              value={bitsId}
              onChange={(e) => setBitsId(e.target.value.toUpperCase())}
              placeholder="2023A7PS0987G"
            />
          </Field>
          <Field
            label="Email"
            hint={`Must be @${ALLOWED_EMAIL_DOMAIN}`}
            error={email.length > 0 && !emailValid ? 'Not a campus address' : null}
          >
            <Input value={email} onChange={(e) => setEmail(e.target.value.toLowerCase())} />
          </Field>
        </div>

        {add.error && <Notice tone="bad">{describeError(add.error)}</Notice>}

        <div className="flex gap-2">
          <Button
            variant="primary"
            busy={add.isPending}
            disabled={!studentName.trim() || !emailValid}
            onClick={() => add.mutate()}
          >
            Add student
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </div>
    </Card>
  )
}
