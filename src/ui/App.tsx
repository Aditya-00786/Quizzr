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
import { LoadingScreen, RequireAuth } from './auth/AuthProvider.tsx'

const AdminHome = lazy(() => import('./pages/AdminHome.tsx').then((m) => ({ default: m.AdminHome })))
const CourseDetail = lazy(() =>
  import('./pages/CourseDetail.tsx').then((m) => ({ default: m.CourseDetail })),
)
const BankEditor = lazy(() =>
  import('./pages/BankEditor.tsx').then((m) => ({ default: m.BankEditor })),
)

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<SignIn />} />
        <Route path="/join/:joinCode" element={<StudentJoin />} />

        <Route
          path="/admin"
          element={
            <RequireAuth>
              <Suspense fallback={<LoadingScreen />}>
                <AdminHome />
              </Suspense>
            </RequireAuth>
          }
        />
        <Route
          path="/admin/courses/:courseId/*"
          element={
            <RequireAuth>
              <Suspense fallback={<LoadingScreen />}>
                <CourseDetail />
              </Suspense>
            </RequireAuth>
          }
        />
        <Route
          path="/admin/banks/:bankId"
          element={
            <RequireAuth>
              <Suspense fallback={<LoadingScreen />}>
                <BankEditor />
              </Suspense>
            </RequireAuth>
          }
        />

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  )
}
