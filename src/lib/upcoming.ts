import type { Account, Recurring } from '../db/db'
import type { FinanceData } from './data'
import { computeBalances } from './balances'
import { isActive, loanInstallmentByAccount, loanRemainingByAccount } from './recurring'
import { currentMonth, endOfMonthISO } from './dates'

export interface CardDue {
  account: Account
  currency: string
  /** revolving balance (excluding installment plans paid over time) + this month's installments */
  dueMinor: number
  installmentMinor: number
  dueDate: string
}

/**
 * Credit card statements still to pay this month. Statement = revolving balance (what's owed minus
 * installment-plan balances paid over time) + this month's installments: one payment, loans folded in.
 */
export function cardDues(d: FinanceData): CardDue[] {
  const month = currentMonth()
  const balances = computeBalances(d.accounts, d.txns, d.fx)
  const loanRem = loanRemainingByAccount(d.recurring)
  const loanInst = loanInstallmentByAccount(d.recurring)
  return d.accounts
    .filter(a => a.type === 'credit' && !a.archived && a.lastPaidMonth !== month)
    .map(a => {
      const revolving = Math.max(0, -(balances.get(a.id) ?? 0) - (loanRem.get(a.id) ?? 0))
      const installmentMinor = loanInst.get(a.id) ?? 0
      return { account: a, currency: a.currency ?? 'LKR', installmentMinor, dueMinor: revolving + installmentMinor, dueDate: endOfMonthISO() }
    })
    .filter(c => c.dueMinor > 0)
}

/**
 * Bills, subscriptions, loans and expected income due on or before `until`.
 * Loans on a credit card are excluded: they are paid as part of the card statement.
 */
export function dueRecurring(d: FinanceData, until: string): Recurring[] {
  const creditIds = new Set(d.accounts.filter(a => a.type === 'credit').map(a => a.id))
  return d.recurring
    .filter(r => isActive(r) && r.nextDue <= until && !(r.kind === 'loan' && creditIds.has(r.accountId)))
    .sort((a, b) => a.nextDue.localeCompare(b.nextDue))
}
