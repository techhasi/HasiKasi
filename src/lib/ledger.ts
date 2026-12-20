/**
 * The single source of truth for what a transaction "counts as".
 *
 * Every screen that shows spending, earning, budgets, category breakdowns or
 * insights goes through these functions, so the rules can't drift apart:
 *
 *  • transfers move money between my own accounts → never income or spending
 *  • adjustments and friend repayments fix balances → never income or spending
 *  • a shared expense counts only my share (ownShareMinor)
 *  • a refund is income-type money that REDUCES its expense category's spending
 *  • a split spreads one transaction over several categories
 *  • foreign amounts convert at the rate stored on the txn, else today's rate
 *
 * Account balances are separate (lib/balances.ts): they always use full amounts.
 */
import type { Category, CategoryKind, Period, Txn } from '../db/db'
import { allocate, spendMinor, txnToLKR, type Fx } from './money'

export interface Part {
  categoryId: string
  kind: CategoryKind
  /** LKR minor units; negative for refunds (they reduce spending) */
  minor: number
}

/** Does this txn count toward income/spending at all? */
export function isCounted(t: Txn): boolean {
  return t.type !== 'transfer' && !t.adjustment
}

/** How a txn breaks down into category amounts (LKR minor). Empty for transfers and adjustments. */
export function partsOf(t: Txn, fx: Fx): Part[] {
  if (!isCounted(t)) return []
  if (t.type === 'income' && t.refund) {
    return [{ categoryId: t.categoryId, kind: 'expense', minor: -txnToLKR(t, t.amountMinor, fx) }]
  }
  const kind: CategoryKind = t.type === 'expense' ? 'expense' : 'income'
  const counted = txnToLKR(t, spendMinor(t), fx)
  const splits = t.splits?.filter(s => s.amountMinor > 0) ?? []
  if (splits.length < 2) return [{ categoryId: t.categoryId, kind, minor: counted }]
  // Scale each split by my share, keeping the total exact to the cent
  const sign = counted < 0 ? -1 : 1
  const amounts = allocate(Math.abs(counted), splits.map(s => s.amountMinor))
  return splits.map((s, i) => ({ categoryId: s.categoryId, kind, minor: sign * amounts[i] }))
}

export interface Totals {
  /** money spent (my share, minus refunds), LKR minor */
  spendingMinor: number
  /** money earned, LKR minor */
  earningMinor: number
  /** earning − spending */
  netMinor: number
  /** (earning − spending) / earning, percent, null with no income */
  savingsRate: number | null
}

export function totalsOf(txns: Txn[], fx: Fx): Totals {
  let spending = 0
  let earning = 0
  for (const t of txns) {
    for (const p of partsOf(t, fx)) {
      if (p.kind === 'expense') spending += p.minor
      else earning += p.minor
    }
  }
  return {
    spendingMinor: spending,
    earningMinor: earning,
    netMinor: earning - spending,
    savingsRate: earning > 0 ? Math.round(((earning - spending) / earning) * 1000) / 10 : null
  }
}

/** Per-category totals (LKR minor) for one kind. */
export function byCategory(txns: Txn[], kind: CategoryKind, fx: Fx): Map<string, number> {
  const map = new Map<string, number>()
  for (const t of txns) for (const p of partsOf(t, fx)) if (p.kind === kind) map.set(p.categoryId, (map.get(p.categoryId) ?? 0) + p.minor)
  return map
}

/** Txns dated within [from, to] inclusive (ISO dates; `to` null = open-ended). */
export function inRange(txns: Txn[], from: string, to: string | null): Txn[] {
  return txns.filter(t => t.date >= from && (to === null || t.date <= to))
}

export function inPeriod(txns: Txn[], p: Pick<Period, 'startDate' | 'endDate'>): Txn[] {
  return inRange(txns, p.startDate, p.endDate)
}

// ── Budgets ──

export interface BudgetLine {
  cat: Category
  /** this period's budget, LKR minor */
  budgetMinor: number
  /** unspent (+) or overspent (−) carried in from earlier periods when rollover is on */
  carryMinor: number
  /** budget + carry */
  availableMinor: number
  spentMinor: number
  /** available − spent */
  remainingMinor: number
  /** spent / available (0 when nothing available) */
  usage: number
}

/**
 * Budget status for every budgeted expense category in `periods[idx]`.
 * Rollover chains through every earlier period that started on/after `rolloverSince`.
 */
export function budgetLines(
  categories: Category[],
  txns: Txn[],
  periods: Pick<Period, 'startDate' | 'endDate'>[],
  idx: number,
  fx: Fx
): BudgetLine[] {
  const p = periods[idx]
  if (!p) return []
  const spentIn = (per: Pick<Period, 'startDate' | 'endDate'>) => byCategory(inPeriod(txns, per), 'expense', fx)
  const current = spentIn(p)
  const earlier = periods.slice(0, idx)
  const cache = new Map<number, Map<string, number>>()
  return categories
    .filter(c => c.kind === 'expense' && c.budgetMinor != null && c.budgetMinor > 0)
    .map(cat => {
      let carry = 0
      if (cat.rollover) {
        earlier.forEach((per, i) => {
          if (cat.rolloverSince && per.startDate < cat.rolloverSince) return
          if (!cache.has(i)) cache.set(i, spentIn(per))
          carry += cat.budgetMinor! - (cache.get(i)!.get(cat.id) ?? 0)
        })
      }
      const available = cat.budgetMinor! + carry
      const spent = current.get(cat.id) ?? 0
      return {
        cat,
        budgetMinor: cat.budgetMinor!,
        carryMinor: carry,
        availableMinor: available,
        spentMinor: spent,
        remainingMinor: available - spent,
        usage: available > 0 ? spent / available : spent > 0 ? Infinity : 0
      }
    })
}

// ── Cycle timing ──

export const dayNum = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return Date.UTC(y, m - 1, d) / 86_400_000
}

/** Typical length (days) of completed salary cycles; 30 until there is history. */
export function typicalCycleDays(periods: Pick<Period, 'startDate' | 'endDate'>[]): number {
  const done = periods.filter(p => p.endDate !== null)
  if (!done.length) return 30
  return Math.round(done.reduce((s, p) => s + dayNum(p.endDate!) - dayNum(p.startDate) + 1, 0) / done.length)
}

export interface CycleClock {
  /** 1-based day of the cycle */
  day: number
  /** expected total length */
  length: number
  /** days left including today (≥ 0); 0 for closed cycles */
  daysLeft: number
  /** 0..1 through the cycle */
  elapsed: number
  /** expected end date (ISO) for open cycles, actual end for closed */
  expectedEnd: string
}

export function cycleClock(p: Pick<Period, 'startDate' | 'endDate'>, periods: Pick<Period, 'startDate' | 'endDate'>[], today: string): CycleClock {
  const start = dayNum(p.startDate)
  if (p.endDate) {
    const len = dayNum(p.endDate) - start + 1
    return { day: len, length: len, daysLeft: 0, elapsed: 1, expectedEnd: p.endDate }
  }
  const len = Math.max(1, typicalCycleDays(periods))
  const day = Math.max(1, dayNum(today) - start + 1)
  const length = Math.max(len, day)
  const end = new Date((start + length - 1) * 86_400_000)
  const expectedEnd = end.toISOString().slice(0, 10)
  return { day, length, daysLeft: Math.max(0, length - day + 1), elapsed: Math.min(1, day / length), expectedEnd }
}

/** Straight-line projection of a cycle-to-date amount to the full cycle; null when too early to tell. */
export function project(amountMinor: number, clock: CycleClock): number | null {
  if (clock.elapsed >= 1) return amountMinor
  if (clock.elapsed < 0.15) return null
  return Math.round(amountMinor / clock.elapsed)
}

// ── Merchants, tags, recency ──

/** Display name of who was paid: merchant field, else the note. */
export function payeeOf(t: Txn): string {
  return (t.merchant ?? '').trim() || t.note.trim()
}

/** Top payees by counted spending in LKR minor. */
export function topMerchants(txns: Txn[], fx: Fx, limit = 8): { name: string; minor: number; count: number }[] {
  const map = new Map<string, { name: string; minor: number; count: number }>()
  for (const t of txns) {
    if (t.type !== 'expense' || !isCounted(t)) continue
    const name = payeeOf(t)
    if (!name) continue
    const key = name.toLowerCase()
    const e = map.get(key) ?? { name, minor: 0, count: 0 }
    e.minor += txnToLKR(t, spendMinor(t), fx)
    e.count += 1
    map.set(key, e)
  }
  return [...map.values()].sort((a, b) => b.minor - a.minor).slice(0, limit)
}

/** Category ids most recently used for a kind, newest first. */
export function recentCategories(txns: Txn[], kind: CategoryKind, limit = 4): string[] {
  const seen: string[] = []
  const sorted = [...txns].sort((a, b) => b.createdAt - a.createdAt)
  for (const t of sorted) {
    if (t.type !== kind || t.refund || !t.categoryId || seen.includes(t.categoryId)) continue
    seen.push(t.categoryId)
    if (seen.length >= limit) break
  }
  return seen
}

export function allTags(txns: Txn[]): string[] {
  const set = new Set<string>()
  for (const t of txns) for (const tag of t.tags ?? []) set.add(tag)
  return [...set].sort()
}

/** Unusually large expenses: ≥ factor × the category's average expense (needs ≥ 3 earlier samples). */
export function unusualExpenses(current: Txn[], history: Txn[], fx: Fx, factor = 2.5): { txn: Txn; minor: number; typicalMinor: number }[] {
  const samples = new Map<string, number[]>()
  for (const t of history) {
    if (t.type !== 'expense' || !isCounted(t)) continue
    const arr = samples.get(t.categoryId) ?? []
    arr.push(txnToLKR(t, spendMinor(t), fx))
    samples.set(t.categoryId, arr)
  }
  return current
    .filter(t => t.type === 'expense' && isCounted(t))
    .map(t => {
      const h = samples.get(t.categoryId) ?? []
      const typical = h.length >= 3 ? h.reduce((s, x) => s + x, 0) / h.length : 0
      return { txn: t, minor: txnToLKR(t, spendMinor(t), fx), typicalMinor: Math.round(typical) }
    })
    .filter(x => x.typicalMinor > 0 && x.minor >= x.typicalMinor * factor)
    .sort((a, b) => b.minor - a.minor)
}

// ── Calendar months (for reports that ignore salary cycles) ──

/** "YYYY-MM" for an ISO date. */
export const monthOf = (iso: string) => iso.slice(0, 7)

export function monthRange(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number)
  const last = new Date(y, m, 0).getDate()
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` }
}

export function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(y, m - 1 + n, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

/** Income/spending per calendar month for the `count` months ending at `last`. */
export function monthlySeries(txns: Txn[], last: string, count: number, fx: Fx) {
  const months = Array.from({ length: count }, (_, i) => addMonths(last, i - count + 1))
  const buckets = new Map(months.map(m => [m, [] as Txn[]]))
  for (const t of txns) buckets.get(monthOf(t.date))?.push(t)
  return months.map(m => ({ month: m, ...totalsOf(buckets.get(m)!, fx) }))
}
