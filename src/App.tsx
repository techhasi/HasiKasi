import { lazy, Suspense, useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, initDb, getSettings, DEFAULT_SETTINGS } from './db/db'
import { autoBackup } from './lib/cloudBackup'
import { ensureCategoryOrder, repairOrphans } from './lib/categories'
import { FinanceProvider } from './lib/data'
import { useRoute, go, type Route } from './lib/route'
import { SheetHost, openAdd } from './lib/sheets'
import { ToastHost, ConfirmHost } from './ui/feedback'
import Icon, { type IconName } from './ui/Icon'
import LockScreen from './components/LockScreen'
import Home from './screens/Home'
import Onboarding from './components/Onboarding'

// Home loads with the app; other sections load on first visit
const Activity = lazy(() => import('./screens/Activity'))
const Plan = lazy(() => import('./screens/Plan'))
const Wealth = lazy(() => import('./screens/Wealth'))
const Insights = lazy(() => import('./screens/Insights'))
const CalendarScreen = lazy(() => import('./screens/Calendar'))
const Tasks = lazy(() => import('./screens/Tasks'))
const SettingsScreen = lazy(() => import('./screens/Settings'))

const NAV: { id: Route; label: string; icon: IconName; mobile?: boolean }[] = [
  { id: 'home', label: 'Home', icon: 'home', mobile: true },
  { id: 'activity', label: 'Activity', icon: 'activity', mobile: true },
  { id: 'plan', label: 'Plan', icon: 'target', mobile: true },
  { id: 'wealth', label: 'Wealth', icon: 'wallet', mobile: true },
  { id: 'insights', label: 'Insights', icon: 'bars' },
  { id: 'calendar', label: 'Calendar', icon: 'calendar' },
  { id: 'tasks', label: 'Tasks', icon: 'tasks' },
  { id: 'settings', label: 'Settings', icon: 'settings' }
]

export default function App() {
  const [ready, setReady] = useState(false)
  const [taskAddOpen, setTaskAddOpen] = useState(false)
  const [locked, setLocked] = useState(false)
  const [lockCredentialId, setLockCredentialId] = useState<string | null>(null)
  const { route, sub } = useRoute()

  useEffect(() => {
    initDb().then(async () => {
      ensureCategoryOrder().then(repairOrphans).catch(e => console.warn('category repair failed:', e))
      // Decide the lock state before first paint so content never flashes
      const s = await getSettings()
      if (s.lockEnabled && s.lockCredentialId) {
        setLockCredentialId(s.lockCredentialId)
        setLocked(true)
      }
      setReady(true)
      // Daily/cycle cloud backup, silently in the background
      autoBackup().catch(e => console.warn('cloud backup failed:', e instanceof Error ? e.message : 'error'))
    })
  }, [])

  // Re-lock after the app has been in the background longer than the chosen timeout
  useEffect(() => {
    let hiddenAt = 0
    const onVisibility = async () => {
      if (document.hidden) {
        hiddenAt = Date.now()
        return
      }
      const s = await getSettings()
      if (hiddenAt && Date.now() - hiddenAt > (s.lockAfterMs ?? 60_000) && s.lockEnabled && s.lockCredentialId) {
        setLockCredentialId(s.lockCredentialId)
        setLocked(true)
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  const settings = useLiveQuery(() => db.settings.get('app'), [], DEFAULT_SETTINGS)

  // Theme + accent
  useEffect(() => {
    if (!settings) return
    const root = document.documentElement
    root.dataset.accent = settings.accent ?? 'indigo'
    const apply = (dark: boolean) => {
      root.classList.toggle('dark', dark)
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#0a0b0e' : '#f5f6f8')
    }
    if (settings.theme === 'system') {
      const mq = window.matchMedia('(prefers-color-scheme: dark)')
      apply(mq.matches)
      const fn = (e: MediaQueryListEvent) => apply(e.matches)
      mq.addEventListener('change', fn)
      return () => mq.removeEventListener('change', fn)
    }
    apply(settings.theme === 'dark')
  }, [settings?.theme, settings?.accent, settings])

  // Keyboard shortcuts (desktop): N new, / search, 1–8 sections
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (e.metaKey || e.ctrlKey || e.altKey || el.closest('input, textarea, select, [contenteditable]') || document.querySelector('[data-sheet]')) return
      if (e.key === 'n') {
        e.preventDefault()
        if (route === 'tasks') setTaskAddOpen(true)
        else openAdd()
      } else if (e.key === '/') {
        e.preventDefault()
        go('activity', 'search')
      } else if (/^[1-8]$/.test(e.key)) {
        go(NAV[Number(e.key) - 1].id)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [route])

  if (!ready) return null

  if (locked && lockCredentialId) {
    return <LockScreen credentialId={lockCredentialId} onUnlock={() => setLocked(false)} />
  }

  const add = () => (route === 'tasks' ? setTaskAddOpen(true) : openAdd())

  return (
    <FinanceProvider>
      <div className="min-h-dvh md:flex">
        {/* Sidebar (tablet/desktop) */}
        <aside className="no-print sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-slate-200/70 bg-white/60 px-3 py-5 backdrop-blur dark:border-white/5 dark:bg-slate-950/60 md:flex">
          <div className="mb-6 flex items-center gap-2.5 px-2">
            <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" className="h-8 w-8 rounded-lg" />
            <span className="text-base font-bold tracking-tight">HasiKasi</span>
          </div>
          <button
            onClick={add}
            className="mb-5 flex h-10 items-center justify-center gap-2 rounded-xl bg-accent-600 text-sm font-semibold text-white hover:bg-accent-500"
          >
            <Icon name="plus" size={18} /> {route === 'tasks' ? 'New task' : 'New transaction'}
            <kbd className="ml-1 rounded bg-white/20 px-1.5 text-[10px] font-medium">N</kbd>
          </button>
          <nav className="flex flex-1 flex-col gap-0.5" aria-label="Main">
            {NAV.map((n, i) => (
              <a
                key={n.id}
                href={`#/${n.id}`}
                aria-current={route === n.id ? 'page' : undefined}
                className={`group flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium ${
                  route === n.id
                    ? 'bg-accent-500/10 text-accent-700 dark:text-accent-300'
                    : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800/70'
                } ${n.id === 'settings' ? 'mt-auto' : ''}`}
              >
                <Icon name={n.icon} size={19} />
                <span className="flex-1">{n.label}</span>
                <kbd className="hidden text-[10px] text-slate-400 group-hover:inline">{i + 1}</kbd>
              </a>
            ))}
          </nav>
        </aside>

        <main key={route} className="pt-safe animate-tab mx-auto w-full max-w-lg flex-1 px-4 pb-32 pt-5 md:max-w-5xl md:px-8 md:pb-12 md:pt-8">
          <Suspense fallback={<div className="skeleton h-40" />}>
          {route === 'home' && <Home />}
          {route === 'activity' && <Activity sub={sub} />}
          {route === 'plan' && <Plan sub={sub} />}
          {route === 'wealth' && <Wealth sub={sub} />}
          {route === 'insights' && <Insights />}
          {route === 'calendar' && <CalendarScreen />}
          {route === 'tasks' && <Tasks addOpen={taskAddOpen} onAddClose={() => setTaskAddOpen(false)} />}
          {route === 'settings' && <SettingsScreen />}
          </Suspense>
        </main>

        {/* Bottom bar (phones) */}
        <nav className="no-print fixed bottom-0 left-1/2 z-30 w-full max-w-lg -translate-x-1/2 pb-safe md:hidden" aria-label="Main">
          <div className="mx-3 mb-1 flex items-center justify-between rounded-[22px] border border-slate-200/70 bg-white/85 px-1.5 py-1.5 shadow-lg shadow-slate-900/5 backdrop-blur-xl dark:border-white/10 dark:bg-slate-900/85">
            {NAV.filter(n => n.mobile).slice(0, 2).map(n => (
              <TabButton key={n.id} item={n} active={route === n.id} />
            ))}
            <button
              onClick={add}
              aria-label={route === 'tasks' ? 'Add task' : 'Add transaction'}
              className="mx-1 flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-accent-600 text-white shadow-md shadow-accent-600/30 active:scale-95"
            >
              <Icon name="plus" size={24} strokeWidth={2.25} />
            </button>
            {NAV.filter(n => n.mobile).slice(2).map(n => (
              <TabButton key={n.id} item={n} active={route === n.id} />
            ))}
          </div>
        </nav>
      </div>

      <SheetHost />
      <ToastHost />
      <ConfirmHost />
      {settings && !settings.onboarded && <Onboarding />}
    </FinanceProvider>
  )
}

function TabButton({ item, active }: { item: { id: Route; label: string; icon: IconName }; active: boolean }) {
  return (
    <a
      href={`#/${item.id}`}
      aria-current={active ? 'page' : undefined}
      className={`flex flex-1 flex-col items-center gap-0.5 rounded-2xl py-1.5 ${active ? 'text-accent-600 dark:text-accent-400' : 'text-slate-400 dark:text-slate-500'}`}
    >
      <Icon name={item.icon} size={22} strokeWidth={active ? 2.1 : 1.75} />
      <span className="text-[10px] font-semibold">{item.label}</span>
    </a>
  )
}
