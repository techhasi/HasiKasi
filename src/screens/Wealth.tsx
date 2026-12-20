import { useEffect, useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { db, MARKET_TYPES, type Account, type Investment, type Recurring } from '../db/db'
import { useFinance } from '../lib/data'
import { go } from '../lib/route'
import { fmt, fmtShort, parseAmount, toLKR } from '../lib/money'
import { computeBalances } from '../lib/balances'
import { netWorthOf, netWorthHistory, recordNetWorth } from '../lib/networth'
import { loanInstallmentByAccount, loanRemaining, loanRemainingByAccount } from '../lib/recurring'
import { currentValueMinor, fdMaturityMinor, profitMinor } from '../lib/investments'
import { simulatePayoff, type DebtInput } from '../lib/debts'
import { outstandingLKR } from '../lib/receivables'
import { fetchPriceUSD } from '../lib/prices'
import { marketApiKey } from '../lib/env'
import { shortDate } from '../lib/dates'
import { toast } from '../ui/feedback'
import { Badge, Button, Card, CardHeader, EmptyState, Glyph, PageHeader, Progress, Segmented, Stat } from '../ui/kit'
import Icon from '../ui/Icon'
import { AccountDetailSheet, AccountSheet, accountEmoji, accountTypeLabel, cardDueMinor } from '../components/AccountSheets'
import CardPayFlow from '../components/CardPayFlow'
import OwedSheet from '../components/OwedSheet'
import MarketSheet from '../components/MarketSheet'
import RecurringSheet from '../components/RecurringSheet'
import InvestmentSheet, { INVESTMENT_TYPES } from '../components/InvestmentSheet'

type Tab = 'accounts' | 'networth' | 'investments' | 'debts'
const TABS: { id: Tab; label: string }[] = [
  { id: 'accounts', label: 'Accounts' },
  { id: 'networth', label: 'Net worth' },
  { id: 'investments', label: 'Investments' },
  { id: 'debts', label: 'Debts' }
]

export default function Wealth({ sub }: { sub?: string }) {
  const tab: Tab = TABS.some(t => t.id === sub) ? (sub as Tab) : 'accounts'
  return (
    <div>
      <PageHeader title="Wealth" sub="Accounts, assets and what you owe" />
      <Segmented className="mb-5" value={tab} onChange={v => go('wealth', v)} options={TABS} />
      {tab === 'accounts' && <AccountsTab />}
      {tab === 'networth' && <NetWorthTab />}
      {tab === 'investments' && <InvestmentsTab />}
      {tab === 'debts' && <DebtsTab />}
    </div>
  )
}

// ── Accounts ──

function AccountsTab() {
  const { accounts, txns, recurring, receivables, fx, loaded } = useFinance()
  const [detail, setDetail] = useState<Account | null>(null)
  const [editing, setEditing] = useState<{ edit?: Account } | null>(null)
  const [paying, setPaying] = useState<Account | null>(null)
  const [owedOpen, setOwedOpen] = useState(false)
  const [showArchived, setShowArchived] = useState(false)

  const balances = useMemo(() => computeBalances(accounts, txns, fx), [accounts, txns, fx])
  const loanRem = useMemo(() => loanRemainingByAccount(recurring), [recurring])
  const loanInst = useMemo(() => loanInstallmentByAccount(recurring), [recurring])
  const visible = accounts.filter(a => showArchived || !a.archived)
  const archivedCount = accounts.filter(a => a.archived).length
  const totalLKR = accounts.reduce((s, a) => s + toLKR(balances.get(a.id) ?? 0, a.currency ?? 'LKR', fx), 0)
  const owed = receivables.length ? outstandingLKR(receivables, txns, fx) : 0

  const groups: { label: string; items: Account[] }[] = [
    { label: 'Everyday', items: visible.filter(a => ['cash', 'bank', 'debit', 'wallet', 'other'].includes(a.type) && !a.isSavings) },
    { label: 'Savings', items: visible.filter(a => a.isSavings) },
    { label: 'Credit cards', items: visible.filter(a => a.type === 'credit') }
  ].filter(g => g.items.length)

  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-3">
        <Card className="p-4">
          <Stat label="In accounts" value={fmt(totalLKR, 'LKR', { compactCents: true })} tone={totalLKR < 0 ? 'neg' : undefined} />
        </Card>
        <Card as="div" className="cursor-pointer p-4" onClick={() => setOwedOpen(true)}>
          <Stat label="Friends owe you" value={fmt(owed, 'LKR', { compactCents: true })} sub="Not in net worth" />
        </Card>
      </div>

      <div className="mb-2 flex items-center justify-between">
        <h2 className="eyebrow">Your accounts</h2>
        <Button size="sm" icon="plus" onClick={() => setEditing({})}>
          Add
        </Button>
      </div>
      {loaded && accounts.length === 0 ? (
        <Card>
          <EmptyState icon="wallet" title="No accounts yet" body="Add your cash, bank accounts and cards to track balances." action={<Button onClick={() => setEditing({})}>Add account</Button>} />
        </Card>
      ) : (
        <div className="space-y-5">
          {groups.map(g => (
            <section key={g.label}>
              <p className="mb-1.5 px-1 text-xs font-semibold text-slate-500">{g.label}</p>
              <div className="grid gap-3 md:grid-cols-2">
                {g.items.map(a => {
                  const bal = balances.get(a.id) ?? 0
                  const cur = a.currency ?? 'LKR'
                  const due = a.lastPaidMonth === new Date().toISOString().slice(0, 7) ? 0 : cardDueMinor(a, bal, loanRem, loanInst)
                  const usage = a.type === 'credit' && a.creditLimitMinor ? Math.max(0, -bal) / a.creditLimitMinor : null
                  return (
                    <Card key={a.id} as="div" className={`cursor-pointer p-4 hover:border-accent-300 ${a.archived ? 'opacity-60' : ''}`} onClick={() => setDetail(a)}>
                      <div className="flex items-center gap-3">
                        <Glyph emoji={accountEmoji(a)} color={a.color} size={42} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold">{a.name}</p>
                          <p className="truncate text-xs text-slate-500">
                            {accountTypeLabel(a)}
                            {cur !== 'LKR' && ` · ${cur}`}
                            {a.numberHint && ` · ••${a.numberHint}`}
                            {a.archived && ' · archived'}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className={`num text-base font-semibold ${bal < 0 ? 'text-rose-500' : ''}`}>{fmt(bal, cur, { compactCents: true })}</p>
                          {cur !== 'LKR' && <p className="num text-[11px] text-slate-400">≈ {fmt(toLKR(bal, cur, fx), 'LKR', { compactCents: true })}</p>}
                        </div>
                      </div>
                      {usage !== null && (
                        <div className="mt-3">
                          <Progress value={usage} />
                          <div className="mt-1 flex justify-between text-[11px] text-slate-500">
                            <span>{Math.round(usage * 100)}% of limit used</span>
                            {due > 0 && <span className="font-semibold text-amber-600 dark:text-amber-400">{fmt(due, cur, { compactCents: true })} due</span>}
                          </div>
                        </div>
                      )}
                    </Card>
                  )
                })}
              </div>
            </section>
          ))}
          {archivedCount > 0 && (
            <button onClick={() => setShowArchived(s => !s)} className="text-xs font-semibold text-accent-600 dark:text-accent-400">
              {showArchived ? 'Hide' : 'Show'} {archivedCount} archived
            </button>
          )}
        </div>
      )}

      {detail && (
        <AccountDetailSheet
          account={accounts.find(a => a.id === detail.id) ?? detail}
          onClose={() => setDetail(null)}
          onEdit={() => {
            setEditing({ edit: accounts.find(a => a.id === detail.id) ?? detail })
            setDetail(null)
          }}
          onPayBill={() => {
            setPaying(detail)
            setDetail(null)
          }}
        />
      )}
      {editing && <AccountSheet edit={editing.edit} onClose={() => setEditing(null)} />}
      {paying && <CardPayFlow account={paying} onClose={() => setPaying(null)} />}
      {owedOpen && <OwedSheet onClose={() => setOwedOpen(false)} />}
    </>
  )
}

// ── Net worth ──

function NetWorthTab() {
  const { accounts, txns, investments, recurring, fx } = useFinance()
  const saved = useLiveQuery(() => db.netWorth.toArray(), [], [])
  const nw = useMemo(() => netWorthOf(accounts, txns, investments, recurring, fx), [accounts, txns, investments, recurring, fx])
  const [range, setRange] = useState<'6' | '12' | '24'>('12')
  const history = useMemo(() => netWorthHistory(saved, accounts, txns, fx, Number(range)), [saved, accounts, txns, fx, range])

  // Keep this month's snapshot current
  useEffect(() => {
    if (accounts.length) recordNetWorth(nw).catch(() => {})
  }, [nw, accounts.length])

  const prev = history.length > 1 ? history[history.length - 2] : undefined
  const change = prev ? nw.netMinor - prev.netMinor : null
  const COLORS = ['#6366f1', '#10b981', '#f59e0b', '#06b6d4', '#ec4899', '#8b5cf6', '#64748b', '#ef4444', '#14b8a6', '#a855f7']

  return (
    <div className="space-y-4">
      <Card className="p-5">
        <p className="eyebrow">Net worth</p>
        <p className={`num text-4xl font-bold ${nw.netMinor < 0 ? 'text-rose-500' : ''}`}>{fmt(nw.netMinor, 'LKR', { compactCents: true })}</p>
        {change !== null && (
          <p className={`mt-1 text-sm font-medium ${change >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'}`}>
            {change >= 0 ? '▲' : '▼'} {fmt(Math.abs(change), 'LKR', { compactCents: true })} since last month
          </p>
        )}
        <div className="mt-4 grid grid-cols-2 gap-3">
          <Stat label="Assets" value={fmt(nw.assetsMinor, 'LKR', { compactCents: true })} tone="pos" />
          <Stat label="Liabilities" value={fmt(nw.liabilitiesMinor, 'LKR', { compactCents: true })} tone="neg" />
        </div>
      </Card>

      <Card className="p-4">
        <CardHeader title="History" action={<Segmented size="sm" value={range} onChange={setRange} options={[{ id: '6', label: '6M' }, { id: '12', label: '1Y' }, { id: '24', label: '2Y' }]} />} />
        {history.length < 2 ? (
          <p className="py-8 text-center text-sm text-slate-500">History builds up month by month.</p>
        ) : (
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={history.map(h => ({ ...h, net: h.netMinor / 100 }))} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="nwfill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--accent-500)" stopOpacity={0.3} />
                    <stop offset="100%" stopColor="var(--accent-500)" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid vertical={false} stroke="currentColor" strokeOpacity={0.08} />
                <XAxis dataKey="month" tickFormatter={m => new Date(`${m}-01`).toLocaleString('en', { month: 'short' })} tick={{ fontSize: 11 }} stroke="currentColor" strokeOpacity={0.4} />
                <YAxis width={48} tickFormatter={v => fmtShort(v * 100).replace(/^Rs\s?/, '')} tick={{ fontSize: 11 }} stroke="currentColor" strokeOpacity={0.4} />
                <Tooltip
                  formatter={v => fmt(Math.round(Number(v) * 100), 'LKR', { compactCents: true })}
                  labelFormatter={m => {
                    const h = history.find(x => x.month === String(m))
                    return `${String(m)}${h?.estimated ? ' (estimated from accounts)' : ''}`
                  }}
                  contentStyle={{ borderRadius: 12, fontSize: 12 }}
                />
                <Area type="monotone" dataKey="net" name="Net worth" stroke="var(--accent-500)" strokeWidth={2} fill="url(#nwfill)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
        {history.some(h => h.estimated) && <p className="mt-2 text-[11px] text-slate-500">Months before your first snapshot are rebuilt from account balances only; investments were not tracked then.</p>}
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        {[
          { title: 'Assets', list: nw.assets, total: nw.assetsMinor },
          { title: 'Liabilities', list: nw.liabilities, total: nw.liabilitiesMinor }
        ].map(block => (
          <Card key={block.title} className="p-4">
            <CardHeader title={block.title} />
            {block.list.length === 0 ? (
              <p className="py-4 text-center text-sm text-slate-500">None</p>
            ) : (
              <>
                <div className="mb-3 flex h-2.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                  {block.list.map((x, i) => (
                    <div key={x.key} style={{ width: `${(x.minor / block.total) * 100}%`, backgroundColor: COLORS[i % COLORS.length] }} />
                  ))}
                </div>
                <ul className="space-y-2">
                  {block.list.map((x, i) => (
                    <li key={x.key} className="flex items-center gap-2 text-sm">
                      <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: COLORS[i % COLORS.length] }} />
                      <span className="flex-1">{x.label}</span>
                      <span className="text-xs text-slate-500">{Math.round((x.minor / block.total) * 100)}%</span>
                      <span className="num w-28 text-right font-medium">{fmt(x.minor, 'LKR', { compactCents: true })}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </Card>
        ))}
      </div>
      <p className="text-xs text-slate-500">
        Loans on a credit card are already inside the card balance, so they are not counted twice. Money friends owe you is excluded.
      </p>
    </div>
  )
}

// ── Investments ──

function InvestmentsTab() {
  const { investments, fx, settings, loaded } = useFinance()
  const [editing, setEditing] = useState<{ edit?: Investment } | null>(null)
  const [marketOpen, setMarketOpen] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const hasMarket = investments.some(i => MARKET_TYPES.includes(i.type))
  const key = marketApiKey(settings) ?? ''

  const rows = investments.map(i => ({ i, lkr: toLKR(currentValueMinor(i, fx), i.currency, fx), pl: profitMinor(i, fx) }))
  const total = rows.reduce((s, r) => s + r.lkr, 0)
  const plTotal = rows.reduce((s, r) => s + (r.pl != null ? toLKR(r.pl, r.i.currency, fx) : 0), 0)
  const incomeTotal = investments.reduce((s, i) => s + toLKR(i.incomeMinor ?? 0, i.currency, fx), 0)

  async function refreshPrices() {
    setRefreshing(true)
    let ok = 0
    let failed = 0
    for (const inv of investments) {
      if (!MARKET_TYPES.includes(inv.type)) continue
      try {
        const price = await fetchPriceUSD(inv, key)
        await db.investments.update(inv.id, { livePriceMinor: Math.round(price * 100), livePriceAt: Date.now() })
        ok++
      } catch {
        failed++
      }
    }
    setRefreshing(false)
    toast(failed ? `Updated ${ok}, ${failed} could not be priced (check symbol or market key)` : `Updated ${ok} prices`, { tone: failed ? 'error' : 'success' })
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Card className="p-4">
          <Stat label="Value" value={fmt(total, 'LKR', { compactCents: true })} />
        </Card>
        <Card className="p-4">
          <Stat label="Gain / loss" value={`${plTotal >= 0 ? '+' : '−'}${fmt(Math.abs(plTotal), 'LKR', { compactCents: true })}`} tone={plTotal >= 0 ? 'pos' : 'neg'} sub="where cost is known" />
        </Card>
        <Card className="col-span-2 p-4 sm:col-span-1">
          <Stat label="Income earned" value={fmt(incomeTotal, 'LKR', { compactCents: true })} sub="dividends, interest" />
        </Card>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <h2 className="eyebrow mr-auto">Holdings</h2>
        {investments.length > 0 && (
          <Button size="sm" variant="secondary" icon="sparkles" onClick={() => setMarketOpen(true)}>
            AI review
          </Button>
        )}
        {hasMarket && (
          <Button size="sm" variant="secondary" icon="repeat" disabled={refreshing} onClick={refreshPrices}>
            {refreshing ? 'Updating…' : 'Prices'}
          </Button>
        )}
        <Button size="sm" icon="plus" onClick={() => setEditing({})}>
          Add
        </Button>
      </div>
      {hasMarket && !key && (
        <p className="rounded-xl bg-amber-50 p-3 text-xs text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
          Stock and gold prices need a Twelve Data key (Settings → Market data). Crypto uses CoinGecko and works without one. Until then, values use the amount you entered.
        </p>
      )}

      {loaded && investments.length === 0 ? (
        <Card>
          <EmptyState icon="trendUp" title="No investments yet" body="Track FDs, stocks, crypto, gold, EPF, property and vehicles. They count toward net worth." action={<Button onClick={() => setEditing({})}>Add investment</Button>} />
        </Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {rows.map(({ i, pl }) => {
            const t = INVESTMENT_TYPES.find(t => t.id === i.type)
            const val = currentValueMinor(i, fx)
            const mat = i.type === 'fd' ? fdMaturityMinor(i) : null
            const isMarket = MARKET_TYPES.includes(i.type)
            const sub =
              i.type === 'fd' && i.maturityDate
                ? `Matures ${shortDate(i.maturityDate)}${mat != null ? ` · ~${fmt(mat, i.currency, { compactCents: true })}` : ''}`
                : isMarket && i.quantity != null
                  ? `${i.quantity} ${i.unit ?? ''}${i.symbol ? ` · ${i.symbol}` : ''}`.trim()
                  : t?.label
            return (
              <Card key={i.id} as="div" className="cursor-pointer p-4 hover:border-accent-300" onClick={() => setEditing({ edit: i })}>
                <div className="flex items-center gap-3">
                  <Glyph emoji={t?.emoji ?? '📈'} color="#10b981" size={42} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{i.name}</p>
                    <p className="truncate text-xs text-slate-500">{sub}</p>
                  </div>
                  <div className="text-right">
                    <p className="num text-base font-semibold">{fmt(val, i.currency, { compactCents: true })}</p>
                    {pl != null && (
                      <p className={`num text-xs font-medium ${pl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'}`}>
                        {pl >= 0 ? '▲' : '▼'} {fmt(Math.abs(pl), i.currency, { compactCents: true })}
                      </p>
                    )}
                  </div>
                </div>
                {isMarket && (
                  <p className="mt-2 text-[11px] text-slate-400">
                    {i.livePriceAt ? `Price as of ${new Date(i.livePriceAt).toLocaleString()}` : 'No live price fetched yet; showing your entered value'}
                  </p>
                )}
              </Card>
            )
          })}
        </div>
      )}
      {editing && <InvestmentSheet edit={editing.edit} onClose={() => setEditing(null)} />}
      {marketOpen && <MarketSheet onClose={() => setMarketOpen(false)} />}
    </div>
  )
}

// ── Debts ──

function DebtsTab() {
  const { accounts, txns, recurring, fx } = useFinance()
  const [extra, setExtra] = useState('')
  const [editing, setEditing] = useState<{ edit?: Recurring } | null>(null)
  const balances = useMemo(() => computeBalances(accounts, txns, fx), [accounts, txns, fx])
  const creditIds = new Set(accounts.filter(a => a.type === 'credit').map(a => a.id))

  // Loans tracked as recurring (not card instalments) + revolving card balances
  const loans = recurring.filter(r => r.kind === 'loan' && r.active !== false && loanRemaining(r) > 0)
  const debts: (DebtInput & { kind: 'loan' | 'card'; rec?: Recurring; currency: string; hasRate: boolean })[] = [
    ...loans
      .filter(r => !creditIds.has(r.accountId))
      .map(r => ({
        id: r.id,
        name: r.name,
        kind: 'loan' as const,
        rec: r,
        currency: 'LKR',
        balanceMinor: toLKR(loanRemaining(r), r.currency, fx),
        ratePct: r.interestRate ?? 0,
        hasRate: r.interestRate != null,
        minPaymentMinor: toLKR(r.amountMinor, r.currency, fx)
      })),
    ...accounts
      .filter(a => a.type === 'credit' && !a.archived && (balances.get(a.id) ?? 0) < 0)
      .map(a => {
        const owed = toLKR(-(balances.get(a.id) ?? 0), a.currency ?? 'LKR', fx)
        return { id: a.id, name: a.name, kind: 'card' as const, currency: 'LKR', balanceMinor: owed, ratePct: 0, hasRate: false, minPaymentMinor: owed }
      })
  ]
  const extraMinor = parseAmount(extra, { allowZero: true }) ?? 0
  const loanDebts = debts.filter(d => d.kind === 'loan')
  const snow = useMemo(() => (loanDebts.length ? simulatePayoff(loanDebts, extraMinor, 'snowball') : null), [JSON.stringify(loanDebts), extraMinor]) // eslint-disable-line react-hooks/exhaustive-deps
  const aval = useMemo(() => (loanDebts.length ? simulatePayoff(loanDebts, extraMinor, 'avalanche') : null), [JSON.stringify(loanDebts), extraMinor]) // eslint-disable-line react-hooks/exhaustive-deps
  const base = useMemo(() => (loanDebts.length ? simulatePayoff(loanDebts, 0, 'avalanche') : null), [JSON.stringify(loanDebts)]) // eslint-disable-line react-hooks/exhaustive-deps
  const total = debts.reduce((s, d) => s + d.balanceMinor, 0)
  const missingRates = loanDebts.filter(d => !d.hasRate)

  const finish = (months: number) => {
    const d = new Date()
    d.setMonth(d.getMonth() + months)
    return d.toLocaleString('en', { month: 'short', year: 'numeric' })
  }

  return (
    <div className="space-y-4">
      <Card className="p-5">
        <p className="eyebrow">Total owed</p>
        <p className="num text-3xl font-bold text-rose-500">{fmt(total, 'LKR', { compactCents: true })}</p>
        <p className="mt-1 text-xs text-slate-500">Loans plus current credit card balances, in LKR.</p>
      </Card>

      <div className="flex items-center justify-between">
        <h2 className="eyebrow">Debts</h2>
        <Button size="sm" icon="plus" onClick={() => setEditing({ edit: undefined })}>
          Add loan
        </Button>
      </div>
      {debts.length === 0 ? (
        <Card>
          <EmptyState icon="check" title="Debt-free" body="No loans or card balances. Add a loan to plan its payoff." />
        </Card>
      ) : (
        <Card className="divide-y divide-slate-100 dark:divide-slate-800">
          {debts.map(d => {
            const r = d.rec
            const progress = r?.principalMinor ? Math.min(1, (r.paidMinor ?? 0) / r.principalMinor) : null
            return (
              <div key={d.id} className={`p-4 ${r ? 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40' : ''}`} onClick={() => r && setEditing({ edit: r })}>
                <div className="flex items-center gap-3">
                  <Icon name={d.kind === 'card' ? 'card' : 'bank'} size={20} className="text-slate-400" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{d.name}</p>
                    <p className="text-xs text-slate-500">
                      {d.kind === 'card' ? 'Card balance' : `${d.hasRate ? `${d.ratePct}% APR` : 'rate not set'} · ${fmt(d.minPaymentMinor, 'LKR', { compactCents: true })}/payment`}
                    </p>
                  </div>
                  <p className="num text-sm font-semibold">{fmt(d.balanceMinor, 'LKR', { compactCents: true })}</p>
                </div>
                {progress !== null && <Progress className="mt-2" value={progress} color="#10b981" />}
              </div>
            )
          })}
        </Card>
      )}

      {loanDebts.length > 0 && snow && aval && base && (
        <Card className="p-4">
          <CardHeader title="Payoff planner" sub="Loans only; card balances are cleared monthly" />
          <label className="mb-4 block">
            <span className="mb-1 block text-xs font-medium text-slate-500">Extra paid each month (Rs)</span>
            <input inputMode="decimal" value={extra} onChange={e => setExtra(e.target.value)} placeholder="0" className="field num max-w-xs" />
          </label>
          {missingRates.length > 0 && (
            <p className="mb-3 rounded-xl bg-amber-50 p-3 text-xs text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
              {missingRates.map(d => d.name).join(', ')} {missingRates.length === 1 ? 'has' : 'have'} no interest rate, so {missingRates.length === 1 ? 'it is' : 'they are'} treated as 0%. Edit the loan to add one.
            </p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            {[
              { id: 'snowball', title: 'Snowball', desc: 'Smallest balance first. Quick wins.', r: snow },
              { id: 'avalanche', title: 'Avalanche', desc: 'Highest rate first. Least interest.', r: aval }
            ].map(s => (
              <div key={s.id} className="rounded-xl border border-slate-200 p-4 dark:border-slate-700">
                <div className="mb-1 flex items-center gap-2">
                  <p className="font-semibold">{s.title}</p>
                  {s.r.feasible && (snow.totalInterestMinor !== aval.totalInterestMinor || snow.months !== aval.months) && s.r.totalInterestMinor === Math.min(snow.totalInterestMinor, aval.totalInterestMinor) && <Badge tone="pos">Least interest</Badge>}
                </div>
                <p className="mb-3 text-xs text-slate-500">{s.desc}</p>
                {s.r.feasible ? (
                  <>
                    <p className="text-sm">
                      Debt-free <b>{finish(s.r.months)}</b> ({s.r.months} months)
                    </p>
                    <p className="text-sm">
                      Interest <b className="num">{fmt(s.r.totalInterestMinor, 'LKR', { compactCents: true })}</b>
                    </p>
                    <ol className="mt-2 list-decimal pl-4 text-xs text-slate-500">
                      {s.r.order.map(id => (
                        <li key={id}>
                          {loanDebts.find(d => d.id === id)?.name} · month {s.r.payoffMonth[id]}
                        </li>
                      ))}
                    </ol>
                  </>
                ) : (
                  <p className="text-sm text-rose-500">Payments don't cover the interest; the balance never falls.</p>
                )}
              </div>
            ))}
          </div>
          {extraMinor > 0 && base.feasible && aval.feasible && (
            <p className="mt-3 text-sm text-emerald-600 dark:text-emerald-400">
              Paying {fmt(extraMinor, 'LKR', { compactCents: true })} extra saves {fmt(base.totalInterestMinor - aval.totalInterestMinor, 'LKR', { compactCents: true })} in interest and {base.months - aval.months} months.
            </p>
          )}
        </Card>
      )}
      {editing && <RecurringSheet edit={editing.edit} defaultKind="loan" onClose={() => setEditing(null)} />}
    </div>
  )
}
