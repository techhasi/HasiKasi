import { describe, expect, it } from 'vitest'
import { amortize, simulatePayoff } from '../lib/debts'
import { advanceSchedule, monthlyEquivalent, occurrences, scheduleLabel } from '../lib/recurring'
import { goalView } from '../lib/goals'
import { netWorthOf } from '../lib/networth'
import type { Recurring } from '../db/db'

const rec = (p: Partial<Recurring>): Recurring => ({
  id: 'r', name: 'x', kind: 'bill', amountMinor: 1000, currency: 'LKR', categoryId: 'c', accountId: 'a',
  dayOfMonth: 31, intervalMonths: 1, nextDue: '2026-01-31', note: '', createdAt: 0, ...p
})

describe('schedules', () => {
  it('clamps month-end dates and recovers the day afterwards', () => {
    expect(advanceSchedule(rec({}))).toBe('2026-02-28')
    expect(advanceSchedule(rec({ nextDue: '2026-02-28' }))).toBe('2026-03-31')
  })
  it('supports day-based schedules', () => {
    expect(advanceSchedule(rec({ everyDays: 7, nextDue: '2026-12-28' }))).toBe('2027-01-04')
    expect(scheduleLabel({ intervalMonths: 1, everyDays: 14 })).toBe('Every 2 weeks')
    expect(scheduleLabel({ intervalMonths: 12 })).toBe('Yearly')
  })
  it('monthly equivalent', () => {
    expect(monthlyEquivalent({ amountMinor: 12000, intervalMonths: 12 })).toBe(1000)
    expect(monthlyEquivalent({ amountMinor: 700, intervalMonths: 1, everyDays: 7 })).toBe(3044)
  })
  it('lists occurrences', () => {
    expect(occurrences(rec({ everyDays: 7, nextDue: '2026-12-01' }), '2026-12-31')).toEqual(['2026-12-01', '2026-12-08', '2026-12-15', '2026-12-22', '2026-12-29'])
  })
})

describe('debts', () => {
  it('amortizes a zero-rate loan exactly', () => {
    expect(amortize(120000, 0, 10000)).toEqual({ months: 12, interestMinor: 0, feasible: true })
  })
  it('flags payments that never beat interest', () => {
    expect(amortize(1_000_000, 24, 10000).feasible).toBe(false)
  })
  it('avalanche pays less interest than snowball', () => {
    const debts = [
      { id: 'small', name: 'small', balanceMinor: 100_000, ratePct: 5, minPaymentMinor: 5_000 },
      { id: 'pricey', name: 'pricey', balanceMinor: 500_000, ratePct: 30, minPaymentMinor: 15_000 }
    ]
    const snow = simulatePayoff(debts, 20_000, 'snowball')
    const aval = simulatePayoff(debts, 20_000, 'avalanche')
    expect(snow.order[0]).toBe('small')
    expect(aval.order[0]).toBe('pricey')
    expect(aval.totalInterestMinor).toBeLessThan(snow.totalInterestMinor)
  })
})

describe('goals', () => {
  it('tracks progress and the monthly amount needed', () => {
    const v = goalView(
      { id: 'g', name: 'Trip', emoji: '', color: '', targetMinor: 120000, targetDate: '2027-12-20', note: '', createdAt: 0 },
      [{ id: '1', goalId: 'g', amountMinor: 60000, date: '2026-12-01', note: '', createdAt: 0 }],
      '2026-12-20'
    )
    expect(v.progress).toBe(0.5)
    expect(v.remainingMinor).toBe(60000)
    expect(v.monthlyNeededMinor).toBe(5000)
    expect(v.eta).not.toBeNull()
  })
})

describe('net worth', () => {
  it('counts card debt and off-card loans as liabilities, but not card installment plans twice', () => {
    const accounts = [
      { id: 'bank', name: 'Bank', type: 'bank' as const, color: '', openingMinor: 500000 },
      { id: 'card', name: 'Card', type: 'credit' as const, color: '', openingMinor: -80000 }
    ]
    const loans = [
      rec({ id: 'l1', kind: 'loan', accountId: 'bank', principalMinor: 300000, paidMinor: 100000 }),
      rec({ id: 'l2', kind: 'loan', accountId: 'card', principalMinor: 60000, paidMinor: 0 })
    ]
    const nw = netWorthOf(accounts, [], [], loans, { USD: 300, LKR: 1 })
    expect(nw.assetsMinor).toBe(500000)
    expect(nw.liabilitiesMinor).toBe(80000 + 200000)
    expect(nw.netMinor).toBe(220000)
  })
})
