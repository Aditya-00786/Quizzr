/**
 * Course workspace (PRD §9.1).
 *
 * Panels are gated by capability, read from my_capabilities() rather than
 * inferred from a role name — so the UI and RLS cannot drift apart. A hidden tab
 * is a courtesy; the database refuses regardless.
 *
 * The whole workspace is gated too, not only its panels. Gating each panel while
 * rendering the shell around them meant a non-member saw a working dashboard
 * full of refusals — which is how a student reached
 * /admin/courses/<id>/sections and saw part of it.
 */

import { useQuery } from '@tanstack/react-query'
import { Link, Navigate, Route, Routes, useParams } from 'react-router-dom'
import { getCourse } from '@data/courses.ts'
import { supabase } from '@data/client.ts'
import { myCapabilities } from '@data/courses.ts'
import { PageHeader } from '../components/primitives.tsx'
import { AdminShell, NoCapability, Tabs, type TabDef } from '../components/AdminShell.tsx'
import { VoidNotices } from '../components/VoidNotices.tsx'
import { Icon } from '../components/board.tsx'
import { LoadingScreen } from '../auth/AuthProvider.tsx'
import { RequireCourseCapability } from '../auth/RequireStaff.tsx'
import { SectionsPanel } from './panels/SectionsPanel.tsx'
import { RosterPanel } from './panels/RosterPanel.tsx'
import { MembersPanel } from './panels/MembersPanel.tsx'
import { RequestsPanel } from './panels/RequestsPanel.tsx'
import { BanksPanel } from './panels/BanksPanel.tsx'
import { QuizzesPanel } from './panels/QuizzesPanel.tsx'
import { SettingsPanel } from './panels/SettingsPanel.tsx'
import { StandingsPanel } from './panels/StandingsPanel.tsx'

export function CourseDetail() {
  const { courseId = '' } = useParams()

  // Membership on THIS course, before anything else renders. RequireStaff only
  // established that they are staff somewhere; a TA on one course has no
  // business in another's workspace.
  return (
    <RequireCourseCapability courseId={courseId}>
      <CourseWorkspace courseId={courseId} />
    </RequireCourseCapability>
  )
}

function CourseWorkspace({ courseId }: { courseId: string }) {
  const course = useQuery({
    queryKey: ['course', courseId],
    queryFn: () => getCourse(courseId),
  })

  const capabilities = useQuery({
    queryKey: ['capabilities', courseId],
    queryFn: () => myCapabilities(courseId!),
  })

  const pending = useQuery({
    queryKey: ['pending-count', courseId],
    enabled: capabilities.data?.includes('approve_access') ?? false,
    // A stuck student is waiting on this number, so it refreshes on its own.
    refetchInterval: 10_000,
    queryFn: async () => {
      const { count } = await supabase
        .from('access_requests')
        .select('id', { count: 'exact', head: true })
        .eq('course_id', courseId)
        .eq('status', 'pending')
      return count ?? 0
    },
  })

  if (course.isLoading || capabilities.isLoading) {
    return (
      <AdminShell>
        <LoadingScreen />
      </AdminShell>
    )
  }

  const can = (capability: string) => capabilities.data?.includes(capability) ?? false
  const base = `/admin/courses/${courseId}`

  const tabs: TabDef[] = [
    { to: `${base}/sections`, label: 'Sections' },
    { to: `${base}/roster`, label: 'Roster' },
    ...(can('approve_access')
      ? [{ to: `${base}/requests`, label: 'Access requests', badge: pending.data ?? 0 }]
      : []),
    { to: `${base}/banks`, label: 'Question banks' },
    { to: `${base}/quizzes`, label: 'Quizzes' },
    { to: `${base}/standings`, label: 'Standings' },
    ...(can('manage_members') ? [{ to: `${base}/members`, label: 'Members' }] : []),
    ...(can('manage_course') ? [{ to: `${base}/settings`, label: 'Settings' }] : []),
  ]

  return (
    <AdminShell>
      {/* The wordmark also goes home, but nobody reads a logo as navigation. */}
      <Link
        to="/admin"
        className="mb-3 inline-flex items-center gap-1.5 text-[14px] text-ink-muted hover:text-ink"
      >
        <Icon name="arrowLeft" />
        All courses
      </Link>
      <PageHeader code={course.data?.courseCode} title={course.data?.courseName ?? 'Course'} />
      <Tabs tabs={tabs} />

      {/* A TA's void has already changed marks by the time this renders, so it
          sits above the workspace rather than inside a tab (§6.6). */}
      {can('manage_course') && <VoidNotices courseId={courseId} />}

      <Routes>
        <Route index element={<Navigate to="sections" replace />} />
        <Route path="sections" element={<SectionsPanel courseId={courseId} canManage={can('manage_course')} />} />
        <Route
          path="roster"
          element={<RosterPanel courseId={courseId} canManage={can('manage_roster')} />}
        />
        <Route
          path="requests"
          element={
            can('approve_access') ? (
              <RequestsPanel courseId={courseId} />
            ) : (
              <NoCapability capability="approve_access" />
            )
          }
        />
        <Route
          path="banks"
          element={
            can('author_banks') ? (
              <BanksPanel courseId={courseId} canPublish={can('publish_bank')} />
            ) : (
              <NoCapability capability="author_banks" />
            )
          }
        />
        <Route
          path="quizzes"
          element={
            <QuizzesPanel
              courseId={courseId}
              canManage={can('manage_course')}
              canRun={can('run_sessions')}
              canDelete={can('delete_entities')}
            />
          }
        />
        <Route
          path="standings"
          element={
            can('view_analytics') ? (
              <StandingsPanel
                courseId={courseId}
                canPublish={can('publish_standings')}
                canExport={can('export_csv')}
              />
            ) : (
              <NoCapability capability="view_analytics" />
            )
          }
        />
        <Route
          path="members"
          element={
            can('manage_members') ? (
              <MembersPanel courseId={courseId} />
            ) : (
              <NoCapability capability="manage_members" />
            )
          }
        />
        <Route
          path="settings"
          element={
            can('manage_course') ? (
              <SettingsPanel courseId={courseId} />
            ) : (
              <NoCapability capability="manage_course" />
            )
          }
        />
      </Routes>
    </AdminShell>
  )
}
