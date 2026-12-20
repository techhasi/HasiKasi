import { useMemo, useState } from 'react'
import { Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { type Category, type CategoryKind } from '../db/db'
import { useFinance } from '../lib/data'
import { fmt, fmtShort, pctOf, toLKR } from '../lib/money'
import { addMonths, byCategory, inRange, monthlySeries, partsOf, topMerchants, totalsOf } from '../lib/ledger'
import { addDaysISO, periodLabel, todayISO } from '../lib/dates'
import { isActive, isOutflow, monthlyEquivalent } from '../lib/recurring'
import { download, txnsToCsv } from '../lib/csv'
import { toast } from '../ui/feedback'
import { Button, Card, CardHeader, EmptyState, IconButton, PageHeader, Segmented, Stat, Stepper } from '../ui/kit'
import CategoryTxnsSheet from '../components/CategoryTxnsSheet'
import AiSheet from '../components/AiSheet'

type Mode = 'cycle' | 'month' | 'year' | 'custom'

const dayNum = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86_400_000
const isoOf = (n: number) => new Date(n * 86_400_000).toISOString().slice(0, 10)
const monthEnd = (m: string) => isoOf(dayNum(`${addMonths(m, 1)}-01`) - 1)

export default function Insights() {
  const { txns, categories, periods, recurring, accounts, catById, accById, fx, loaded } = useFinance()
  const today = todayISO()
  const [mode, setMode] = useState<Mode>('cycle')
  const [offset, setOffset] = useState(0)
  const [from, setFrom] = useState(addDaysISO(today, -29))
  const [to, setTo] = useState(today)
  const [kind, setKind] = useState<CategoryKind>('expense')
  const [viewing, setViewing] = useState<Category | null>(null)
  const [aiOpen, setAiOpen] = useState(false)

  // Resolve the selected range and the previous range of the same kind (for comparison)
  const range = useMemo(() => {
    if (mode === 'cycle') {
      const i = Math.max(0, periods.length - 1 - offset)
      const p = periods[i]
      if (!p) return null
      const q = periods[i - 1]
      return { from: p.startDate, to: p.endDate ?? today, label: periodLabel(p.startDate, p.endDate), prev: q ? { from: q.startDate, to: q.endDate ?? today } : null, vs: 'last cycle', periodIdx: i }
    }
    if (mode === 'month') {
      const m = addMonths(today.slice(0, 7), -offset)
      const pm = addMonths(m, -1)
      const label = new Date(`${m}-01T00:00`).toLocaleString('en', { month: 'long', year: 'numeric' })
      return { from: `${m}-01`, to: offset === 0 ? today : monthEnd(m), label, prev: { from: `${pm}-01`, to: monthEnd(pm) }, vs: 'last month', periodIdx: null }
    }
    if (mode === 'year') {
      const y = Number(today.slice(0, 4)) - offset
      // Year-to-date compares with the same span last year
      const end = offset === 0 ? today : `${y}-12-31`
      return { from: `${y}-01-01`, to: end, label: offset === 0 ? `${y} so far` : String(y), prev: { from: `${y - 1}-01-01`, to: `${y - 1}${end.slice(4)}` }, vs: offset === 0 ? 'same time last year' : 'previous year', periodIdx: null }
    }
    const f = from <= to ? from : to
    const t = from <= to ? to : from
    const len = dayNum(t) - dayNum(f) + 1
    return { from: f, to: t, label: `${f} → ${t}`, prev: { from: isoOf(dayNum(f) - len), to: isoOf(dayNum(f) - 1) }, vs: `previous ${len} days`, periodIdx: null }
  }, [mode, offset, periods, today, from, to])

  const maxOffset = mode === 'cycle' ? periods.length - 1 : mode === 'month' ? 120 : 20
  const cur = useMemo(() => (range ? inRange(txns, range.from, range.to) : []), [txns, range])
  const prev = useMemo(() => (range?.prev ? inRange(txns, range.prev.from, range.prev.to) : []), [txns, range])
  const totals = useMemo(() => totalsOf(cur, fx), [cur, fx])
  const prevTotals = useMemo(() => totalsOf(prev, fx), [prev, fx])

  const cats = useMemo(() => {
    const now = byCategory(cur, kind, fx)
    const before = byCategory(prev, kind, fx)
    const total = [...now.values()].reduce((s, v) => s + Math.max(0, v), 0)
    return [...now.entries()]
      .filter(([, v]) => v !== 0)
      .map(([id, minor]) => ({ cat: catById.get(id), id, minor, prev: before.get(id) ?? 0, share: total ? Math.max(0, minor) / total : 0 }))
      .sort((a, b) => b.minor - a.minor)
  }, [cur, prev, kind, fx, catById])

  // Daily spending across the range (capped to the last 92 days for readability)
  const daily = useMemo(() => {
    if (!range) return []
    const start = Math.max(dayNum(range.from), dayNum(range.to) - 91)
    const map = new Map<string, number>()
    for (const t of cur) for (const p of partsOf(t, fx)) if (p.kind === 'expense') map.set(t.date, (map.get(t.date) ?? 0) + p.minor)
    const out = []
    for (let d = start; d <= dayNum(range.to); d++) out.push({ date: isoOf(d), rs: (map.get(isoOf(d)) ?? 0) / 100 })
    return out
  }, [cur, fx, range])

  const trend = useMemo(() => monthlySeries(txns, today.slice(0, 7), 12, fx), [txns, today, fx])
  const lastYear = useMemo(() => monthlySeries(txns, addMonths(today.slice(0, 7), -12), 12, fx), [txns, today, fx])
  const merchants = useMemo(() => topMerchants(cur, fx, 8), [cur, fx])

  const byAccount = useMemo(() => {
    const m = new Map<string, number>()
    for (const t of cur) for (const p of partsOf(t, fx)) if (p.kind === 'expense') m.set(t.accountId, (m.get(t.accountId) ?? 0) + p.minor)
    return [...m.entries()].map(([id, minor]) => ({ name: accById.get(id)?.name ?? 'Unknown', minor })).sort((a, b) => b.minor - a.minor)
  }, [cur, fx, accById])

  const byTag = useMemo(() => {
    const m = new Map<string, number>()
    for (const t of cur) {
      if (!t.tags?.length) continue
      const spent = partsOf(t, fx).filter(p => p.kind === 'expense').reduce((s, p) => s + p.minor, 0)
      for (const tag of t.tags) m.set(tag, (m.get(tag) ?? 0) + spent)
    }
    return [...m.entries()].filter(([, v]) => v !== 0).sort((a, b) => b[1] - a[1])
  }, [cur, fx])

  const recurringOut = recurring.filter(r => isActive(r) && isOutflow(r.kind)).reduce((s, r) => s + toLKR(monthlyEquivalent(r), r.currency, fx), 0)
  const avgMonthlySpend = trend.slice(0, -1).filter(m => m.spendingMinor > 0)
  const avgSpend = avgMonthlySpend.length ? Math.round(avgMonthlySpend.reduce((s, m) => s + m.spendingMinor, 0) / avgMonthlySpend.length) : null

  const delta = (now: number, before: number) => {
    const p = pctOf(now - before, before)
    return p === null ? undefined : `${p >= 0 ? '▲' : '▼'} ${Math.abs(p)}% vs ${range?.vs}`
  }
  const COLORS = ['#6366f1', '#10b981', '#f59e0b', '#06b6d4', '#ec4899', '#8b5cf6', '#ef4444', '#64748b', '#14b8a6', '#a855f7', '#84cc16', '#f97316']

  function exportRange() {
    download(`hasikasi-${range?.from}-to-${range?.to}.csv`, txnsToCsv(cur, catById, accById))
    toast(`Exported ${cur.length} transactions`)
  }

  if (loaded && txns.length === 0) {
    return (
      <div>
        <PageHeader title="Insights" />
        <Card>
          <EmptyState icon="bars" title="Nothing to analyse yet" body="Insights appear once you have some transactions." />
        </Card>
      </div>
    )
  }

  return (
    <div>
      <PageHeader
        title="Insights"
        sub="Based only on your recorded transactions"
        actions={
          <>
            <IconButton icon="download" label="Export range as CSV" onClick={exportRange} />
            <IconButton icon="printer" label="Print or save as PDF" onClick={() => window.print()} />
            {range?.periodIdx != null && <IconButton icon="sparkles" label="AI analysis" onClick={() => setAiOpen(true)} />}
          </>
        }
      />
      <div className="no-print mb-3 flex flex-wrap items-center gap-2">
        <Segmented
          size="sm"
          value={mode}
          onChange={m => {
            setMode(m)
            setOffset(0)
          }}
          options={[
            { id: 'cycle', label: 'Cycle' },
            { id: 'month', label: 'Month' },
            { id: 'year', label: 'Year' },
            { id: 'custom', label: 'Custom' }
          ]}
        />
      </div>
      {mode === 'custom' ? (
        <div className="no-print mb-4 grid grid-cols-2 gap-2">
          <input type="date" aria-label="From" value={from} onChange={e => setFrom(e.target.value)} className="field" />
          <input type="date" aria-label="To" value={to} onChange={e => setTo(e.target.value)} className="field" />
        </div>
      ) : (
        <div className="mb-4">
          <Stepper label={range?.label ?? '…'} onPrev={() => setOffset(o => Math.min(maxOffset, o + 1))} onNext={() => setOffset(o => Math.max(0, o - 1))} prevDisabled={offset >= maxOffset} nextDisabled={offset === 0} />
        </div>
      )}
      <p className="print-only mb-4 text-lg font-semibold">HasiKasi report · {range?.label}</p>

      {!range ? (
        <Card>
          <EmptyState icon="calendar" title="No cycle yet" body="Switch to Month or Year to see your history." />
        </Card>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Card className="p-4">
              <Stat label="Income" value={fmt(totals.earningMinor, 'LKR', { compactCents: true })} tone="pos" sub={range.prev ? delta(totals.earningMinor, prevTotals.earningMinor) : undefined} />
            </Card>
            <Card className="p-4">
              <Stat label="Spending" value={fmt(totals.spendingMinor, 'LKR', { compactCents: true })} sub={range.prev ? delta(totals.spendingMinor, prevTotals.spendingMinor) : undefined} />
            </Card>
            <Card className="p-4">
              <Stat label="Net" value={`${totals.netMinor < 0 ? '−' : ''}${fmt(Math.abs(totals.netMinor), 'LKR', { compactCents: true })}`} tone={totals.netMinor < 0 ? 'neg' : 'pos'} />
            </Card>
            <Card className="p-4">
              <Stat label="Savings rate" value={totals.savingsRate === null ? '—' : `${totals.savingsRate}%`} sub={prevTotals.savingsRate !== null && totals.savingsRate !== null ? `${prevTotals.savingsRate}% ${range.vs}` : undefined} />
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-5">
            <Card className="p-4 lg:col-span-3">
              <CardHeader title="By category" action={<Segmented size="sm" value={kind} onChange={setKind} options={[{ id: 'expense', label: 'Spending' }, { id: 'income', label: 'Income' }]} />} />
              {cats.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500">Nothing in this range.</p>
              ) : (
                <div className="grid items-center gap-4 sm:grid-cols-[180px_1fr]">
                  <div className="mx-auto h-44 w-44">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie data={cats.filter(c => c.minor > 0).map(c => ({ name: c.cat?.name ?? 'Other', value: c.minor / 100 }))} dataKey="value" innerRadius="62%" outerRadius="100%" paddingAngle={1} stroke="none" isAnimationActive={false}>
                          {cats
                            .filter(c => c.minor > 0)
                            .map((c, i) => (
                              <Cell key={c.id} fill={c.cat?.color ?? COLORS[i % COLORS.length]} />
                            ))}
                        </Pie>
                        <Tooltip formatter={v => fmt(Math.round(Number(v) * 100), 'LKR', { compactCents: true })} contentStyle={{ borderRadius: 12, fontSize: 12 }} />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                  <ul className="space-y-1">
                    {cats.map(c => {
                      const change = range.prev ? pctOf(c.minor - c.prev, c.prev) : null
                      return (
                        <li key={c.id}>
                          <button className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-slate-50 dark:hover:bg-slate-800/50" onClick={() => c.cat && setViewing(c.cat)}>
                            <span>{c.cat?.emoji ?? '❓'}</span>
                            <span className="min-w-0 flex-1 truncate">{c.cat?.name ?? 'Uncategorised'}</span>
                            <span className="text-xs text-slate-500">{Math.round(c.share * 100)}%</span>
                            {change !== null && (
                              <span className={`w-12 text-right text-[11px] ${(kind === 'expense' ? change > 0 : change < 0) ? 'text-rose-500' : 'text-emerald-600'}`}>
                                {change >= 0 ? '+' : ''}
                                {change}%
                              </span>
                            )}
                            <span className="num w-24 text-right font-medium">{fmt(c.minor, 'LKR', { compactCents: true })}</span>
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              )}
            </Card>
            <Card className="p-4 lg:col-span-2">
              <CardHeader title="Top merchants" />
              {merchants.length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500">Add merchant names to transactions to see this.</p>
              ) : (
                <ul className="space-y-2">
                  {merchants.map(m => (
                    <li key={m.name} className="flex items-center gap-2 text-sm">
                      <span className="min-w-0 flex-1 truncate">{m.name}</span>
                      <span className="text-xs text-slate-500">×{m.count}</span>
                      <span className="num w-24 text-right font-medium">{fmt(m.minor, 'LKR', { compactCents: true })}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          <Card className="p-4">
            <CardHeader title="Daily spending" sub={daily.length < dayNum(range.to) - dayNum(range.from) + 1 ? 'Last 92 days of the range' : undefined} />
            <div className="h-48">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={daily} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
                  <CartesianGrid vertical={false} stroke="currentColor" strokeOpacity={0.08} />
                  <XAxis dataKey="date" tickFormatter={d => String(d).slice(8)} tick={{ fontSize: 10 }} stroke="currentColor" strokeOpacity={0.4} interval="preserveStartEnd" />
                  <YAxis width={44} tickFormatter={v => fmtShort(Number(v) * 100).replace(/^Rs\s?/, '')} tick={{ fontSize: 10 }} stroke="currentColor" strokeOpacity={0.4} />
                  <Tooltip formatter={v => [fmt(Math.round(Number(v) * 100), 'LKR', { compactCents: true }), 'Spent']} contentStyle={{ borderRadius: 12, fontSize: 12 }} />
                  <Bar dataKey="rs" fill="var(--accent-500)" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <Card className="p-4">
            <CardHeader title="12-month trend" sub={avgSpend !== null ? `Average spending ${fmt(avgSpend, 'LKR', { compactCents: true })}/month` : undefined} />
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={trend.map((m, i) => ({
                    month: m.month,
                    Income: m.earningMinor / 100,
                    Spending: m.spendingMinor / 100,
                    'Spending last year': lastYear[i].spendingMinor / 100
                  }))}
                  margin={{ top: 4, right: 4, left: 0, bottom: 0 }}
                >
                  <CartesianGrid vertical={false} stroke="currentColor" strokeOpacity={0.08} />
                  <XAxis dataKey="month" tickFormatter={m => new Date(`${m}-01T00:00`).toLocaleString('en', { month: 'short' })} tick={{ fontSize: 10 }} stroke="currentColor" strokeOpacity={0.4} />
                  <YAxis width={44} tickFormatter={v => fmtShort(Number(v) * 100).replace(/^Rs\s?/, '')} tick={{ fontSize: 10 }} stroke="currentColor" strokeOpacity={0.4} />
                  <Tooltip formatter={v => fmt(Math.round(Number(v) * 100), 'LKR', { compactCents: true })} contentStyle={{ borderRadius: 12, fontSize: 12 }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="Income" fill="#10b981" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="Spending" fill="var(--accent-500)" radius={[3, 3, 0, 0]} />
                  {lastYear.some(m => m.spendingMinor > 0) && <Bar dataKey="Spending last year" fill="#94a3b8" radius={[3, 3, 0, 0]} />}
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <div className="grid gap-4 md:grid-cols-3">
            <Card className="p-4">
              <CardHeader title="Spending by account" />
              {byAccount.length === 0 ? (
                <p className="text-sm text-slate-500">—</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {byAccount.map(a => (
                    <li key={a.name} className="flex justify-between gap-2">
                      <span className="truncate">{a.name}</span>
                      <span className="num font-medium">{fmt(a.minor, 'LKR', { compactCents: true })}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card className="p-4">
              <CardHeader title="Recurring load" />
              <p className="num text-2xl font-semibold">{fmt(recurringOut, 'LKR', { compactCents: true })}</p>
              <p className="text-xs text-slate-500">per month committed to bills, subscriptions and loans</p>
              {avgSpend ? <p className="mt-2 text-sm">{Math.round((recurringOut / avgSpend) * 100)}% of your average monthly spending</p> : null}
            </Card>
            <Card className="p-4">
              <CardHeader title="By tag" />
              {byTag.length === 0 ? (
                <p className="text-sm text-slate-500">Tag transactions (e.g. #trip) to group spending across categories.</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {byTag.slice(0, 8).map(([tag, minor]) => (
                    <li key={tag} className="flex justify-between gap-2">
                      <span className="truncate">#{tag}</span>
                      <span className="num font-medium">{fmt(minor, 'LKR', { compactCents: true })}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
          {accounts.length === 0 && categories.length === 0 && <p className="text-sm text-slate-500">No data.</p>}
          <div className="no-print flex justify-end">
            <Button variant="secondary" size="sm" icon="printer" onClick={() => window.print()}>
              Print / save as PDF
            </Button>
          </div>
        </div>
      )}
      {viewing && range && <CategoryTxnsSheet category={viewing} period={{ startDate: range.from, endDate: range.to }} onClose={() => setViewing(null)} />}
      {aiOpen && range?.periodIdx != null && <AiSheet periodIdx={range.periodIdx} onClose={() => setAiOpen(false)} />}
    </div>
  )
}
