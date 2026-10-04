/**
 * Routes.
 *
 * The admin surface is lazy-loaded as one chunk. §13 budgets the phone bundle at
 * 250 KB gzipped, and a student must never download the bank builder, the CSV
 * parser or the roster tables to answer a multiple-choice question.
 */

import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { SignIn } from './pages/SignIn.tsx'
import { StudentJoin } from './pages/StudentJoin.tsx'
import { LoadingScreen, RequireAuth, SessionLimit } from './auth/AuthProvider.tsx'
import { FreshStart } from './auth/FreshStart.tsx'
import { RequireStaff } from './auth/RequireStaff.tsx'

const AdminHome = lazy(() => import('./pages/AdminHome.tsx').then((m) => ({ default: m.AdminHome })))
const CourseDetail = lazy(() =>
  import('./pages/CourseDetail.tsx').then((m) => ({ default: m.CourseDetail })),
)
const BankEditor = lazy(() =>
  import('./pages/BankEditor.tsx').then((m) => ({ default: m.BankEditor })),
)
const LiveControl = lazy(() =>
  import('./pages/LiveControl.tsx').then((m) => ({ default: m.LiveControl })),
)
// The projector is its own chunk: it runs on a shared display for an hour at a
// time and shares almost nothing with the admin screens.
const Projector = lazy(() =>
  import('./pages/Projector.tsx').then((m) => ({ default: m.Projector })),
)
const SessionResults = lazy(() =>
  import('./pages/SessionResults.tsx').then((m) => ({ default: m.SessionResults })),
)
const QuizAnalytics = lazy(() =>
  import('./pages/QuizAnalytics.tsx').then((m) => ({ default: m.QuizAnalytics })),
)
const StudentHistory = lazy(() =>
  import('./pages/StudentHistory.tsx').then((m) => ({ default: m.StudentHistory })),
)
const QuizReview = lazy(() =>
  import('./pages/QuizReview.tsx').then((m) => ({ default: m.QuizReview })),
)
const StudentDashboard = lazy(() =>
  import('./pages/StudentDashboard.tsx').then((m) => ({ default: m.StudentDashboard })),
)

export function App() {
  return (
    <BrowserRouter>
      <FreshStart>
        {/* A sign-in's maximum age; never during a quiz. */}
        <SessionLimit />
        <Routes>
          <Route path="/" element={<SignIn />} />
          <Route path="/join/:joinCode" element={<StudentJoin />} />
          {/* The student's dashboard: every course, every quiz sat, standings
              once published. Signing in still opens the join page. */}
          <Route
            path="/me"
            element={
              <RequireAuth audience="student">
                <Suspense fallback={<LoadingScreen />}>
                  <StudentDashboard />
                </Suspense>
              </RequireAuth>
            }
          />
          {/* One quiz, question by question, once results are published. */}
          <Route
            path="/my/:courseId/quizzes/:quizId"
            element={
              <RequireAuth audience="student">
                <Suspense fallback={<LoadingScreen />}>
                  <QuizReview />
                </Suspense>
              </RequireAuth>
            }
          />
          {/* A student's own results (§8.5). Behind auth, own row only by RLS. */}
          <Route
            path="/my/:courseId"
            element={
              <RequireAuth audience="student">
                <Suspense fallback={<LoadingScreen />}>
                  <StudentHistory />
                </Suspense>
              </RequireAuth>
            }
          />

          <Route
            path="/admin"
            element={
              <RequireAuth>
                <RequireStaff>
                  <Suspense fallback={<LoadingScreen />}>
                    <AdminHome />
                  </Suspense>
                </RequireStaff>
              </RequireAuth>
            }
          />
          <Route
            path="/admin/courses/:courseId/*"
            element={
              <RequireAuth>
                <RequireStaff>
                  <Suspense fallback={<LoadingScreen />}>
                    <CourseDetail />
                  </Suspense>
                </RequireStaff>
              </RequireAuth>
            }
          />
          <Route
            path="/admin/sessions/:sessionId/results"
            element={
              <RequireAuth>
                <RequireStaff>
                  <Suspense fallback={<LoadingScreen />}>
                    <SessionResults />
                  </Suspense>
                </RequireStaff>
              </RequireAuth>
            }
          />
          <Route
            path="/admin/sessions/:sessionId"
            element={
              <RequireAuth>
                <RequireStaff>
                  <Suspense fallback={<LoadingScreen />}>
                    <LiveControl />
                  </Suspense>
                </RequireStaff>
              </RequireAuth>
            }
          />
          {/* §3.6 — under the running staff member's own session. No separate
              token, no second identity, and leaving the route re-authenticates. */}
          <Route
            path="/project/:sessionId"
            element={
              <RequireAuth>
                <RequireStaff>
                  <Suspense fallback={<LoadingScreen />}>
                    <Projector />
                  </Suspense>
                </RequireStaff>
              </RequireAuth>
            }
          />
          <Route
            path="/admin/quizzes/:quizId/analytics"
            element={
              <RequireAuth>
                <RequireStaff>
                  <Suspense fallback={<LoadingScreen />}>
                    <QuizAnalytics />
                  </Suspense>
                </RequireStaff>
              </RequireAuth>
            }
          />
          <Route
            path="/admin/banks/:bankId"
            element={
              <RequireAuth>
                <RequireStaff>
                  <Suspense fallback={<LoadingScreen />}>
                    <BankEditor />
                  </Suspense>
                </RequireStaff>
              </RequireAuth>
            }
          />

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </FreshStart>
    </BrowserRouter>
  )
}
