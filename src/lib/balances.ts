import { db, uid, type Account, type Currency, type Txn } from '../db/db'
import { convertMinor, txnToLKR, rateOf, type Fx } from './money'
import { todayISO } from './dates'

/** Log a balance correction: fixes the account balance without touching budget totals. */
export async function addAdjustment(
  accountId: string,
  diffMinor: number,
  note: string,
  date = todayISO(),
  currency: Currency = 'LKR'
): Promise<void> {
  await db.txns.add({
    id: uid(),
    type: diffMinor > 0 ? 'income' : 'expense',
    amountMinor: Math.abs(diffMinor),
    currency,
    categoryId: '',
    accountId,
    date,
    note,
    adjustment: true,
    createdAt: Date.now()
  })
}

/**
 * Per-account balances in minor units of each account's own currency
 * (opening + income − expenses ± transfers, cross-currency txns converted).
 */
export function computeBalances(accounts: Account[], txns: Txn[], fx: Fx, until?: string): Map<string, number> {
  const accCurrency = new Map(accounts.map(a => [a.id, a.currency ?? 'LKR']))
  const map = new Map<string, number>()
  for (const a of accounts) map.set(a.id, a.openingMinor)
  // Same currency: exact. Otherwise go through LKR using the rate frozen on the txn when there is one.
  const inAccount = (t: Txn, accountId: string) => {
    const cur = accCurrency.get(accountId) ?? 'LKR'
    if (cur === t.currency) return t.amountMinor
    if (t.fxRate) {
      const lkr = txnToLKR(t, t.amountMinor, fx)
      const r = rateOf(cur, fx)
      return r == null || r === 1 ? lkr : Math.round(lkr / r)
    }
    return convertMinor(t.amountMinor, t.currency, cur, fx)
  }
  for (const t of txns) {
    if (until && t.date > until) continue
    if (t.type === 'transfer') {
      // Amount leaving the source (in its currency) and arriving at the destination
      // (its own currency): use the explicit received amount when present, else convert.
      map.set(t.accountId, (map.get(t.accountId) ?? 0) - inAccount(t, t.accountId))
      if (t.toAccountId) {
        const arrived = t.toAmountMinor ?? inAccount(t, t.toAccountId)
        map.set(t.toAccountId, (map.get(t.toAccountId) ?? 0) + arrived)
      }
    } else {
      map.set(t.accountId, (map.get(t.accountId) ?? 0) + (t.type === 'expense' ? -1 : 1) * inAccount(t, t.accountId))
    }
  }
  return map
}
