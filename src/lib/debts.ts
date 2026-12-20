/**
 * Debt payoff maths. Amounts are minor units; rates are annual percent.
 * Interest accrues monthly on the outstanding balance (rate / 12).
 */

export interface DebtInput {
  id: string
  name: string
  balanceMinor: number
  /** annual interest rate, percent */
  ratePct: number
  /** minimum monthly payment */
  minPaymentMinor: number
}

export interface PayoffResult {
  months: number
  totalInterestMinor: number
  /** month number (1-based) each debt reaches zero */
  payoffMonth: Record<string, number>
  /** order debts were cleared */
  order: string[]
  /** false when payments never outpace interest */
  feasible: boolean
}

const MAX_MONTHS = 600

/** Months to repay one loan at a fixed payment, with total interest. */
export function amortize(balanceMinor: number, ratePct: number, paymentMinor: number): { months: number; interestMinor: number; feasible: boolean } {
  let bal = balanceMinor
  let interest = 0
  let months = 0
  const r = ratePct / 100 / 12
  while (bal > 0 && months < MAX_MONTHS) {
    const i = Math.round(bal * r)
    if (paymentMinor <= i) return { months: Infinity, interestMinor: Infinity, feasible: false }
    interest += i
    bal = bal + i - paymentMinor
    months++
  }
  return { months, interestMinor: interest, feasible: bal <= 0 }
}

/**
 * Simulate paying every debt's minimum plus `extraMinor` a month, sending the
 * extra (and each cleared debt's freed-up minimum) to one debt at a time:
 *  • snowball  → smallest balance first (quick wins)
 *  • avalanche → highest interest rate first (least interest overall)
 */
export function simulatePayoff(debts: DebtInput[], extraMinor: number, strategy: 'snowball' | 'avalanche'): PayoffResult {
  const live = debts.filter(d => d.balanceMinor > 0).map(d => ({ ...d, bal: d.balanceMinor }))
  const budget = live.reduce((s, d) => s + d.minPaymentMinor, 0) + Math.max(0, extraMinor)
  const payoffMonth: Record<string, number> = {}
  const order: string[] = []
  let interest = 0
  let month = 0
  while (live.some(d => d.bal > 0) && month < MAX_MONTHS) {
    month++
    // accrue
    for (const d of live) {
      if (d.bal <= 0) continue
      const i = Math.round((d.bal * d.ratePct) / 100 / 12)
      d.bal += i
      interest += i
    }
    // minimums first
    let pot = budget
    for (const d of live) {
      if (d.bal <= 0) continue
      const pay = Math.min(d.minPaymentMinor, d.bal, pot)
      d.bal -= pay
      pot -= pay
    }
    // the rest goes to the target debt(s) in strategy order
    const targets = live
      .filter(d => d.bal > 0)
      .sort((a, b) => (strategy === 'snowball' ? a.bal - b.bal : b.ratePct - a.ratePct || a.bal - b.bal))
    for (const d of targets) {
      if (pot <= 0) break
      const pay = Math.min(d.bal, pot)
      d.bal -= pay
      pot -= pay
    }
    for (const d of live) {
      if (d.bal <= 0 && payoffMonth[d.id] == null) {
        payoffMonth[d.id] = month
        order.push(d.id)
      }
    }
  }
  const feasible = !live.some(d => d.bal > 0)
  return { months: feasible ? month : Infinity, totalInterestMinor: feasible ? interest : Infinity, payoffMonth, order, feasible }
}
