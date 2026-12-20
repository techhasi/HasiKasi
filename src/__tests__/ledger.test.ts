import { describe, expect, it } from 'vitest'
import type { Category, Txn } from '../db/db'
import { budgetLines, byCategory, cycleClock, monthlySeries, partsOf, project, topMerchants, totalsOf, unusualExpenses } from '../lib/ledger'

let n = 0
const tx = (p: Partial<Txn>): Txn => ({
  id: `t${++n}`,
  type: 'expense',
  amountMinor: 1000,
  currency: 'LKR',
  categoryId: 'food',
  accountId: 'a1',
  date: '2026-12-10',
  note: '',
  createdAt: n,
  ...p
})
const fx = { USD: 300, LKR: 1 }

describe('counting rules', () => {
  it('ignores transfers and adjustments', () => {
    const t = totalsOf(
      [
        tx({ type: 'transfer', toAccountId: 'a2', categoryId: '' }),
        tx({ type: 'income', adjustment: true, categoryId: '' }),
        tx({ type: 'expense', adjustment: true, categoryId: '' }),
        tx({ type: 'income', categoryId: 'salary', amountMinor: 5000 })
      ],
      fx
    )
    expect(t).toEqual({ spendingMinor: 0, earningMinor: 5000, netMinor: 5000, savingsRate: 100 })
  })
  it('counts only my share of a shared expense', () => {
    expect(totalsOf([tx({ amountMinor: 3000, ownShareMinor: 1000 })], fx).spendingMinor).toBe(1000)
  })
  it('refunds reduce spending in their category, not add income', () => {
    const txns = [tx({ amountMinor: 5000 }), tx({ type: 'income', refund: true, amountMinor: 2000 })]
    const t = totalsOf(txns, fx)
    expect(t.spendingMinor).toBe(3000)
    expect(t.earningMinor).toBe(0)
    expect(byCategory(txns, 'expense', fx).get('food')).toBe(3000)
  })
  it('splits spread one expense over categories, exact to the cent', () => {
    const t = tx({ amountMinor: 1000, splits: [{ categoryId: 'food', amountMinor: 700 }, { categoryId: 'home', amountMinor: 300 }] })
    expect(partsOf(t, fx)).toEqual([
      { categoryId: 'food', kind: 'expense', minor: 700 },
      { categoryId: 'home', kind: 'expense', minor: 300 }
    ])
  })
  it('scales splits by my share', () => {
    const t = tx({ amountMinor: 1000, ownShareMinor: 501, splits: [{ categoryId: 'food', amountMinor: 500 }, { categoryId: 'home', amountMinor: 500 }] })
    const parts = partsOf(t, fx)
    expect(parts.reduce((s, p) => s + p.minor, 0)).toBe(501)
  })
  it('converts foreign txns at their stored rate', () => {
    expect(totalsOf([tx({ currency: 'USD', amountMinor: 100, fxRate: 250 })], fx).spendingMinor).toBe(25000)
    expect(totalsOf([tx({ currency: 'USD', amountMinor: 100 })], fx).spendingMinor).toBe(30000)
  })
  it('savings rate', () => {
    const t = totalsOf([tx({ type: 'income', categoryId: 's', amountMinor: 10000 }), tx({ amountMinor: 2500 })], fx)
    expect(t.savingsRate).toBe(75)
  })
})

describe('budgets', () => {
  const food: Category = { id: 'food', name: 'Food', emoji: '', color: '', kind: 'expense', budgetMinor: 10000 }
  const periods = [
    { startDate: '2026-10-25', endDate: '2026-11-24' },
    { startDate: '2026-11-25', endDate: null }
  ]
  const txns = [tx({ date: '2026-11-01', amountMinor: 6000 }), tx({ date: '2026-12-01', amountMinor: 4000 })]
  it('reports spent and remaining', () => {
    const [line] = budgetLines([food], txns, periods, 1, fx)
    expect(line.spentMinor).toBe(4000)
    expect(line.remainingMinor).toBe(6000)
    expect(line.carryMinor).toBe(0)
  })
  it('rolls unspent budget forward when enabled', () => {
    const [line] = budgetLines([{ ...food, rollover: true }], txns, periods, 1, fx)
    expect(line.carryMinor).toBe(4000)
    expect(line.availableMinor).toBe(14000)
    expect(line.remainingMinor).toBe(10000)
  })
  it('respects rolloverSince', () => {
    const [line] = budgetLines([{ ...food, rollover: true, rolloverSince: '2026-11-25' }], txns, periods, 1, fx)
    expect(line.carryMinor).toBe(0)
  })
  it('skips categories without a budget', () => {
    expect(budgetLines([{ ...food, budgetMinor: undefined }], txns, periods, 1, fx)).toEqual([])
  })
})

describe('cycle clock', () => {
  const periods = [
    { startDate: '2026-10-25', endDate: '2026-11-24' },
    { startDate: '2026-11-25', endDate: null }
  ]
  it('counts days into an open cycle using the typical length', () => {
    const c = cycleClock(periods[1], periods, '2026-12-04')
    expect(c.day).toBe(10)
    expect(c.length).toBe(31)
    expect(c.daysLeft).toBe(22)
    expect(c.expectedEnd).toBe('2026-12-25')
  })
  it('does not project too early', () => {
    expect(project(1000, cycleClock(periods[1], periods, '2026-11-26'))).toBeNull()
    expect(project(1000, cycleClock(periods[1], periods, '2026-12-10'))).toBe(1938)
  })
})

describe('reports', () => {
  it('monthly series buckets by calendar month', () => {
    const s = monthlySeries([tx({ date: '2026-11-03', amountMinor: 100 }), tx({ date: '2026-12-03', amountMinor: 200 })], '2026-12', 3, fx)
    expect(s.map(x => [x.month, x.spendingMinor])).toEqual([['2026-10', 0], ['2026-11', 100], ['2026-12', 200]])
  })
  it('top merchants group case-insensitively', () => {
    const m = topMerchants([tx({ merchant: 'Keells', amountMinor: 100 }), tx({ merchant: 'keells', amountMinor: 50 }), tx({ note: 'Uber', amountMinor: 70 })], fx)
    expect(m[0]).toEqual({ name: 'Keells', minor: 150, count: 2 })
    expect(m[1].name).toBe('Uber')
  })
  it('flags unusual expenses', () => {
    const hist = [100, 120, 80].map(a => tx({ amountMinor: a }))
    const cur = [tx({ amountMinor: 1000 }), tx({ amountMinor: 110 })]
    const u = unusualExpenses(cur, hist, fx)
    expect(u).toHaveLength(1)
    expect(u[0].minor).toBe(1000)
  })
})
