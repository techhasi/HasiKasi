import { db, type Account, type Investment, type Recurring, type Txn } from '../db/db'
import { computeBalances } from './balances'
import { currentValueMinor } from './investments'
import { loanRemaining } from './recurring'
import { toLKR, type Fx } from './money'
import { addMonths, monthRange } from './ledger'
import { currentMonth } from './dates'

export interface NetWorth {
  assetsMinor: number
  liabilitiesMinor: number
  netMinor: number
  /** LKR minor by bucket, for the allocation chart */
  assets: { key: string; label: string; minor: number }[]
  liabilities: { key: string; label: string; minor: number }[]
}

const ASSET_LABEL: Record<string, string> = {
  cash: 'Cash',
  bank: 'Bank accounts',
  savings: 'Savings accounts',
  debit: 'Bank accounts',
  wallet: 'Digital wallets',
  other: 'Other accounts',
  fd: 'Fixed deposits',
  stocks: 'Stocks',
  crypto: 'Crypto',
  gold: 'Gold',
  epf: 'EPF / ETF',
  property: 'Property',
  vehicle: 'Vehicles',
  inv_savings: 'Savings',
  inv_other: 'Other investments'
}

/**
 * Net worth = assets − liabilities, all in LKR.
 *  • positive account balances are assets; negative ones (credit cards, overdrafts) are liabilities
 *  • investments/assets at current value
 *  • loans tracked under Bills & loans count as liabilities, EXCEPT installment plans on a credit
 *    card: those purchases are already inside the card's negative balance
 */
export function netWorthOf(accounts: Account[], txns: Txn[], investments: Investment[], recurring: Recurring[], fx: Fx): NetWorth {
  const balances = computeBalances(accounts, txns, fx)
  const assets = new Map<string, number>()
  const liabilities = new Map<string, number>()
  const add = (m: Map<string, number>, k: string, v: number) => v && m.set(k, (m.get(k) ?? 0) + v)

  for (const a of accounts) {
    const lkr = toLKR(balances.get(a.id) ?? 0, a.currency ?? 'LKR', fx)
    if (lkr >= 0) add(assets, a.isSavings ? 'savings' : a.type === 'debit' ? 'bank' : a.type, lkr)
    else add(liabilities, a.type === 'credit' ? 'card' : 'overdraft', -lkr)
  }
  for (const i of investments) {
    const key = i.type === 'savings' ? 'inv_savings' : i.type === 'other' ? 'inv_other' : i.type
    add(assets, key, toLKR(currentValueMinor(i, fx), i.currency, fx))
  }
  const creditIds = new Set(accounts.filter(a => a.type === 'credit').map(a => a.id))
  for (const r of recurring) {
    if (r.kind !== 'loan' || creditIds.has(r.accountId)) continue
    add(liabilities, 'loan', toLKR(loanRemaining(r), r.currency, fx))
  }
  const LIAB_LABEL: Record<string, string> = { card: 'Credit cards', overdraft: 'Overdrafts', loan: 'Loans' }
  const list = (m: Map<string, number>, labels: Record<string, string>) =>
    [...m.entries()].map(([key, minor]) => ({ key, label: labels[key] ?? key, minor })).sort((a, b) => b.minor - a.minor)
  const assetsMinor = [...assets.values()].reduce((s, v) => s + v, 0)
  const liabilitiesMinor = [...liabilities.values()].reduce((s, v) => s + v, 0)
  return {
    assetsMinor,
    liabilitiesMinor,
    netMinor: assetsMinor - liabilitiesMinor,
    assets: list(assets, ASSET_LABEL),
    liabilities: list(liabilities, LIAB_LABEL)
  }
}

/** Save this month's net worth (one row per month, overwritten until the month ends). */
export async function recordNetWorth(nw: NetWorth): Promise<void> {
  await db.netWorth.put({ month: currentMonth(), assetsMinor: nw.assetsMinor, liabilitiesMinor: nw.liabilitiesMinor, at: Date.now() })
}

export interface NetWorthPointView {
  month: string
  netMinor: number
  assetsMinor: number
  liabilitiesMinor: number
  /** true = rebuilt from transaction history (accounts only), not a saved snapshot */
  estimated: boolean
}

/**
 * Net worth for the last `count` months. Saved snapshots win; months before the first
 * snapshot are rebuilt from account balances at month end (investments unknown then).
 */
export function netWorthHistory(
  saved: { month: string; assetsMinor: number; liabilitiesMinor: number }[],
  accounts: Account[],
  txns: Txn[],
  fx: Fx,
  count = 12
): NetWorthPointView[] {
  const byMonth = new Map(saved.map(s => [s.month, s]))
  const now = currentMonth()
  const first = txns.reduce((m, t) => (t.date < m ? t.date : m), `${now}-01`).slice(0, 7)
  const out: NetWorthPointView[] = []
  for (let i = count - 1; i >= 0; i--) {
    const month = addMonths(now, -i)
    if (month < first) continue
    const s = byMonth.get(month)
    if (s) {
      out.push({ month, assetsMinor: s.assetsMinor, liabilitiesMinor: s.liabilitiesMinor, netMinor: s.assetsMinor - s.liabilitiesMinor, estimated: false })
      continue
    }
    const bal = computeBalances(accounts, txns, fx, monthRange(month).to)
    let a = 0
    let l = 0
    for (const acc of accounts) {
      const v = toLKR(bal.get(acc.id) ?? 0, acc.currency ?? 'LKR', fx)
      if (v >= 0) a += v
      else l -= v
    }
    out.push({ month, assetsMinor: a, liabilitiesMinor: l, netMinor: a - l, estimated: true })
  }
  return out
}
