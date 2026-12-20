import { useEffect, useState } from 'react'

export type Route = 'home' | 'activity' | 'plan' | 'wealth' | 'insights' | 'calendar' | 'tasks' | 'settings'
export const ROUTES: Route[] = ['home', 'activity', 'plan', 'wealth', 'insights', 'calendar', 'tasks', 'settings']

/** Hash route like "#/plan/goals" → { route: 'plan', sub: 'goals' }. Browser back/forward works. */
export function parseHash(hash = location.hash): { route: Route; sub?: string } {
  const [r, sub] = hash.replace(/^#\/?/, '').split('/')
  return { route: (ROUTES as string[]).includes(r) ? (r as Route) : 'home', sub: sub || undefined }
}

export function go(route: Route, sub?: string) {
  const next = `#/${route}${sub ? `/${sub}` : ''}`
  if (location.hash !== next) location.hash = next
}

export function useRoute() {
  const [state, setState] = useState(parseHash)
  useEffect(() => {
    const on = () => {
      setState(parseHash())
      window.scrollTo({ top: 0 })
    }
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return state
}
