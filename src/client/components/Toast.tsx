import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react'

const ToastContext = createContext<(message: string) => void>(() => {})

export const useToast = () => useContext(ToastContext)

const TOAST_VISIBLE_MS = 2400
const TOAST_EXIT_MS = 180

interface ToastItem {
  id: number
  text: string
  leaving: boolean
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const nextId = useRef(0)
  const hideTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const exitTimers = useRef<Set<ReturnType<typeof setTimeout>>>(new Set())

  const removeLater = useCallback((id: number) => {
    const timer = setTimeout(() => {
      exitTimers.current.delete(timer)
      setToasts((current) => current.filter((toast) => toast.id !== id))
    }, TOAST_EXIT_MS)
    exitTimers.current.add(timer)
  }, [])

  useEffect(
    () => () => {
      clearTimeout(hideTimer.current)
      for (const timer of exitTimers.current) clearTimeout(timer)
      exitTimers.current.clear()
    },
    [],
  )

  const show = useCallback(
    (text: string) => {
      clearTimeout(hideTimer.current)
      const id = ++nextId.current
      setToasts((current) => {
        const leaving = current.map((toast) => {
          if (!toast.leaving) removeLater(toast.id)
          return { ...toast, leaving: true }
        })
        return [...leaving, { id, text, leaving: false }]
      })
      hideTimer.current = setTimeout(() => {
        setToasts((current) => current.map((toast) => (toast.id === id ? { ...toast, leaving: true } : toast)))
        removeLater(id)
      }, TOAST_VISIBLE_MS)
    },
    [removeLater],
  )

  return (
    <ToastContext.Provider value={show}>
      {children}
      <div
        role="status"
        aria-live="polite"
        data-testid="toast"
        className="pointer-events-none fixed inset-x-0 z-[98] flex justify-center"
        style={{ bottom: 'calc(var(--player-h) + 84px)' }}
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`${toast.leaving ? 'toast-leave' : 'toast-enter'} rounded-full bg-ink px-4 py-2 text-sm font-medium text-page shadow-[0_30px_60px_-30px_rgb(0_0_0/0.6)]`}
          >
            {toast.text}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}
