import { useEffect, useMemo, useRef, useState } from 'react'
import { db, type Txn, type TxnType } from '../db/db'
import { useFinance } from '../lib/data'
import { allTags, totalsOf } from '../lib/ledger'
import { fmt, parseAmount, txnToLKR } from '../lib/money'
import { addDaysISO, friendlyDate, todayISO } from '../lib/dates'
import { sortCats } from '../lib/categories'
import { txnsToCsv, download } from '../lib/csv'
import { openAdd, openTxn } from '../lib/sheets'
import { deleteTxn } from '../components/TxnDetail'
import { audit } from '../lib/audit'
import { confirmDialog, toast } from '../ui/feedback'
import { Badge, Button, Card, EmptyState, IconButton, Label, PageHeader, Segmented } from '../ui/kit'
import Icon from '../ui/Icon'
import TxnRow from '../components/TxnRow'
import Sheet from '../components/Sheet'
import ImportSheet from '../components/ImportSheet'

type Range = 'all' | '7d' | '30d' | 'month' | 'lastMonth' | 'year' | 'custom'
type Sort = 'newest' | 'oldest' | 'largest' | 'smallest'

interface Filters {
  type: TxnType | 'all' | 'refund'
  range: Range
  from: string
  to: string
  categoryId: string
  accountId: string
  tag: string
  min: string
  max: string
}

const EMPTY: Filters = { type: 'all', range: 'all', from: '', to: '', categoryId: '', accountId: '', tag: '', min: '', max: '' }
const PAGE = 120

function rangeDates(f: Filters): [string, string] | null {
  const today = todayISO()
  const ym = today.slice(0, 7)
  switch (f.range) {
    case '7d':
      return [addDaysISO(today, -6), today]
    case '30d':
      return [addDaysISO(today, -29), today]
    case 'month':
      return [`${ym}-01`, `${ym}-31`]
    case 'lastMonth': {
      const d = new Date(Number(ym.slice(0, 4)), Number(ym.slice(5)) - 2, 1)
      const m = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
      return [`${m}-01`, `${m}-31`]
    }
    case 'year':
      return [`${today.slice(0, 4)}-01-01`, `${today.slice(0, 4)}-12-31`]
    case 'custom':
      return [f.from || '0000-01-01', f.to || '9999-12-31']
    default:
      return null
  }
}

export default function Activity({ sub }: { sub?: string }) {
  const { txns, categories, accounts, catById, accById, fx, loaded } = useFinance()
  const [query, setQuery] = useState('')
  const [f, setF] = useState<Filters>(EMPTY)
  const [sort, setSort] = useState<Sort>('newest')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [selecting, setSelecting] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [bulkCat, setBulkCat] = useState(false)
  const [limit, setLimit] = useState(PAGE)
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (sub === 'search') searchRef.current?.focus()
  }, [sub])
  useEffect(() => setLimit(PAGE), [query, f, sort])

  const tags = useMemo(() => allTags(txns), [txns])
  const activeCount = Object.entries(f).filter(([k, v]) => v !== EMPTY[k as keyof Filters]).length

  const results = useMemo(() => {
    const q = query.trim().toLowerCase()
    const dates = rangeDates(f)
    const min = f.min ? parseAmount(f.min, { allowZero: true }) : null
    const max = f.max ? parseAmount(f.max, { allowZero: true }) : null
    const list = txns.filter(t => {
      if (f.type === 'refund' ? !t.refund : f.type !== 'all' && t.type !== f.type) return false
      if (dates && (t.date < dates[0] || t.date > dates[1])) return false
      if (f.categoryId && t.categoryId !== f.categoryId && !t.splits?.some(s => s.categoryId === f.categoryId)) return false
      if (f.accountId && t.accountId !== f.accountId && t.toAccountId !== f.accountId) return false
      if (f.tag && !t.tags?.includes(f.tag)) return false
      if (min != null || max != null) {
        const lkr = txnToLKR(t, t.amountMinor, fx)
        if (min != null && lkr < min) return false
        if (max != null && lkr > max) return false
      }
      if (!q) return true
      const hay = [
        t.note,
        t.merchant,
        catById.get(t.categoryId)?.name,
        accById.get(t.accountId)?.name,
        t.toAccountId ? accById.get(t.toAccountId)?.name : '',
        ...(t.tags ?? []).map(x => `#${x}`),
        (t.amountMinor / 100).toFixed(2),
        String(Math.round(t.amountMinor / 100)),
        t.date
      ]
        .join(' ')
        .toLowerCase()
      return hay.includes(q)
    })
    const by: Record<Sort, (a: Txn, b: Txn) => number> = {
      newest: (a, b) => (a.date === b.date ? b.createdAt - a.createdAt : b.date.localeCompare(a.date)),
      oldest: (a, b) => (a.date === b.date ? a.createdAt - b.createdAt : a.date.localeCompare(b.date)),
      largest: (a, b) => txnToLKR(b, b.amountMinor, fx) - txnToLKR(a, a.amountMinor, fx),
      smallest: (a, b) => txnToLKR(a, a.amountMinor, fx) - txnToLKR(b, b.amountMinor, fx)
    }
    return list.sort(by[sort])
  }, [txns, query, f, sort, catById, accById, fx])

  const totals = useMemo(() => totalsOf(results, fx), [results, fx])
  const shown = results.slice(0, limit)
  const grouped = useMemo(() => {
    if (sort !== 'newest' && sort !== 'oldest') return [{ date: '', items: shown }]
    const groups: { date: string; items: Txn[] }[] = []
    for (const t of shown) {
      const g = groups[groups.length - 1]
      if (g && g.date === t.date) g.items.push(t)
      else groups.push({ date: t.date, items: [t] })
    }
    return groups
  }, [shown, sort])

  function toggle(id: string) {
    const next = new Set(selected)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setSelected(next)
  }
  function exitSelect() {
    setSelecting(false)
    setSelected(new Set())
  }
  async function bulkDelete() {
    const picked = txns.filter(t => selected.has(t.id))
    const ok = await confirmDialog({ title: `Delete ${picked.length} transactions?`, body: 'Receipts and friend-split records attached to them go too. You can undo right after.', confirmLabel: 'Delete', danger: true })
    if (!ok) return
    const undos: (() => Promise<void>)[] = []
    for (const t of picked) undos.push(await deleteTxn(t))
    await audit('Bulk delete', `${picked.length} transactions`)
    toast(`Deleted ${picked.length}`, { action: { label: 'Undo', run: () => void Promise.all(undos.map(u => u())) } })
    exitSelect()
  }
  async function bulkCategory(categoryId: string) {
    const target = catById.get(categoryId)
    if (!target) return
    const picked = txns.filter(t => selected.has(t.id) && t.type !== 'transfer' && !t.adjustment && !t.splits?.length && (t.refund ? target.kind === 'expense' : t.type === target.kind))
    await db.transaction('rw', db.txns, async () => {
      for (const t of picked) await db.txns.update(t.id, { categoryId, updatedAt: Date.now() })
    })
    const skipped = selected.size - picked.length
    toast(`Moved ${picked.length} to ${target.name}${skipped ? ` · ${skipped} skipped (other type or split)` : ''}`)
    setBulkCat(false)
    exitSelect()
  }
  async function bulkTag() {
    const tag = prompt('Tag to add to the selected transactions')?.trim().replace(/^#/, '').toLowerCase().replace(/\s+/g, '-')
    if (!tag) return
    await db.transaction('rw', db.txns, async () => {
      for (const t of txns.filter(t => selected.has(t.id))) if (!t.tags?.includes(tag)) await db.txns.update(t.id, { tags: [...(t.tags ?? []), tag] })
    })
    toast(`Tagged ${selected.size} with #${tag}`)
    exitSelect()
  }

  function exportCsv() {
    download(`hasikasi-transactions-${todayISO()}.csv`, txnsToCsv(results, catById, accById))
    toast(`Exported ${results.length} transactions`)
  }

  return (
    <div>
      <PageHeader
        title="Activity"
        sub={loaded ? `${txns.length.toLocaleString()} transactions` : undefined}
        actions={
          <>
            <IconButton icon="upload" label="Import CSV" onClick={() => setImportOpen(true)} />
            <IconButton icon="download" label="Export CSV" onClick={exportCsv} />
            <IconButton icon={selecting ? 'x' : 'check'} label={selecting ? 'Cancel selection' : 'Select'} onClick={() => (selecting ? exitSelect() : setSelecting(true))} />
          </>
        }
      />

      <div className="mb-3 flex gap-2">
        <div className="relative flex-1">
          <Icon name="search" size={18} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Search merchant, note, #tag, amount…"
            aria-label="Search transactions"
            className="field h-11 pl-10"
          />
        </div>
        <button
          onClick={() => setFiltersOpen(true)}
          className={`relative flex h-11 items-center gap-2 rounded-xl border px-3 text-sm font-medium ${activeCount ? 'border-accent-500 bg-accent-500/10 text-accent-700 dark:text-accent-300' : 'border-slate-200 bg-white text-slate-600 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300'}`}
        >
          <Icon name="filter" size={16} />
          <span className="hidden sm:inline">Filters</span>
          {activeCount > 0 && <span className="rounded-full bg-accent-600 px-1.5 text-[10px] font-bold text-white">{activeCount}</span>}
        </button>
      </div>

      <div className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 md:mx-0 md:px-0">
        {(
          [
            ['all', 'All time'],
            ['month', 'This month'],
            ['lastMonth', 'Last month'],
            ['30d', '30 days'],
            ['year', 'This year']
          ] as [Range, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setF({ ...f, range: id })}
            className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold ${f.range === id ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900' : 'bg-white text-slate-600 card dark:bg-slate-900 dark:text-slate-300'}`}
          >
            {label}
          </button>
        ))}
        <select aria-label="Sort" value={sort} onChange={e => setSort(e.target.value as Sort)} className="ml-auto shrink-0 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 card dark:bg-slate-900 dark:text-slate-300">
          <option value="newest">Newest</option>
          <option value="oldest">Oldest</option>
          <option value="largest">Largest</option>
          <option value="smallest">Smallest</option>
        </select>
      </div>

      {(query || activeCount > 0) && (
        <div className="mb-4 grid grid-cols-3 gap-2 text-center">
          <Card className="p-2.5">
            <p className="text-[11px] text-slate-500">Found</p>
            <p className="num text-sm font-semibold">{results.length}</p>
          </Card>
          <Card className="p-2.5">
            <p className="text-[11px] text-slate-500">Spent</p>
            <p className="num text-sm font-semibold">{fmt(totals.spendingMinor, 'LKR', { compactCents: true })}</p>
          </Card>
          <Card className="p-2.5">
            <p className="text-[11px] text-slate-500">Earned</p>
            <p className="num text-sm font-semibold text-emerald-600 dark:text-emerald-400">{fmt(totals.earningMinor, 'LKR', { compactCents: true })}</p>
          </Card>
        </div>
      )}

      {loaded && results.length === 0 ? (
        <Card>
          {txns.length === 0 ? (
            <EmptyState icon="receipt" title="No transactions yet" body="Add one, import a CSV, or paste bank SMS from Home." action={<Button icon="plus" onClick={() => openAdd()}>Add transaction</Button>} />
          ) : (
            <EmptyState icon="search" title="No matches" body="Try a different search or clear the filters." action={<Button variant="secondary" onClick={() => { setQuery(''); setF(EMPTY) }}>Clear all</Button>} />
          )}
        </Card>
      ) : (
        <div className="space-y-4">
          {grouped.map(g => {
            const dayTot = g.date ? totalsOf(g.items, fx) : null
            return (
              <section key={g.date || 'flat'}>
                {g.date && (
                  <div className="mb-1.5 flex items-baseline justify-between px-1">
                    <h3 className="text-xs font-semibold text-slate-500 dark:text-slate-400">{friendlyDate(g.date)}</h3>
                    {dayTot && (dayTot.spendingMinor !== 0 || dayTot.earningMinor !== 0) && (
                      <p className="num flex gap-2 text-[11px] text-slate-500">
                        {dayTot.spendingMinor !== 0 && <span>−{fmt(dayTot.spendingMinor, 'LKR', { compactCents: true })}</span>}
                        {dayTot.earningMinor !== 0 && <span className="text-emerald-600 dark:text-emerald-400">+{fmt(dayTot.earningMinor, 'LKR', { compactCents: true })}</span>}
                      </p>
                    )}
                  </div>
                )}
                <Card className="divide-y divide-slate-100 overflow-hidden dark:divide-slate-800">
                  {g.items.map(t => (
                    <TxnRow key={t.id} t={t} showDate={!g.date} selected={selecting ? selected.has(t.id) : undefined} onClick={() => (selecting ? toggle(t.id) : openTxn(t))} />
                  ))}
                </Card>
              </section>
            )
          })}
          {results.length > limit && (
            <Button variant="secondary" className="w-full" onClick={() => setLimit(l => l + PAGE)}>
              Show more ({(results.length - limit).toLocaleString()} left)
            </Button>
          )}
        </div>
      )}

      {/* Bulk action bar (plus room so the last rows can scroll clear of it) */}
      {selecting && <div className="h-20" aria-hidden />}
      {selecting && (
        <div className="no-print bottom-above-nav fixed inset-x-0 z-40 mx-auto flex w-[calc(100%-2rem)] max-w-lg items-center gap-1 rounded-2xl bg-slate-900 p-2 pl-4 text-white shadow-xl ring-1 ring-white/15">
          <span className="flex-1 text-sm font-medium">{selected.size} selected</span>
          <button onClick={() => setSelected(new Set(shown.map(t => t.id)))} className="rounded-lg px-2 py-1.5 text-xs font-semibold hover:bg-white/10">All</button>
          <button disabled={!selected.size} onClick={() => setBulkCat(true)} className="rounded-lg px-2 py-1.5 text-xs font-semibold hover:bg-white/10 disabled:opacity-40">Category</button>
          <button disabled={!selected.size} onClick={bulkTag} className="rounded-lg px-2 py-1.5 text-xs font-semibold hover:bg-white/10 disabled:opacity-40">Tag</button>
          <button disabled={!selected.size} onClick={bulkDelete} className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold hover:bg-rose-500 disabled:opacity-40">Delete</button>
        </div>
      )}

      {bulkCat && (
        <Sheet title="Move to category" onClose={() => setBulkCat(false)}>
          {(['expense', 'income'] as const).map(kind => (
            <div key={kind} className="mb-4">
              <p className="eyebrow mb-2">{kind === 'expense' ? 'Expense' : 'Income'}</p>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                {sortCats(categories.filter(c => c.kind === kind && !c.archived)).map(c => (
                  <button key={c.id} onClick={() => bulkCategory(c.id)} className="rounded-xl bg-slate-50 p-2 text-xs font-medium hover:bg-slate-100 dark:bg-slate-800/60 dark:hover:bg-slate-800">
                    <span className="block text-lg">{c.emoji}</span>
                    {c.name}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </Sheet>
      )}

      {filtersOpen && (
        <Sheet title="Filters" onClose={() => setFiltersOpen(false)}>
          <Label>Type</Label>
          <Segmented
            size="sm"
            className="mb-4"
            value={f.type}
            onChange={v => setF({ ...f, type: v })}
            options={[
              { id: 'all', label: 'All' },
              { id: 'expense', label: 'Expense' },
              { id: 'income', label: 'Income' },
              { id: 'transfer', label: 'Transfer' },
              { id: 'refund', label: 'Refund' }
            ]}
          />
          <Label>Dates</Label>
          <select value={f.range} onChange={e => setF({ ...f, range: e.target.value as Range })} className="field mb-2">
            <option value="all">All time</option>
            <option value="7d">Last 7 days</option>
            <option value="30d">Last 30 days</option>
            <option value="month">This month</option>
            <option value="lastMonth">Last month</option>
            <option value="year">This year</option>
            <option value="custom">Custom range…</option>
          </select>
          {f.range === 'custom' && (
            <div className="mb-2 grid grid-cols-2 gap-2">
              <input type="date" aria-label="From" value={f.from} onChange={e => setF({ ...f, from: e.target.value })} className="field" />
              <input type="date" aria-label="To" value={f.to} onChange={e => setF({ ...f, to: e.target.value })} className="field" />
            </div>
          )}
          <div className="mb-4" />
          <div className="mb-4 grid grid-cols-2 gap-3">
            <div>
              <Label>Category</Label>
              <select value={f.categoryId} onChange={e => setF({ ...f, categoryId: e.target.value })} className="field">
                <option value="">Any</option>
                {sortCats(categories).map(c => <option key={c.id} value={c.id}>{c.emoji} {c.name} ({c.kind})</option>)}
              </select>
            </div>
            <div>
              <Label>Account</Label>
              <select value={f.accountId} onChange={e => setF({ ...f, accountId: e.target.value })} className="field">
                <option value="">Any</option>
                {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
              </select>
            </div>
          </div>
          <div className="mb-4 grid grid-cols-3 gap-3">
            <div>
              <Label>Min (Rs)</Label>
              <input inputMode="decimal" value={f.min} onChange={e => setF({ ...f, min: e.target.value })} className="field num" />
            </div>
            <div>
              <Label>Max (Rs)</Label>
              <input inputMode="decimal" value={f.max} onChange={e => setF({ ...f, max: e.target.value })} className="field num" />
            </div>
            <div>
              <Label>Tag</Label>
              <select value={f.tag} onChange={e => setF({ ...f, tag: e.target.value })} className="field">
                <option value="">Any</option>
                {tags.map(t => <option key={t} value={t}>#{t}</option>)}
              </select>
            </div>
          </div>
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={() => setF(EMPTY)}>Reset</Button>
            <Button className="flex-1" onClick={() => setFiltersOpen(false)}>Show {results.length}</Button>
          </div>
          {activeCount > 0 && (
            <div className="mt-3 flex flex-wrap gap-1">
              {f.type !== 'all' && <Badge>{f.type}</Badge>}
              {f.categoryId && <Badge>{catById.get(f.categoryId)?.name}</Badge>}
              {f.accountId && <Badge>{accById.get(f.accountId)?.name}</Badge>}
              {f.tag && <Badge>#{f.tag}</Badge>}
            </div>
          )}
        </Sheet>
      )}

      {importOpen && <ImportSheet onClose={() => setImportOpen(false)} />}
    </div>
  )
}
