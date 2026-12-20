import type { Account, Category, Txn, TxnType } from '../db/db'
import { parseAmount, toInput } from './money'

/* ── CSV primitives (RFC 4180: quotes, embedded commas/newlines) ── */

export function toCsv(rows: (string | number | undefined | null)[][]): string {
  const cell = (v: string | number | undefined | null) => {
    let s = v == null ? '' : String(v)
    // Neutralise spreadsheet formula injection (=, +, -, @ at the start of text)
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d/.test(s)) s = `'${s}`
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  return rows.map(r => r.map(cell).join(',')).join('\r\n')
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cur = ''
  let quoted = false
  const src = text.replace(/^\uFEFF/, '')
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        cur += '"'
        i++
      } else if (c === '"') quoted = false
      else cur += c
    } else if (c === '"') quoted = true
    else if (c === ',' || c === ';' || c === '\t') {
      // accept comma, semicolon (European Excel) and tab separators
      row.push(cur)
      cur = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++
      row.push(cur)
      if (row.some(x => x.trim())) rows.push(row)
      row = []
      cur = ''
    } else cur += c
  }
  row.push(cur)
  if (row.some(x => x.trim())) rows.push(row)
  return rows
}

export function download(name: string, text: string, mime = 'text/csv;charset=utf-8') {
  // BOM so Excel opens UTF-8 (Sinhala/Tamil text, Rs symbols) correctly
  const blob = new Blob([mime.startsWith('text/csv') ? '\uFEFF' + text : text], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/* ── Transactions ── */

export const CSV_HEADER = ['Date', 'Time', 'Type', 'Amount', 'Currency', 'Category', 'Account', 'To account', 'Merchant', 'Note', 'Tags', 'My share']

export function txnsToCsv(txns: Txn[], cats: Map<string, Category>, accs: Map<string, Account>): string {
  const rows = [...txns]
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt)
    .map(t => [
      t.date,
      t.time ?? '',
      t.adjustment ? 'adjustment' : t.refund ? 'refund' : t.type,
      toInput(t.amountMinor),
      t.currency,
      t.splits?.length ? t.splits.map(s => `${cats.get(s.categoryId)?.name ?? '?'}=${toInput(s.amountMinor)}`).join('|') : (cats.get(t.categoryId)?.name ?? ''),
      accs.get(t.accountId)?.name ?? '',
      t.toAccountId ? (accs.get(t.toAccountId)?.name ?? '') : '',
      t.merchant ?? '',
      t.note,
      (t.tags ?? []).join(' '),
      t.ownShareMinor != null ? toInput(t.ownShareMinor) : ''
    ])
  return toCsv([CSV_HEADER, ...rows])
}

export interface ImportRow {
  line: number
  ok: boolean
  error?: string
  type: TxnType
  refund: boolean
  date: string
  amountMinor: number
  currency: string
  categoryName: string
  accountName: string
  toAccountName: string
  merchant: string
  note: string
  tags: string[]
  /** a matching transaction already exists (same date, type, amount) */
  duplicate: boolean
}

const norm = (s: string) => s.trim().toLowerCase()

/** Accepts YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY. Returns ISO or null. */
export function parseDate(s: string): string | null {
  const t = s.trim()
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
  let y: number, mo: number, d: number
  if (m) [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  else if ((m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/))) [d, mo, y] = [Number(m[1]), Number(m[2]), Number(m[3])]
  else return null
  const dt = new Date(y, mo - 1, d)
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

/**
 * Read a CSV into validated rows WITHOUT touching data. Columns are matched by header name
 * (case-insensitive), so exports from this app and simple bank sheets both work. A signed
 * "Amount" with no "Type" column is read as expense (−) / income (+).
 */
export function readImport(text: string, existing: Txn[]): { rows: ImportRow[]; missing: string[] } {
  const grid = parseCsv(text)
  if (grid.length < 2) return { rows: [], missing: ['a header row and at least one data row'] }
  const header = grid[0].map(norm)
  const col = (...names: string[]) => header.findIndex(h => names.includes(h))
  const c = {
    date: col('date', 'transaction date', 'txn date'),
    type: col('type'),
    amount: col('amount', 'value'),
    debit: col('debit', 'withdrawal', 'out'),
    credit: col('credit', 'deposit', 'in'),
    currency: col('currency'),
    category: col('category'),
    account: col('account'),
    to: col('to account'),
    merchant: col('merchant', 'payee', 'description'),
    note: col('note', 'notes', 'memo'),
    tags: col('tags')
  }
  const missing: string[] = []
  if (c.date < 0) missing.push('Date')
  if (c.amount < 0 && c.debit < 0 && c.credit < 0) missing.push('Amount (or Debit/Credit)')
  if (missing.length) return { rows: [], missing }

  const seen = new Set(existing.map(t => `${t.date}|${t.type}|${t.amountMinor}`))
  const get = (r: string[], i: number) => (i >= 0 ? (r[i] ?? '').trim() : '')
  const rows: ImportRow[] = grid.slice(1).map((r, i) => {
    const row: ImportRow = {
      line: i + 2,
      ok: true,
      type: 'expense',
      refund: false,
      date: '',
      amountMinor: 0,
      currency: get(r, c.currency).toUpperCase() || 'LKR',
      categoryName: get(r, c.category),
      accountName: get(r, c.account),
      toAccountName: get(r, c.to),
      merchant: get(r, c.merchant),
      note: get(r, c.note),
      tags: get(r, c.tags).split(/[\s,]+/).map(x => x.replace(/^#/, '').toLowerCase()).filter(Boolean),
      duplicate: false
    }
    const date = parseDate(get(r, c.date))
    if (!date) return { ...row, ok: false, error: `Bad date "${get(r, c.date)}"` }
    row.date = date

    let raw = get(r, c.amount)
    let sign = 1
    if (!raw) {
      const debit = get(r, c.debit)
      const credit = get(r, c.credit)
      raw = debit || credit
      sign = debit ? -1 : 1
    }
    const signed = parseAmount(raw.replace(/[^\d.,-]/g, ''), { allowNegative: true })
    if (signed == null) return { ...row, ok: false, error: `Bad amount "${raw}"` }
    const typeText = norm(get(r, c.type))
    if (typeText === 'adjustment') return { ...row, ok: false, error: 'Adjustments are skipped (they are balance fixes, not transactions)' }
    if (['income', 'expense', 'transfer'].includes(typeText)) row.type = typeText as TxnType
    else if (typeText === 'refund') {
      row.type = 'income'
      row.refund = true
    } else if (typeText) return { ...row, ok: false, error: `Unknown type "${typeText}"` }
    else row.type = signed * sign < 0 ? 'expense' : 'income'
    row.amountMinor = Math.abs(signed)
    if (row.type === 'transfer' && !row.toAccountName) return { ...row, ok: false, error: 'Transfer needs a "To account"' }
    if (row.categoryName.includes('=')) row.categoryName = row.categoryName.split('|')[0].split('=')[0] // split rows import as their first part's category
    row.duplicate = seen.has(`${row.date}|${row.type}|${row.amountMinor}`)
    return row
  })
  return { rows, missing }
}
