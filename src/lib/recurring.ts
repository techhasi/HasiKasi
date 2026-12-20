import { db, uid, type Recurring, type RecurringKind } from '../db/db'
import { todayISO, addDaysISO } from './dates'
import { fxOf, rateOf } from './money'

function iso(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

/** Advance a due date by the interval, keeping dayOfMonth clamped to month length. */
export function advanceDue(current: string, dayOfMonth: number, intervalMonths: number): string {
  const [y, m] = current.split('-').map(Number)
  const monthIndex = m - 1 + intervalMonths
  const year = y + Math.floor(monthIndex / 12)
  const month = monthIndex % 12
  const lastDay = new Date(year, month + 1, 0).getDate()
  return iso(year, month + 1, Math.min(dayOfMonth, lastDay))
}

/** Next due date after `current` for a schedule (day-based or month-based). */
export function advanceSchedule(r: Pick<Recurring, 'nextDue' | 'dayOfMonth' | 'intervalMonths' | 'everyDays'>, from = r.nextDue): string {
  return r.everyDays ? addDaysISO(from, r.everyDays) : advanceDue(from, r.dayOfMonth, r.intervalMonths)
}

/** Human label for a schedule: "Monthly", "Every 2 weeks", "Yearly"… */
export function scheduleLabel(r: Pick<Recurring, 'intervalMonths' | 'everyDays'>): string {
  const d = r.everyDays
  if (d) return d === 1 ? 'Daily' : d === 7 ? 'Weekly' : d === 14 ? 'Every 2 weeks' : d % 7 === 0 ? `Every ${d / 7} weeks` : `Every ${d} days`
  const m = r.intervalMonths
  return m === 1 ? 'Monthly' : m === 3 ? 'Quarterly' : m === 6 ? 'Every 6 months' : m === 12 ? 'Yearly' : `Every ${m} months`
}

/** Cost of one occurrence spread per month (minor units of its currency). */
export function monthlyEquivalent(r: Pick<Recurring, 'amountMinor' | 'intervalMonths' | 'everyDays'>): number {
  if (r.everyDays) return Math.round((r.amountMinor * 365.25) / 12 / r.everyDays)
  return Math.round(r.amountMinor / Math.max(1, r.intervalMonths))
}

export const isActive = (r: Recurring) => r.active !== false && !(r.kind === 'loan' && r.principalMinor != null && (r.paidMinor ?? 0) >= r.principalMinor)

/** Is money going out (true) or coming in? */
export const isOutflow = (k: RecurringKind) => k !== 'income'

/** Every occurrence date of `r` from its next due date up to `to` (inclusive), max 400. */
export function occurrences(r: Recurring, to: string): string[] {
  const out: string[] = []
  let d = r.nextDue
  while (d <= to && out.length < 400) {
    out.push(d)
    d = advanceSchedule(r, d)
  }
  return out
}

/** First due date on/after today for a given day of month. */
export function firstDue(dayOfMonth: number): string {
  const now = new Date()
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()
  const candidate = iso(now.getFullYear(), now.getMonth() + 1, Math.min(dayOfMonth, lastDay))
  return candidate >= todayISO() ? candidate : advanceDue(candidate, dayOfMonth, 1)
}

/** Log the due occurrence as a transaction and advance the schedule. */
export async function logRecurring(r: Recurring): Promise<void> {
  // Read settings outside the transaction: it is scoped to txns + recurring only
  const settings = await db.settings.get('app')
  await db.transaction('rw', [db.txns, db.recurring], async () => {
    const rate = r.currency === 'LKR' ? undefined : (rateOf(r.currency, fxOf(settings)) ?? undefined)
    await db.txns.add({
      id: uid(),
      type: r.kind === 'income' ? 'income' : 'expense',
      amountMinor: r.amountMinor,
      currency: r.currency,
      categoryId: r.categoryId,
      accountId: r.accountId,
      date: r.nextDue <= todayISO() ? r.nextDue : todayISO(),
      note: r.note ? `${r.name} · ${r.note}` : r.name,
      merchant: r.name,
      recurringId: r.id,
      fxRate: rate,
      createdAt: Date.now()
    })
    const patch: Partial<Recurring> = { nextDue: advanceSchedule(r) }
    if (r.kind === 'loan') patch.paidMinor = (r.paidMinor ?? 0) + r.amountMinor
    await db.recurring.update(r.id, patch)
  })
}

/** Skip this occurrence without logging a transaction. */
export async function skipRecurring(r: Recurring): Promise<void> {
  await db.recurring.update(r.id, { nextDue: advanceSchedule(r) })
}

export function loanRemaining(r: Recurring): number {
  return Math.max(0, (r.principalMinor ?? 0) - (r.paidMinor ?? 0))
}

/** Sum of outstanding loan balances per account (e.g. installment plans on a card). */
export function loanRemainingByAccount(recs: Recurring[]): Map<string, number> {
  const map = new Map<string, number>()
  for (const r of recs) {
    if (r.kind !== 'loan') continue
    map.set(r.accountId, (map.get(r.accountId) ?? 0) + loanRemaining(r))
  }
  return map
}

/** This month's installment total per account, capped at each loan's remaining. */
export function loanInstallmentByAccount(recs: Recurring[]): Map<string, number> {
  const map = new Map<string, number>()
  for (const r of recs) {
    if (r.kind !== 'loan') continue
    const inst = Math.min(r.amountMinor, loanRemaining(r))
    if (inst > 0) map.set(r.accountId, (map.get(r.accountId) ?? 0) + inst)
  }
  return map
}

/**
 * When a credit card bill is paid, advance every installment loan on that card:
 * one installment is now paid, so its remaining drops and its schedule rolls on.
 */
export async function payCardAdvanceLoans(accountId: string): Promise<void> {
  const loans = (await db.recurring.toArray()).filter(
    r => r.kind === 'loan' && r.accountId === accountId && loanRemaining(r) > 0
  )
  for (const r of loans) {
    const inst = Math.min(r.amountMinor, loanRemaining(r))
    await db.recurring.update(r.id, {
      paidMinor: (r.paidMinor ?? 0) + inst,
      nextDue: advanceSchedule(r)
    })
  }
}

/** Settle a loan's full remaining amount early as a single expense. */
export async function payOffLoan(r: Recurring): Promise<void> {
  const remaining = loanRemaining(r)
  if (remaining <= 0) return
  const settings = await db.settings.get('app')
  const rate = r.currency === 'LKR' ? undefined : (rateOf(r.currency, fxOf(settings)) ?? undefined)
  await db.transaction('rw', [db.txns, db.recurring], async () => {
    await db.txns.add({
      id: uid(),
      type: 'expense',
      amountMinor: remaining,
      currency: r.currency,
      categoryId: r.categoryId,
      accountId: r.accountId,
      date: todayISO(),
      note: `${r.name} · full settlement`,
      merchant: r.name,
      recurringId: r.id,
      fxRate: rate,
      createdAt: Date.now()
    })
    await db.recurring.update(r.id, { paidMinor: r.principalMinor })
  })
}
