import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, DEFAULT_SETTINGS, type Recurring } from '../db/db'
import { logRecurring, payOffLoan } from '../lib/recurring'

const base: Recurring = {
  id: 'r1', name: 'Spotify', kind: 'subscription', amountMinor: 1099, currency: 'USD', categoryId: 'c1', accountId: 'a1',
  dayOfMonth: 5, intervalMonths: 1, nextDue: '2026-01-05', note: '', createdAt: 0
}

describe('recurring actions against the database', () => {
  beforeEach(async () => {
    await db.delete()
    await db.open()
    await db.settings.put({ ...DEFAULT_SETTINGS, usdRate: 300 })
  })

  it('logs a payment with a frozen rate and advances the schedule', async () => {
    await db.recurring.add(base)
    await logRecurring(base)
    const [t] = await db.txns.toArray()
    expect(t).toMatchObject({ type: 'expense', amountMinor: 1099, currency: 'USD', recurringId: 'r1', fxRate: 300, merchant: 'Spotify' })
    expect((await db.recurring.get('r1'))!.nextDue).toBe('2026-02-05')
  })

  it('logs expected income as income', async () => {
    const r = { ...base, id: 'r2', kind: 'income' as const, currency: 'LKR', amountMinor: 35000000 }
    await db.recurring.add(r)
    await logRecurring(r)
    const [t] = await db.txns.toArray()
    expect(t).toMatchObject({ type: 'income', amountMinor: 35000000, fxRate: undefined })
  })

  it('loan instalment and payoff track the paid amount exactly', async () => {
    const loan = { ...base, id: 'l1', kind: 'loan' as const, currency: 'LKR', amountMinor: 2500000, principalMinor: 10000000, paidMinor: 2500000 }
    await db.recurring.add(loan)
    await logRecurring(loan)
    expect((await db.recurring.get('l1'))!.paidMinor).toBe(5000000)
    await payOffLoan((await db.recurring.get('l1'))!)
    const txns = await db.txns.toArray()
    expect(txns.map(t => t.amountMinor).sort((a, b) => a - b)).toEqual([2500000, 5000000])
    expect((await db.recurring.get('l1'))!.paidMinor).toBe(10000000)
  })
})
