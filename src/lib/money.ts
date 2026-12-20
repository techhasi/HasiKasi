import type { Currency, Settings, Txn } from '../db/db'

/** Display symbols; any other ISO code is shown as the code itself. */
export const CURRENCY_SYMBOL: Record<string, string> = {
  LKR: 'Rs',
  USD: '$',
  EUR: '€',
  GBP: '£',
  INR: '₹',
  THB: '฿',
  AUD: 'A$',
  AED: 'AED',
  SGD: 'S$',
  JPY: '¥'
}

export const symbolOf = (c: Currency) => CURRENCY_SYMBOL[c] ?? c

/**
 * Exchange rates: LKR per 1 unit of each currency. A bare number is the legacy
 * form (the USD rate only), still accepted everywhere so old call sites keep working.
 */
export type FxTable = Record<string, number>
export type Fx = number | FxTable

/** The rate table from settings: usdRate for USD plus any extra currencies. */
export function fxOf(s: Pick<Settings, 'usdRate' | 'fxRates'> | undefined): FxTable {
  return { ...(s?.fxRates ?? {}), USD: s?.usdRate ?? 300, LKR: 1 }
}

/** LKR per 1 unit of `currency`, or null when no rate is known. */
export function rateOf(currency: Currency, fx: Fx): number | null {
  if (currency === 'LKR') return 1
  if (typeof fx === 'number') return currency === 'USD' ? fx : null
  const r = fx[currency]
  return r && r > 0 ? r : null
}

/** Format minor units (cents) as a display string, e.g. 125000 LKR -> "Rs 1,250.00" */
export function fmt(minor: number, currency: Currency = 'LKR', opts?: { compactCents?: boolean }) {
  const sign = minor < 0 ? '-' : ''
  const abs = Math.abs(Math.round(minor))
  const major = Math.floor(abs / 100)
  const cents = abs % 100
  const majorStr = major.toLocaleString('en-US')
  const centsStr = opts?.compactCents && cents === 0 ? '' : `.${String(cents).padStart(2, '0')}`
  return `${sign}${symbolOf(currency)} ${majorStr}${centsStr}`
}

/** Short form for charts and tiles: "Rs 1.2M", "Rs 85K", "Rs 940". */
export function fmtShort(minor: number, currency: Currency = 'LKR') {
  const sign = minor < 0 ? '-' : ''
  const major = Math.abs(minor) / 100
  const body =
    major >= 1e6 ? `${(major / 1e6).toFixed(major >= 1e7 ? 0 : 1)}M` : major >= 1e4 ? `${Math.round(major / 1e3)}K` : major >= 1e3 ? `${(major / 1e3).toFixed(1)}K` : Math.round(major).toLocaleString('en-US')
  return `${sign}${symbolOf(currency)} ${body}`
}

/**
 * Parse a user-typed decimal string into minor units. Returns null when invalid.
 * Works on the digits as text (no floating point), so "0.29" is exactly 29.
 * Zero is rejected by default (transactions need positive amounts); pass
 * `allowZero` for fields like opening balances where 0 is legitimate, and
 * `allowNegative` for balances that can be debt (credit cards, overdrafts).
 */
export function parseAmount(input: string, opts?: { allowZero?: boolean; allowNegative?: boolean }): number | null {
  const cleaned = input.replace(/[,\s]/g, '')
  const m = cleaned.match(/^(-?)(\d+)(?:\.(\d{0,2}))?$/)
  if (!m) return null
  if (m[1] === '-' && !opts?.allowNegative) return null
  const whole = Number(m[2])
  const cents = Number((m[3] ?? '').padEnd(2, '0'))
  const n = (whole * 100 + cents) * (m[1] === '-' ? -1 : 1)
  if (!Number.isSafeInteger(n)) return null
  if (n === 0 && !opts?.allowZero) return null
  return n === 0 ? 0 : n
}

/** Minor units back to an editable string: 125050 -> "1250.50". */
export function toInput(minor: number): string {
  const sign = minor < 0 ? '-' : ''
  const abs = Math.abs(Math.round(minor))
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`
}

/** Convert an amount to LKR minor units. Unknown currencies count at face value (never silently zero). */
export function toLKR(minor: number, currency: Currency, fx: Fx) {
  const r = rateOf(currency, fx)
  return r == null || r === 1 ? minor : Math.round(minor * r)
}

/** Convert between any two currencies through LKR. */
export function convertMinor(minor: number, from: Currency, to: Currency, fx: Fx): number {
  if (from === to) return minor
  const lkr = toLKR(minor, from, fx)
  const r = rateOf(to, fx)
  return r == null || r === 1 ? lkr : Math.round(lkr / r)
}

/** A txn amount in LKR, using the rate stored on the txn when it was entered (historical accuracy). */
export function txnToLKR(t: Pick<Txn, 'currency' | 'fxRate'>, minor: number, fx: Fx): number {
  if (t.currency === 'LKR') return minor
  if (t.fxRate && t.fxRate > 0) return Math.round(minor * t.fxRate)
  return toLKR(minor, t.currency, fx)
}

/** The amount that counts toward budgets/stats: my share of an expense when friends owe part of it. */
export function spendMinor(t: Pick<Txn, 'type' | 'amountMinor' | 'ownShareMinor'>): number {
  return t.type === 'expense' && t.ownShareMinor != null ? t.ownShareMinor : t.amountMinor
}

/** Split `total` across `weights` proportionally in whole minor units; the parts always sum to `total`. */
export function allocate(total: number, weights: number[]): number[] {
  const sum = weights.reduce((s, w) => s + w, 0)
  if (!weights.length) return []
  if (sum === 0) return weights.map((_, i) => (i === 0 ? total : 0))
  const raw = weights.map(w => (total * w) / sum)
  const parts = raw.map(Math.floor)
  let rest = total - parts.reduce((s, p) => s + p, 0)
  // hand the leftover cents to the largest remainders
  const order = raw.map((r, i) => ({ i, frac: r - Math.floor(r) })).sort((a, b) => b.frac - a.frac)
  for (let k = 0; rest > 0; k = (k + 1) % order.length, rest--) parts[order[k].i] += 1
  return parts
}

/** Percent with one decimal, null when the base is zero. */
export function pctOf(part: number, whole: number): number | null {
  return whole ? Math.round((part / whole) * 1000) / 10 : null
}
