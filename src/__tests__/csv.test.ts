import { describe, expect, it } from 'vitest'
import { parseCsv, parseDate, readImport, toCsv, txnsToCsv } from '../lib/csv'
import type { Txn } from '../db/db'

describe('csv', () => {
  it('round-trips quotes, commas and newlines', () => {
    const rows = [['a', 'b,c', 'say "hi"', 'two\nlines']]
    expect(parseCsv(toCsv(rows))).toEqual(rows)
  })
  it('neutralises formula injection but keeps negative numbers', () => {
    expect(toCsv([['=HYPERLINK("x")', '-12.50', '@cmd']])).toBe(`"'=HYPERLINK(""x"")",-12.50,'@cmd`)
  })
  it('parses dates in common formats and rejects impossible ones', () => {
    expect(parseDate('2026-12-05')).toBe('2026-12-05')
    expect(parseDate('05/12/2026')).toBe('2026-12-05')
    expect(parseDate('31/02/2026')).toBeNull()
  })
  it('reads an import with signed amounts, types and duplicates', () => {
    const existing = [{ date: '2026-12-01', type: 'expense', amountMinor: 50000 } as Txn]
    const csv = 'Date,Amount,Category,Merchant\n2026-12-01,-500,Food,Keells\n2026-12-02,1000.50,Salary,ACME\nbad,1,,\n'
    const { rows, missing } = readImport(csv, existing)
    expect(missing).toEqual([])
    expect(rows[0]).toMatchObject({ type: 'expense', amountMinor: 50000, duplicate: true, merchant: 'Keells' })
    expect(rows[1]).toMatchObject({ type: 'income', amountMinor: 100050, duplicate: false })
    expect(rows[2].ok).toBe(false)
  })
  it('reads debit/credit columns', () => {
    const { rows } = readImport('Date;Debit;Credit\n01.12.2026;250;\n02.12.2026;;99', [])
    expect(rows.map(r => [r.type, r.amountMinor])).toEqual([['expense', 25000], ['income', 9900]])
  })
  it('re-imports its own export', () => {
    const t = { id: '1', type: 'income', refund: true, amountMinor: 1234, currency: 'LKR', categoryId: 'c', accountId: 'a', date: '2026-12-03', note: 'n, "q"', tags: ['x'], createdAt: 1 } as Txn
    const csv = txnsToCsv([t], new Map([['c', { id: 'c', name: 'Food' } as never]]), new Map([['a', { id: 'a', name: 'Cash' } as never]]))
    const { rows } = readImport(csv, [])
    expect(rows[0]).toMatchObject({ type: 'income', refund: true, amountMinor: 1234, categoryName: 'Food', accountName: 'Cash', note: 'n, "q"', tags: ['x'] })
  })
})
