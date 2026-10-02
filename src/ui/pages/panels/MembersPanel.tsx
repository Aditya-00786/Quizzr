/**
 * Course members (PRD §3.1, §3.2).
 *
 * The capability table is shown inline rather than documented elsewhere, because
 * the question "can a TA export the CSV?" is asked exactly here.
 */

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  addMember,
  listMembers,
  removeMember,
  type MemberRole,
} from '@data/courses.ts'
import { ALLOWED_EMAIL_DOMAIN } from '@data/client.ts'
import {
  Badge,
  Button,
  Card,
  Field,
  Input,
  Notice,
  Select,
  Table,
} from '../../components/primitives.tsx'
import { LoadingScreen } from '../../auth/AuthProvider.tsx'
import { Icon } from '../../components/board.tsx'
import { describeError } from '../../errors.ts'

const ROLE_LABEL: Record<MemberRole, string> = {
  owner: 'Owner',
  co_instructor: 'Co-instructor',
  ta: 'TA',
}

export function MembersPanel({ courseId }: { courseId: string }) {
  const queryClient = useQueryClient()
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<MemberRole>('ta')

  const members = useQuery({
    queryKey: ['members', courseId],
    queryFn: () => listMembers(courseId),
  })

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['members', courseId] })

  const add = useMutation({
    mutationFn: () => addMember({ courseId, email: email.trim(), role }),
    onSuccess: () => {
      setEmail('')
      void invalidate()
    },
  })

  const remove = useMutation({ mutationFn: removeMember, onSuccess: () => void invalidate() })

  if (members.isLoading) return <LoadingScreen />

  const owners = (members.data ?? []).filter((m) => m.role === 'owner')

  return (
    <div className="space-y-4">
      <Card title="Members" description="Roles are course-level: a TA can run any section's session.">
        <Table head={['Email', 'Role', 'Added', '']}>
          {(members.data ?? []).map((member) => (
            <tr key={member.id} className="data-row">
              <td className="px-5 py-3 font-mono text-xs">{member.email}</td>
              <td className="px-5 py-3">
                <Badge tone={member.role === 'owner' ? 'accent' : 'neutral'}>
                  {ROLE_LABEL[member.role]}
                </Badge>
              </td>
              <td className="px-5 py-3 text-ink-muted">
                {new Date(member.addedAt).toLocaleDateString()}
              </td>
              <td className="px-5 py-3 text-right">
                {/* Removing the last owner would leave the course unmanageable
                    and unrecoverable without another owner's help. */}
                {!(member.role === 'owner' && owners.length === 1) && (
                  <Button size="sm" variant="ghost" onClick={() => remove.mutate(member.id)}>
                    Remove
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </Card>

      <Card title="Add a member">
        <div className="space-y-4 p-5">
          <div className="grid gap-4 sm:grid-cols-[2fr,1fr]">
            <Field label="Campus email" hint={`Must be @${ALLOWED_EMAIL_DOMAIN}`}>
              <Input
                value={email}
                onChange={(e) => setEmail(e.target.value.toLowerCase())}
                placeholder={`someone@${ALLOWED_EMAIL_DOMAIN}`}
              />
            </Field>
            <Field label="Role">
              <Select value={role} onChange={(e) => setRole(e.target.value as MemberRole)}>
                <option value="ta">TA</option>
                <option value="co_instructor">Co-instructor</option>
                <option value="owner">Owner</option>
              </Select>
            </Field>
          </div>

          {add.error && (
            <Notice tone="bad" title="Could not add that member">
              {describeError(add.error)}
            </Notice>
          )}

          <Notice tone="neutral" title="TAs at BITS are frequently students">
            A person cannot hold a staff role and a roster row on the same course. A TA can read the
            answer key before reveal, so the database refuses either direction of that overlap.
          </Notice>

          <Button
            variant="primary"
            busy={add.isPending}
            disabled={!email.trim().endsWith(`@${ALLOWED_EMAIL_DOMAIN}`)}
            onClick={() => add.mutate()}
          >
            Add member
          </Button>
        </div>
      </Card>

      <Card title="What each role can do">
        <Table head={['Capability', 'Owner', 'Co-instructor', 'TA']}>
          {CAPABILITY_ROWS.map((row) => (
            <tr key={row.label} className="data-row">
              <td className="px-5 py-2.5">{row.label}</td>
              {row.roles.map((allowed, i) => (
                <td key={i} className="px-5 py-2.5">
                  <span className={allowed ? 'text-good' : 'text-ink-faint'}>
                    <Icon name={allowed ? 'check' : 'minus'} aria-label={allowed ? 'Allowed' : 'Not allowed'} />
                  </span>
                </td>
              ))}
            </tr>
          ))}
        </Table>
      </Card>
    </div>
  )
}

/** Transcribed from §3.1. The database is the authority; this is the explanation. */
const CAPABILITY_ROWS: Array<{ label: string; roles: [boolean, boolean, boolean] }> = [
  { label: 'Manage course members', roles: [true, false, false] },
  { label: 'Course settings, sections, quiz schedule', roles: [true, true, false] },
  { label: 'Manage roster', roles: [true, true, false] },
  { label: 'Approve / deny access requests', roles: [true, true, false] },
  { label: 'Create / edit question banks', roles: [true, true, true] },
  { label: 'Publish a bank version', roles: [true, true, true] },
  { label: 'Launch and run sessions', roles: [true, true, true] },
  { label: 'Void / un-void a question', roles: [true, true, true] },
  { label: 'View analytics', roles: [true, true, true] },
  { label: 'Publish standings', roles: [true, true, false] },
  { label: 'Export CSV', roles: [true, true, false] },
  { label: 'Delete sessions, quizzes, courses', roles: [true, false, false] },
]
