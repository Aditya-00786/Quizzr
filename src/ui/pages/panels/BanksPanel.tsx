/**
 * Question banks (PRD §9.2).
 *
 * A bank is mutable; a version is not. Publishing freezes the draft and opens a
 * fresh one, so a quiz can bind to something that cannot change under it.
 */

import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createBank, listBanks, publishBank } from '@data/banks.ts'
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Notice,
  Table,
} from '../../components/primitives.tsx'
import { LoadingScreen } from '../../auth/AuthProvider.tsx'
import { describeError } from '../../errors.ts'

export function BanksPanel({
  courseId,
  canPublish,
}: {
  courseId: string
  canPublish: boolean
}) {
  const queryClient = useQueryClient()
  const [creating, setCreating] = useState(false)
  const [title, setTitle] = useState('')

  const banks = useQuery({
    queryKey: ['banks', courseId],
    queryFn: () => listBanks(courseId),
  })

  const create = useMutation({
    mutationFn: () => createBank({ courseId, title: title.trim() }),
    onSuccess: () => {
      setCreating(false)
      setTitle('')
      void queryClient.invalidateQueries({ queryKey: ['banks', courseId] })
    },
  })

  const publish = useMutation({
    mutationFn: publishBank,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['banks', courseId] })
      void queryClient.invalidateQueries({ queryKey: ['published-versions', courseId] })
    },
  })

  if (banks.isLoading) return <LoadingScreen />

  return (
    <div className="space-y-4">
      <Card
        title="Question banks"
        description="Questions are authored in a draft, then published as an immutable version. A quiz binds to a version."
        actions={
          !creating ? (
            <Button size="sm" variant="primary" onClick={() => setCreating(true)}>
              New bank
            </Button>
          ) : null
        }
      >
        {(banks.data ?? []).length === 0 ? (
          <EmptyState title="No question banks yet">
            A bank holds the questions. Publishing it creates a version that a quiz can be bound to.
          </EmptyState>
        ) : (
          <Table head={['Bank', 'Draft', 'Published versions', '']}>
            {(banks.data ?? []).map((bank) => (
              <tr key={bank.id} className="data-row">
                <td className="px-5 py-3">
                  <Link
                    to={`/admin/banks/${bank.id}`}
                    className="text-[16px] font-bold text-ink underline decoration-2 underline-offset-4 hover:text-action"
                  >
                    {bank.title}
                  </Link>
                </td>
                <td className="px-5 py-3">
                  {bank.draftVersionId ? (
                    <span className="text-sm">
                      <span className="tabular font-medium">{bank.questionCount}</span>{' '}
                      <span className="text-ink-muted">
                        question{bank.questionCount === 1 ? '' : 's'} · v{bank.draftVersionNo}
                      </span>
                    </span>
                  ) : (
                    <span className="text-sm text-ink-faint">none</span>
                  )}
                </td>
                <td className="px-5 py-3">
                  {bank.publishedVersionCount > 0 ? (
                    <Badge tone="good" className="tabular">
                      {bank.publishedVersionCount}
                    </Badge>
                  ) : (
                    <span className="text-sm text-ink-faint">—</span>
                  )}
                </td>
                <td className="px-5 py-3 text-right">
                  <div className="flex justify-end gap-2">
                    {/* A link, not a button wrapping a link: an anchor inside a
                        button is invalid markup and breaks keyboard semantics. */}
                    <Link
                      to={`/admin/banks/${bank.id}`}
                      className="inline-flex h-8 items-center px-3 text-sm font-medium text-ink-muted hover:bg-surface-raised hover:text-ink"
                    >
                      Edit
                    </Link>
                    {canPublish && (
                      <Button
                        size="sm"
                        busy={publish.isPending && publish.variables === bank.id}
                        disabled={bank.questionCount === 0}
                        onClick={() => publish.mutate(bank.id)}
                      >
                        Publish
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      {publish.data && !publish.data.ok && (
        <Notice tone="bad" title="This bank cannot be published yet">
          <ul className="mt-1 space-y-1">
            {(publish.data.issues ?? []).map((issue, i) => (
              <li key={i}>
                {issue.questionNumber ? `Question ${issue.questionNumber}: ` : ''}
                {issue.detail}
              </li>
            ))}
          </ul>
        </Notice>
      )}

      {publish.data?.ok && (
        <Notice tone="good" title={`Published version ${publish.data.publishedVersionNo}`}>
          {publish.data.questionCount} questions are now frozen. A new draft was opened so you can
          keep editing without touching the published version.
          {publish.data.warning && <p className="mt-1">{publish.data.warning}</p>}
        </Notice>
      )}

      {publish.error && <Notice tone="bad">{describeError(publish.error)}</Notice>}

      {creating && (
        <Card title="New question bank">
          <div className="space-y-4 p-5">
            <Field label="Title">
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Week 3 — propositional logic"
                autoFocus
              />
            </Field>
            {create.error && <Notice tone="bad">{describeError(create.error)}</Notice>}
            <div className="flex gap-2">
              <Button
                variant="primary"
                busy={create.isPending}
                disabled={!title.trim()}
                onClick={() => create.mutate()}
              >
                Create bank
              </Button>
              <Button variant="ghost" onClick={() => setCreating(false)}>
                Cancel
              </Button>
            </div>
          </div>
        </Card>
      )}
    </div>
  )
}
