import { describe, expect, it } from 'vitest'
import { allocate, convertMinor, fmt, fmtShort, parseAmount, toInput, toLKR, txnToLKR } from '../lib/money'

describe('parseAmount', () => {
  it('parses without floating-point drift', () => {
    expect(parseAmount('0.29')).toBe(29)
    expect(parseAmount('1,234.5')).toBe(123450)
    expect(parseAmount('19.99')).toBe(1999)
    expect(parseAmount('100')).toBe(10000)
    expect(parseAmount('4.35')).toBe(435) // 4.35 * 100 = 434.99999 in floats
  })
  it('rejects bad input', () => {
    expect(parseAmount('')).toBeNull()
    expect(parseAmount('abc')).toBeNull()
    expect(parseAmount('1.234')).toBeNull()
    expect(parseAmount('0')).toBeNull()
    expect(parseAmount('-5')).toBeNull()
  })
  it('honours zero and negative options', () => {
    expect(parseAmount('0', { allowZero: true })).toBe(0)
    expect(parseAmount('-12.30', { allowNegative: true })).toBe(-1230)
  })
  it('round-trips through toInput', () => {
    for (const n of [1, 29, 100, 123456, -1230]) expect(parseAmount(toInput(n), { allowNegative: true })).toBe(n)
  })
})

describe('formatting', () => {
  it('formats minor units', () => {
    expect(fmt(125000)).toBe('Rs 1,250.00')
    expect(fmt(125000, 'LKR', { compactCents: true })).toBe('Rs 1,250')
    expect(fmt(-1999, 'USD')).toBe('-$ 19.99')
    expect(fmt(500, 'THB')).toBe('฿ 5.00')
    expect(fmt(500, 'XYZ')).toBe('XYZ 5.00')
  })
  it('short form', () => {
    expect(fmtShort(150_000_000)).toBe('Rs 1.5M')
    expect(fmtShort(8_500_000)).toBe('Rs 85K')
    expect(fmtShort(94_000)).toBe('Rs 940')
  })
})

describe('currency conversion', () => {
  const fx = { USD: 300, EUR: 330, LKR: 1 }
  it('converts to LKR with a table or the legacy USD number', () => {
    expect(toLKR(1000, 'USD', fx)).toBe(300000)
    expect(toLKR(1000, 'USD', 300)).toBe(300000)
    expect(toLKR(1000, 'EUR', fx)).toBe(330000)
    expect(toLKR(1000, 'LKR', fx)).toBe(1000)
  })
  it('never zeroes an unknown currency', () => {
    expect(toLKR(1000, 'GBP', fx)).toBe(1000)
  })
  it('converts between foreign currencies through LKR', () => {
    expect(convertMinor(1000, 'EUR', 'USD', fx)).toBe(1100)
  })
  it('uses the rate frozen on the transaction', () => {
    expect(txnToLKR({ currency: 'USD', fxRate: 290 }, 1000, fx)).toBe(290000)
    expect(txnToLKR({ currency: 'USD' }, 1000, fx)).toBe(300000)
  })
})

describe('allocate', () => {
  it('always sums to the total', () => {
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33])
    const parts = allocate(99999, [3, 7, 11, 13])
    expect(parts.reduce((s, x) => s + x, 0)).toBe(99999)
  })
  it('handles zero weights', () => {
    expect(allocate(50, [0, 0])).toEqual([50, 0])
  })
})
