import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import Icon from '../ui/Icon'

/**
 * Bottom sheet on phones, centred dialog on wider screens.
 * Dismiss by tapping the backdrop, pressing Escape, the close button, or dragging
 * the grab-handle area down past the threshold (touch); releasing early springs back.
 */
export default function Sheet({ title, onClose, children, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const [dragY, setDragY] = useState(0)
  const dragging = useRef(false)
  const startY = useRef(0)
  const lastY = useRef(0)
  const lastT = useRef(0)
  const velocity = useRef(0)
  const panel = useRef<HTMLDivElement>(null)
  const titleId = useId()

  // Escape closes the top-most sheet only
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      const sheets = document.querySelectorAll('[data-sheet]')
      if (sheets[sheets.length - 1] === panel.current) {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  // Lock page scroll behind the sheet
  useEffect(() => {
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [])

  function onStart(e: React.TouchEvent) {
    dragging.current = true
    startY.current = e.touches[0].clientY
    lastY.current = e.touches[0].clientY
    lastT.current = e.timeStamp
    velocity.current = 0
  }

  function onMove(e: React.TouchEvent) {
    if (!dragging.current) return
    const y = e.touches[0].clientY
    const dt = e.timeStamp - lastT.current
    if (dt > 0) velocity.current = (y - lastY.current) / dt
    lastY.current = y
    lastT.current = e.timeStamp
    setDragY(Math.max(0, y - startY.current))
  }

  function onEnd() {
    if (!dragging.current) return
    dragging.current = false
    if (dragY > 110 || (dragY > 30 && velocity.current > 0.6)) onClose()
    else setDragY(0)
  }

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center md:items-center md:p-6">
      <div className="animate-fade-in absolute inset-0 bg-slate-950/50 backdrop-blur-[2px]" onClick={onClose} />
      <div
        ref={panel}
        data-sheet
        role="dialog"
        aria-modal="true"
        aria-labelledby={title != null ? titleId : undefined}
        className={`animate-slide-up relative z-10 flex max-h-[92dvh] w-full flex-col rounded-t-3xl bg-white shadow-2xl ring-1 ring-black/5 dark:bg-slate-900 dark:ring-white/10 md:max-h-[86dvh] md:rounded-3xl ${wide ? 'max-w-2xl' : 'max-w-lg'}`}
        style={{
          transform: dragY ? `translateY(${dragY}px)` : undefined,
          transition: dragging.current ? 'none' : 'transform 0.25s cubic-bezier(0.32, 0.72, 0, 1)'
        }}
      >
        <div onTouchStart={onStart} onTouchMove={onMove} onTouchEnd={onEnd} onTouchCancel={onEnd} className="shrink-0 cursor-grab touch-none px-5 pb-1 pt-3 md:cursor-default md:pt-5">
          <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-300 dark:bg-slate-700 md:hidden" />
          <div className="flex items-start gap-3">
            {title != null && (
              <h2 id={titleId} className="mb-2 min-w-0 flex-1 text-lg font-semibold tracking-tight">
                {title}
              </h2>
            )}
            <button
              onClick={onClose}
              aria-label="Close"
              className="-mr-2 -mt-1 ml-auto hidden h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 md:flex"
            >
              <Icon name="x" size={18} />
            </button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-safe">
          <div className="pb-6">{children}</div>
        </div>
      </div>
    </div>
  )
}
