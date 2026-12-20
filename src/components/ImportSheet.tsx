import { useMemo, useRef, useState } from 'react'
import { db, uid, type Txn } from '../db/db'
import { useFinance } from '../lib/data'
import { readImport, type ImportRow } from '../lib/csv'
import { fmt, rateOf } from '../lib/money'
import { audit } from '../lib/audit'
import { toast } from '../ui/feedback'
import { Badge, Button, Label, Toggle } from '../ui/kit'
import Icon from '../ui/Icon'
import Sheet from './Sheet'

/**
 * CSV import with a full preview: nothing is written until the user confirms.
 * Unknown categories are created (as "New"); unknown accounts fall back to the chosen default.
 */
export default function ImportSheet({ onClose }: { onClose: () => void }) {
  const { txns, categories, accounts, fx } = useFinance()
  const fileRef = useRef<HTMLInputElement>(null)
  const [rows, setRows] = useState<ImportRow[] | null>(null)
  const [missing, setMissing] = useState<string[]>([])
  const [fileName, setFileName] = useState('')
  const [skipDupes, setSkipDupes] = useState(true)
  const [fallbackAcc, setFallbackAcc] = useState(accounts[0]?.id ?? '')
  const [busy, setBusy] = useState(false)

  async function pick(file: File) {
    setFileName(file.name)
    if (/\.xlsx?$/i.test(file.name)) {
      setRows(null)
      setMissing(['a CSV file — in Excel use File → Save As → CSV, then import that'])
      return
    }
    const res = readImport(await file.text(), txns)
    setRows(res.rows)
    setMissing(res.missing)
  }

  const catByName = useMemo(() => new Map(categories.map(c => [`${c.kind}:${c.name.toLowerCase()}`, c])), [categories])
  const accByName = useMemo(() => new Map(accounts.map(a => [a.name.toLowerCase(), a])), [accounts])

  const valid = rows?.filter(r => r.ok && !(skipDupes && r.duplicate)) ?? []
  const newCats = new Set(
    valid.filter(r => r.type !== 'transfer' && r.categoryName && !catByName.has(`${r.refund || r.type === 'expense' ? 'expense' : 'income'}:${r.categoryName.toLowerCase()}`)).map(r => r.categoryName)
  )

  async function run() {
    if (!valid.length) return
    setBusy(true)
    try {
      await db.transaction('rw', [db.txns, db.categories], async () => {
        const cats = new Map(catByName)
        const otherFor = async (kind: 'expense' | 'income') => {
          const key = `${kind}:other`
          if (!cats.has(key)) {
            const c = { id: uid(), name: 'Other', emoji: kind === 'expense' ? '📦' : '💰', color: '#64748b', kind }
            await db.categories.add(c)
            cats.set(key, c)
          }
          return cats.get(key)!
        }
        const out: Txn[] = []
        for (const r of valid) {
          const kind = r.refund || r.type === 'expense' ? 'expense' : 'income'
          let categoryId = ''
          if (r.type !== 'transfer') {
            const key = `${kind}:${r.categoryName.toLowerCase()}`
            if (r.categoryName && !cats.has(key)) {
              const c = { id: uid(), name: r.categoryName, emoji: '🏷️', color: '#64748b', kind: kind as 'expense' | 'income' }
              await db.categories.add(c)
              cats.set(key, c)
            }
            categoryId = r.categoryName ? cats.get(key)!.id : (await otherFor(kind)).id
          }
          const acc = accByName.get(r.accountName.toLowerCase())?.id ?? fallbackAcc
          const to = r.toAccountName ? accByName.get(r.toAccountName.toLowerCase())?.id : undefined
          if (r.type === 'transfer' && (!to || to === acc)) continue
          out.push({
            id: uid(),
            type: r.type,
            amountMinor: r.amountMinor,
            currency: r.currency,
            categoryId,
            accountId: acc,
            toAccountId: to,
            // same currency on both sides: copy the amount; otherwise balances convert it
            toAmountMinor: r.type === 'transfer' && (accounts.find(a => a.id === to)?.currency ?? 'LKR') === r.currency ? r.amountMinor : undefined,
            date: r.date,
            note: r.note,
            merchant: r.merchant || undefined,
            tags: r.tags.length ? r.tags : undefined,
            refund: r.refund || undefined,
            fxRate: r.currency === 'LKR' ? undefined : (rateOf(r.currency, fx) ?? undefined),
            createdAt: Date.now()
          })
        }
        await db.txns.bulkAdd(out)
      })
      await audit('Imported CSV', `${valid.length} rows`)
      toast(`Imported ${valid.length} transactions`)
      onClose()
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Import failed', { tone: 'error' })
      setBusy(false)
    }
  }

  const bad = rows?.filter(r => !r.ok) ?? []
  const dupes = rows?.filter(r => r.ok && r.duplicate) ?? []

  return (
    <Sheet title="Import transactions" onClose={onClose} wide>
      <input ref={fileRef} type="file" accept=".csv,text/csv,.txt,.xlsx,.xls" hidden onChange={e => e.target.files?.[0] && pick(e.target.files[0])} />
      <button onClick={() => fileRef.current?.click()} className="mb-4 flex w-full items-center gap-3 rounded-2xl border border-dashed border-slate-300 p-4 text-left hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800/50">
        <Icon name="upload" className="text-slate-400" />
        <span className="flex-1">
          <span className="block text-sm font-medium">{fileName || 'Choose a CSV file'}</span>
          <span className="block text-xs text-slate-500">Columns: Date, Amount (or Debit/Credit), and optionally Type, Category, Account, Merchant, Note, Tags, Currency</span>
        </span>
      </button>

      {missing.length > 0 && (
        <p className="mb-4 rounded-xl bg-rose-50 p-3 text-sm text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">Needs {missing.join(', ')}.</p>
      )}

      {rows && rows.length > 0 && (
        <>
          <div className="mb-3 flex flex-wrap gap-2 text-xs">
            <Badge tone="pos">{rows.filter(r => r.ok).length - (skipDupes ? dupes.length : 0)} to import</Badge>
            {dupes.length > 0 && <Badge tone="warn">{dupes.length} look like duplicates</Badge>}
            {bad.length > 0 && <Badge tone="neg">{bad.length} with errors (skipped)</Badge>}
            {newCats.size > 0 && <Badge tone="accent">{newCats.size} new categories</Badge>}
          </div>
          <div className="mb-3 grid gap-3 sm:grid-cols-2">
            <label className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 px-3 py-2 dark:bg-slate-800/60">
              <span className="text-sm">Skip likely duplicates</span>
              <Toggle checked={skipDupes} onChange={setSkipDupes} label="Skip duplicates" />
            </label>
            <div>
              <Label>Account when the file names none</Label>
              <select value={fallbackAcc} onChange={e => setFallbackAcc(e.target.value)} className="field">
                {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </div>
          </div>
          <div className="mb-4 max-h-72 overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-slate-50 text-slate-500 dark:bg-slate-900">
                <tr>
                  <th className="px-2 py-1.5">Line</th>
                  <th className="px-2 py-1.5">Date</th>
                  <th className="px-2 py-1.5">Type</th>
                  <th className="px-2 py-1.5 text-right">Amount</th>
                  <th className="px-2 py-1.5">Category</th>
                  <th className="px-2 py-1.5">Merchant / note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.slice(0, 300).map(r => (
                  <tr key={r.line} className={!r.ok ? 'bg-rose-50/60 dark:bg-rose-500/5' : r.duplicate ? 'bg-amber-50/60 dark:bg-amber-500/5' : ''}>
                    <td className="px-2 py-1.5 text-slate-400">{r.line}</td>
                    {r.ok ? (
                      <>
                        <td className="px-2 py-1.5">{r.date}</td>
                        <td className="px-2 py-1.5">{r.refund ? 'refund' : r.type}</td>
                        <td className="num px-2 py-1.5 text-right">{fmt(r.amountMinor, r.currency, { compactCents: true })}</td>
                        <td className="px-2 py-1.5">{r.categoryName || '—'}</td>
                        <td className="max-w-40 truncate px-2 py-1.5">{r.merchant || r.note}</td>
                      </>
                    ) : (
                      <td colSpan={5} className="px-2 py-1.5 text-rose-600">{r.error}</td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length > 300 && <p className="p-2 text-center text-xs text-slate-500">…and {rows.length - 300} more rows</p>}
          </div>
          <Button size="lg" className="w-full" disabled={!valid.length || busy} onClick={run}>
            {busy ? 'Importing…' : `Import ${valid.length} transactions`}
          </Button>
        </>
      )}
    </Sheet>
  )
}
