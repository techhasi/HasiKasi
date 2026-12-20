import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { describe, expect, it } from 'vitest'

/** Recreate the database exactly as the live app (schema v7) leaves it, then open it with the new code. */
async function seedV7() {
  const old = new Dexie('budget-app')
  old.version(1).stores({ txns: 'id, date, type, categoryId, accountId', categories: 'id, kind', accounts: 'id', receipts: 'txnId', periods: 'id, startDate', settings: 'id' })
  old.version(2).stores({ pending: 'id, createdAt' })
  old.version(3).stores({ recurring: 'id, nextDue', investments: 'id' })
  old.version(4).stores({ tasks: 'id, listId, dueDate, done, order', taskLists: 'id, order' })
  old.version(5).stores({ reminders: 'id, date, done' })
  old.version(6).stores({ merchantRules: 'merchant', snapshots: 'id' })
  old.version(7).stores({ txns: 'id, date, type, categoryId, accountId, receivableId', receivables: 'id, txnId' })
  await old.open()
  await old.table('settings').add({ id: 'app', currency: 'LKR', theme: 'dark', carryOver: true, usdRate: 310, backupRepo: 'x/y', backupToken: 'secret' })
  await old.table('accounts').add({ id: 'a1', name: 'Card', type: 'credit', color: '#000', openingMinor: -5000 })
  await old.table('categories').add({ id: 'c1', name: 'Food', emoji: '🍔', color: '#f00', kind: 'expense', budgetMinor: 20000, order: 0 })
  await old.table('periods').add({ id: 'p1', startDate: '2026-11-25', endDate: null, carryInMinor: 0 })
  await old.table('txns').bulkAdd([
    { id: 't1', type: 'expense', amountMinor: 1234, currency: 'LKR', categoryId: 'c1', accountId: 'a1', date: '2026-12-01', note: 'lunch', createdAt: 1 },
    { id: 't2', type: 'expense', amountMinor: 1000, currency: 'USD', categoryId: 'c1', accountId: 'a1', date: '2026-12-02', note: '', createdAt: 2 }
  ])
  await old.table('recurring').add({ id: 'r1', name: 'Netflix', kind: 'subscription', amountMinor: 2000, currency: 'LKR', categoryId: 'c1', accountId: 'a1', dayOfMonth: 5, intervalMonths: 1, nextDue: '2027-01-05', note: '', createdAt: 1 })
  old.close()
}

describe('upgrade from the live v7 database', () => {
  it('keeps every record and adds the new tables', async () => {
    await seedV7()
    const { db, initDb } = await import('../db/db')
    await initDb()
    expect(db.verno).toBe(8)
    expect(await db.txns.count()).toBe(2)
    expect(await db.txns.get('t1')).toMatchObject({ amountMinor: 1234, note: 'lunch', categoryId: 'c1' })
    expect(await db.settings.get('app')).toMatchObject({ usdRate: 310, backupToken: 'secret' })
    expect(await db.recurring.get('r1')).toMatchObject({ intervalMonths: 1, nextDue: '2027-01-05' })
    expect(await db.categories.count()).toBe(1) // seeding must not add defaults over existing data
    expect(await db.goals.count()).toBe(0)
    expect(await db.txns.where('toAccountId').equals('x').count()).toBe(0) // new index works

    const { computeTotals } = await import('../lib/periods')
    const { fxOf } = await import('../lib/money')
    const p = (await db.periods.get('p1'))!
    const t = computeTotals(await db.txns.toArray(), p, fxOf(await db.settings.get('app')))
    expect(t.spendingMinor).toBe(1234 + 310000)
  })

  it('backup round-trips the new tables', async () => {
    const { db, uid } = await import('../db/db')
    const { buildBackup, importBackupData } = await import('../lib/backup')
    await db.goals.add({ id: 'g1', name: 'Bike', emoji: '🏍️', color: '#000', targetMinor: 100000, note: '', createdAt: 1 })
    await db.goalEntries.add({ id: uid(), goalId: 'g1', amountMinor: 5000, date: '2026-12-01', note: '', createdAt: 1 })
    const backup = await buildBackup()
    expect((backup.settings[0] as { backupToken?: string }).backupToken).toBeUndefined()
    await db.goals.clear()
    await importBackupData(backup)
    expect(await db.goals.count()).toBe(1)
    expect(await db.goalEntries.count()).toBe(1)
    expect(await db.txns.count()).toBe(2)
    expect((await db.settings.get('app'))?.backupToken).toBe('secret') // device secret carried across
  })
})
