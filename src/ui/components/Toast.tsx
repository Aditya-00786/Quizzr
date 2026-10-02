/**
 * Transient messages.
 *
 * Exists for facts that are worth stating but not worth spending layout on. The
 * case it was built for: a section that cannot be opened because it is already
 * live elsewhere. The refusal has to be visible in the row, but the explanation
 * of WHY — and which quiz — is a sentence nobody needs on screen permanently.
 *
 * Deliberately small. It does not replace Notice: anything the reader must act
 * on, or must still see after looking away, belongs inline where it cannot
 * expire. A toast is for "here is the detail you just asked for".
 *
 * The container is aria-live so a screen reader is told without moving focus,
 * and every toast is dismissible rather than only auto-expiring — six seconds is
 * not long enough to read a sentence twice.
 */

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { Icon } from './board.tsx'

const DISMISS_AFTER_MS = 6000

export type ToastTone = 'neutral' | 'warn'

interface Toast {
  id: number
  title: string
  detail?: string | undefined
  tone: ToastTone
}

interface ToastState {
  show: (toast: { title: string; detail?: string | undefined; tone?: ToastTone }) => void
}

const ToastContext = createContext<ToastState>({
  // A no-op default rather than a throw: a component rendered outside the
  // provider should lose its toast, not take the page down with it.
  show: () => undefined,
})

export function useToast(): ToastState {
  return useContext(ToastContext)
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  // A ref, not state: the id is bookkeeping, and bumping it must not schedule a
  // render of its own.
  const nextId = useRef(1)

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((t) => t.id !== id))
  }, [])

  const show = useCallback<ToastState['show']>(
    ({ title, detail, tone = 'neutral' }) => {
      const id = nextId.current++
      setToasts((current) => {
        // Replace a toast saying the same thing rather than stacking copies:
        // clicking the same chip twice should not queue two identical messages,
        // and the second click means "show me that again".
        const withoutDuplicate = current.filter((t) => t.title !== title)
        return [...withoutDuplicate, { id, title, detail, tone }]
      })
      window.setTimeout(() => dismiss(id), DISMISS_AFTER_MS)
    },
    [dismiss],
  )

  const value = useMemo(() => ({ show }), [show])

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        // top-20 rather than top-4: the admin header is h-14, and a toast at the
        // very top would sit over Sign out. Covering content for six seconds is
        // fine; covering a control the reader might be reaching for is not.
        className="pointer-events-none fixed inset-x-4 top-20 z-50 flex flex-col items-center gap-2 sm:inset-x-auto sm:right-6 sm:items-end"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={[
              // No shadow: the page is flat. A toast is a solid block of colour,
              // black for a fact, yellow for a warning.
              'pointer-events-auto flex w-full max-w-sm items-start gap-3 px-4 py-3.5',
              toast.tone === 'warn' ? 'bg-warn-fill text-ink' : 'bg-ink text-paper',
            ].join(' ')}
          >
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-bold">{toast.title}</p>
              {toast.detail && (
                <p
                  className={`mt-1 text-[13px] ${toast.tone === 'warn' ? 'text-ink' : 'text-paper/80'}`}
                >
                  {toast.detail}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismiss(toast.id)}
              aria-label="Dismiss"
              className="shrink-0 opacity-70 hover:opacity-100"
            >
              <Icon name="cross" className="text-base" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}
