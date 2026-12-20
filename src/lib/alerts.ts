import type { Settings, Txn } from '../db/db'
import type { FinanceData } from './data'
import { budgetLines, cycleClock, inPeriod, unusualExpenses } from './ledger'
import { isActive } from './recurring'
import { computeBalances } from './balances'
import { goalView } from './goals'
import { daysUntil, friendlyDate, todayISO } from './dates'
import { fmt } from './money'
import type { IconName } from '../ui/Icon'

export interface Alert {
  id: string
  tone: 'neg' | 'warn' | 'info'
  icon: IconName
  title: string
  body: string
  /** where tapping goes */
  to?: { route: 'plan' | 'wealth' | 'activity' | 'insights'; sub?: string }
}

const on = (s: Settings, k: keyof NonNullable<Settings['alerts']>) => s.alerts?.[k] !== false

/** Everything worth a nudge right now, most urgent first. Computed on device from real records only. */
export function computeAlerts(d: FinanceData, today = todayISO()): Alert[] {
  const out: Alert[] = []
  const { settings, fx } = d

  if (on(settings, 'bills')) {
    for (const r of d.recurring) {
      if (!isActive(r) || r.kind === 'income') continue
      const days = daysUntil(r.nextDue)
      if (days > 3) continue
      out.push({
        id: `bill-${r.id}`,
        tone: days < 0 ? 'neg' : 'warn',
        icon: 'receipt',
        title: days < 0 ? `${r.name} is overdue` : days === 0 ? `${r.name} is due today` : `${r.name} due ${days === 1 ? 'tomorrow' : `in ${days} days`}`,
        body: `${fmt(r.amountMinor, r.currency, { compactCents: true })} · ${friendlyDate(r.nextDue)}`,
        to: { route: 'plan', sub: 'bills' }
      })
    }
  }

  const idx = d.periods.length - 1
  const period = d.periods[idx]
  if (period && on(settings, 'budgets')) {
    for (const b of budgetLines(d.categories, d.txns, d.periods, idx, fx)) {
      if (b.usage < 0.85) continue
      out.push({
        id: `budget-${b.cat.id}`,
        tone: b.usage > 1 ? 'neg' : 'warn',
        icon: 'target',
        title: b.usage > 1 ? `${b.cat.name} is over budget` : `${b.cat.name} budget ${Math.round(b.usage * 100)}% used`,
        body:
          b.usage > 1
            ? `${fmt(-b.remainingMinor, 'LKR', { compactCents: true })} over this cycle`
            : `${fmt(b.remainingMinor, 'LKR', { compactCents: true })} left for ${cycleClock(period, d.periods, today).daysLeft} days`,
        to: { route: 'plan', sub: 'budgets' }
      })
    }
  }

  if (period && on(settings, 'unusual')) {
    const cur = inPeriod(d.txns, period).filter(t => t.date >= addDays(today, -7))
    const hist: Txn[] = d.txns.filter(t => t.date < period.startDate)
    for (const u of unusualExpenses(cur, hist, fx).slice(0, 2)) {
      out.push({
        id: `unusual-${u.txn.id}`,
        tone: 'info',
        icon: 'alert',
        title: `Unusually large ${d.catById.get(u.txn.categoryId)?.name ?? ''} expense`.replace('  ', ' '),
        body: `${fmt(u.minor, 'LKR', { compactCents: true })} vs a typical ${fmt(u.typicalMinor, 'LKR', { compactCents: true })}`,
        to: { route: 'activity' }
      })
    }
  }

  if (on(settings, 'lowBalance')) {
    const bal = computeBalances(d.accounts, d.txns, fx)
    for (const a of d.accounts) {
      if (a.archived || a.type === 'credit') continue
      const v = bal.get(a.id) ?? 0
      if (v < 0)
        out.push({ id: `low-${a.id}`, tone: 'neg', icon: 'wallet', title: `${a.name} is below zero`, body: fmt(v, a.currency ?? 'LKR', { compactCents: true }), to: { route: 'wealth' } })
    }
  }

  if (on(settings, 'goals')) {
    for (const g of d.goals) {
      if (g.archived || !g.targetDate) continue
      const v = goalView(g, d.goalEntries, today)
      if (v.done || v.monthlyNeededMinor == null) continue
      const left = daysUntil(g.targetDate)
      if (left < 0) {
        out.push({ id: `goal-${g.id}`, tone: 'warn', icon: 'piggy', title: `${g.name} passed its target date`, body: `${fmt(v.remainingMinor, 'LKR', { compactCents: true })} still to go`, to: { route: 'plan', sub: 'goals' } })
      } else if (v.pace < v.monthlyNeededMinor * 0.8 && left < 365) {
        out.push({
          id: `goal-${g.id}`,
          tone: 'info',
          icon: 'piggy',
          title: `${g.name} is behind pace`,
          body: `Needs ${fmt(v.monthlyNeededMinor, 'LKR', { compactCents: true })}/month, recent pace ${fmt(v.pace, 'LKR', { compactCents: true })}`,
          to: { route: 'plan', sub: 'goals' }
        })
      }
    }
  }

  const rank = { neg: 0, warn: 1, info: 2 }
  return out.sort((a, b) => rank[a.tone] - rank[b.tone])
}

function addDays(iso: string, n: number) {
  const [y, m, d] = iso.split('-').map(Number)
  const dt = new Date(y, m - 1, d + n)
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`
}

/**
 * Optional system notification for urgent alerts while the app is open/opened.
 * iOS web apps cannot schedule notifications without a push server, so this only
 * fires on launch; it is shown at most once per alert per day.
 */
export function notifyUrgent(alerts: Alert[]) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return
  const key = `notified-${todayISO()}`
  let seen: string[] = []
  try {
    seen = JSON.parse(localStorage.getItem(key) ?? '[]')
  } catch {
    /* ignore */
  }
  for (const a of alerts.filter(a => a.tone !== 'info').slice(0, 3)) {
    if (seen.includes(a.id)) continue
    try {
      // no amounts: notifications can show on a locked screen
      new Notification('HasiKasi', { body: a.title, tag: a.id })
    } catch {
      /* some browsers only allow notifications from a service worker */
    }
    seen.push(a.id)
  }
  try {
    localStorage.setItem(key, JSON.stringify(seen))
  } catch {
    /* ignore */
  }
}
