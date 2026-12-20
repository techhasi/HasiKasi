import { useEffect, useState, type ReactNode } from 'react'
import Icon from './Icon'

/* ── Toasts ─────────────────────────────────────────────── */

type ToastTone = 'success' | 'error' | 'info'
interface Toast {
  id: number
  text: string
  tone: ToastTone
  action?: { label: string; run: () => void }
}

let nextId = 1
const listeners = new Set<(t: Toast[]) => void>()
let toasts: Toast[] = []
const emit = () => listeners.forEach(l => l(toasts))

/** Show a short message. Pass an action for "Undo"-style follow-ups. */
export function toast(text: string, opts: { tone?: ToastTone; action?: Toast['action']; ms?: number } = {}) {
  const t: Toast = { id: nextId++, text, tone: opts.tone ?? 'success', action: opts.action }
  toasts = [...toasts.slice(-2), t]
  emit()
  setTimeout(() => dismiss(t.id), opts.ms ?? (opts.action ? 6000 : 3200))
}
function dismiss(id: number) {
  toasts = toasts.filter(t => t.id !== id)
  emit()
}

export function ToastHost() {
  const [list, setList] = useState<Toast[]>(toasts)
  useEffect(() => {
    listeners.add(setList)
    return () => void listeners.delete(setList)
  }, [])
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-28 z-[60] flex flex-col items-center gap-2 px-4 md:bottom-6" role="status" aria-live="polite">
      {list.map(t => (
        <div
          key={t.id}
          className="animate-toast pointer-events-auto flex max-w-sm items-center gap-3 rounded-2xl bg-slate-900 px-4 py-3 text-sm text-white shadow-xl ring-1 ring-white/10 dark:bg-slate-800"
        >
          <Icon
            name={t.tone === 'error' ? 'alert' : t.tone === 'info' ? 'info' : 'check'}
            size={18}
            className={t.tone === 'error' ? 'text-rose-400' : t.tone === 'info' ? 'text-sky-300' : 'text-emerald-400'}
          />
          <span className="flex-1">{t.text}</span>
          {t.action && (
            <button
              onClick={() => {
                t.action!.run()
                dismiss(t.id)
              }}
              className="rounded-lg px-2 py-1 text-xs font-semibold text-accent-300 hover:bg-white/10"
            >
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  )
}

/* ── Confirm dialog ─────────────────────────────────────── */

interface ConfirmReq {
  title: string
  body?: ReactNode
  confirmLabel?: string
  danger?: boolean
  resolve: (ok: boolean) => void
}
let confirmListener: ((r: ConfirmReq | null) => void) | null = null

/** Ask before a destructive or important action. Resolves true when confirmed. */
export function confirmDialog(opts: Omit<ConfirmReq, 'resolve'>): Promise<boolean> {
  return new Promise(resolve => {
    if (!confirmListener) return resolve(window.confirm(opts.title))
    confirmListener({ ...opts, resolve })
  })
}

export function ConfirmHost() {
  const [req, setReq] = useState<ConfirmReq | null>(null)
  useEffect(() => {
    confirmListener = setReq
    return () => {
      confirmListener = null
    }
  }, [])
  useEffect(() => {
    if (!req) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close(false)
      if (e.key === 'Enter') close(true)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })
  if (!req) return null
  function close(ok: boolean) {
    req!.resolve(ok)
    setReq(null)
  }
  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center p-4 sm:items-center" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title">
      <div className="animate-fade-in absolute inset-0 bg-slate-950/50 backdrop-blur-sm" onClick={() => close(false)} />
      <div className="animate-toast relative w-full max-w-sm rounded-3xl bg-white p-5 shadow-2xl ring-1 ring-black/5 dark:bg-slate-900 dark:ring-white/10">
        <h2 id="confirm-title" className="text-base font-semibold">{req.title}</h2>
        {req.body && <div className="mt-1.5 text-sm text-slate-500 dark:text-slate-400">{req.body}</div>}
        <div className="mt-5 flex gap-2">
          <button onClick={() => close(false)} className="flex-1 rounded-xl bg-slate-100 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700">
            Cancel
          </button>
          <button
            autoFocus
            onClick={() => close(true)}
            className={`flex-1 rounded-xl py-2.5 text-sm font-semibold text-white ${req.danger ? 'bg-rose-600 hover:bg-rose-500' : 'bg-accent-600 hover:bg-accent-500'}`}
          >
            {req.confirmLabel ?? 'Confirm'}
          </button>
        </div>
      </div>
    </div>
  )
}
