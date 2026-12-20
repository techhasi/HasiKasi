import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { ResponsiveContainer, BarChart, Bar, XAxis, Tooltip, PieChart, Pie, Cell, AreaChart, Area } from 'recharts'
import { db, type Account } from '../db/db'
import { useFinance } from '../lib/data'
import { budgetLines, byCategory, cycleClock, inPeriod, monthlySeries, project, totalsOf } from '../lib/ledger'
import { computeTotals } from '../lib/periods'
import { netWorthOf, netWorthHistory, recordNetWorth } from '../lib/networth'
import { goalView } from '../lib/goals'
import { computeAlerts, notifyUrgent } from '../lib/alerts'
import { cardDues, dueRecurring } from '../lib/upcoming'
import { logRecurring, skipRecurring } from '../lib/recurring'
import { fmt, fmtShort, convertMinor } from '../lib/money'
import { addDaysISO, currentMonth, daysUntil, friendlyDate, periodLabel, shortDate, todayISO } from '../lib/dates'
import { dueReminders } from '../lib/reminders'
import { go } from '../lib/route'
import { openAdd, openReminders, openSms, openTxn } from '../lib/sheets'
import { DEFAULT_WIDGETS, WIDGETS, type WidgetId } from '../lib/theme'
import { Badge, Button, Card, CardHeader, Divided, EmptyState, Glyph, IconButton, Progress, Stepper } from '../ui/kit'
import { toast } from '../ui/feedback'
import Icon from '../ui/Icon'
import TxnRow from '../components/TxnRow'
import CardPayFlow from '../components/CardPayFlow'
import Sheet from '../components/Sheet'

export default function Home() {
  const d = useFinance()
  const { settings, fx, periods, txns, categories, accounts } = d
  const pendingCount = useLiveQuery(() => db.pending.count(), [], 0)
  const reminders = useLiveQuery(() => db.reminders.toArray(), [], [])
  const [offset, setOffset] = useState(0)
  const [payCard, setPayCard] = useState<Account | null>(null)
  const [alertsOpen, setAlertsOpen] = useState(false)
  const [customize, setCustomize] = useState(false)

  const idx = Math.max(0, periods.length - 1 - offset)
  const period = periods[idx]
  const today = todayISO()
  const clock = period ? cycleClock(period, periods, today) : null
  const periodTxns = useMemo(() => (period ? inPeriod(txns, period) : []), [txns, period])
  const totals = useMemo(() => (period ? computeTotals(txns, period, fx) : null), [txns, period, fx])
  const tot = useMemo(() => totalsOf(periodTxns, fx), [periodTxns, fx])
  const prevTot = useMemo(() => (periods[idx - 1] ? totalsOf(inPeriod(txns, periods[idx - 1]), fx) : null), [txns, periods, idx, fx])
  const alerts = useMemo(() => (d.loaded ? computeAlerts(d) : []), [d])
  const nw = useMemo(() => netWorthOf(accounts, txns, d.investments, d.recurring, fx), [accounts, txns, d.investments, d.recurring, fx])
  const nwSaved = useLiveQuery(() => db.netWorth.toArray(), [], [])

  // Keep this month's net worth snapshot current, and surface urgent alerts once a day
  useEffect(() => {
    if (!d.loaded) return
    recordNetWorth(nw).catch(() => {})
  }, [d.loaded, nw])
  useEffect(() => {
    if (d.loaded) notifyUrgent(alerts)
  }, [d.loaded, alerts])

  const widgets = (settings.widgets?.filter(w => WIDGETS.some(x => x.id === w)) as WidgetId[] | undefined) ?? DEFAULT_WIDGETS
  const dueReminderCount = dueReminders(reminders, today).length
  const hour = new Date().getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'

  if (!d.loaded) return <HomeSkeleton />

  const W: Record<WidgetId, () => ReactNode> = {
    summary: () =>
      period && totals && clock ? (
        <Card key="summary" className="p-5 md:col-span-2">
          <div className="mb-4 flex items-center justify-between">
            <Stepper
              label={periodLabel(period.startDate, period.endDate)}
              badge={offset === 0 ? <Badge tone="accent">Current</Badge> : undefined}
              onPrev={() => setOffset(o => Math.min(o + 1, periods.length - 1))}
              onNext={() => setOffset(o => Math.max(o - 1, 0))}
              prevDisabled={offset >= periods.length - 1}
              nextDisabled={offset === 0}
            />
            {!period.endDate && <span className="text-xs text-slate-500 dark:text-slate-400">Day {clock.day} of ~{clock.length}</span>}
          </div>
          <div className="grid gap-5 md:grid-cols-[1.3fr_1fr]">
            <div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Left this cycle</p>
              <p className={`num text-4xl font-bold tracking-tight ${totals.balanceMinor < 0 ? 'text-rose-600 dark:text-rose-400' : ''}`}>
                {fmt(totals.balanceMinor, 'LKR', { compactCents: true })}
              </p>
              {totals.carryInMinor !== 0 && (
                <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">includes {fmt(totals.carryInMinor, 'LKR', { compactCents: true })} carried over</p>
              )}
              {!period.endDate && clock.daysLeft > 0 && totals.balanceMinor > 0 && (
                <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
                  ≈ <b className="num">{fmt(Math.floor(totals.balanceMinor / clock.daysLeft), 'LKR', { compactCents: true })}</b> a day for {clock.daysLeft} days
                </p>
              )}
              {!period.endDate && <Progress value={clock.elapsed} className="mt-4" height={4} color="#94a3b8" />}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Mini label="Income" value={fmt(tot.earningMinor, 'LKR', { compactCents: true })} tone="pos" delta={prevTot ? tot.earningMinor - prevTot.earningMinor : null} />
              <Mini label="Spent" value={fmt(tot.spendingMinor, 'LKR', { compactCents: true })} delta={prevTot ? tot.spendingMinor - prevTot.spendingMinor : null} invert />
              <Mini label="Saved" value={fmt(tot.netMinor, 'LKR', { compactCents: true })} tone={tot.netMinor < 0 ? 'neg' : undefined} />
              <Mini label="Savings rate" value={tot.savingsRate == null ? '—' : `${tot.savingsRate}%`} />
              {!period.endDate && project(tot.spendingMinor, clock) != null && (
                <p className="col-span-2 text-xs text-slate-500 dark:text-slate-400">
                  On pace to spend <b className="num text-slate-700 dark:text-slate-200">{fmt(project(tot.spendingMinor, clock)!, 'LKR', { compactCents: true })}</b> this cycle
                </p>
              )}
            </div>
          </div>
        </Card>
      ) : null,

    alerts: () =>
      alerts.length > 0 ? (
        <Card key="alerts" className="overflow-hidden">
          <CardHeader title="Needs attention" action={alerts.length > 3 ? <Button size="sm" variant="ghost" onClick={() => setAlertsOpen(true)}>All {alerts.length}</Button> : undefined} />
          <Divided>
            {alerts.slice(0, 3).map(a => (
              <AlertRow key={a.id} a={a} />
            ))}
          </Divided>
        </Card>
      ) : null,

    upcoming: () => <Upcoming key="upcoming" onPayCard={setPayCard} />,

    cashflow: () => <Cashflow key="cashflow" />,

    spending: () => {
      const map = byCategory(periodTxns, 'expense', fx)
      const rows = [...map.entries()].filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1])
      const total = rows.reduce((s, [, v]) => s + v, 0)
      const top = rows.slice(0, 5)
      const rest = rows.slice(5).reduce((s, [, v]) => s + v, 0)
      const data = [...top.map(([id, v]) => ({ id, v, cat: d.catById.get(id) })), ...(rest ? [{ id: 'rest', v: rest, cat: undefined }] : [])]
      return (
        <Card key="spending">
          <CardHeader title="Where it went" sub="This cycle, by category" action={<Button size="sm" variant="ghost" onClick={() => go('insights')}>Details</Button>} />
          {total <= 0 ? (
            <EmptyState icon="chart" title="No spending yet" body="Expenses you add this cycle show up here." />
          ) : (
            <div className="flex items-center gap-4 px-4 pb-4">
              <div className="relative h-32 w-32 shrink-0">
                <ResponsiveContainer>
                  <PieChart>
                    <Pie data={data} dataKey="v" innerRadius="68%" outerRadius="100%" paddingAngle={2} stroke="none" isAnimationActive={false}>
                      {data.map(x => (
                        <Cell key={x.id} fill={x.cat?.color ?? '#94a3b8'} />
                      ))}
                    </Pie>
                  </PieChart>
                </ResponsiveContainer>
                <div className="absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-[10px] text-slate-500">Spent</span>
                  <span className="num text-sm font-semibold">{fmtShort(total)}</span>
                </div>
              </div>
              <ul className="min-w-0 flex-1 space-y-1.5">
                {data.map(x => (
                  <li key={x.id} className="flex items-center gap-2 text-xs">
                    <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: x.cat?.color ?? '#94a3b8' }} />
                    <span className="min-w-0 flex-1 truncate">{x.cat ? `${x.cat.emoji} ${x.cat.name}` : 'Everything else'}</span>
                    <span className="num font-medium">{Math.round((x.v / total) * 100)}%</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
      )
    },

    budgets: () => {
      const lines = budgetLines(categories, txns, periods, idx, fx).sort((a, b) => b.usage - a.usage)
      return (
        <Card key="budgets">
          <CardHeader
            title="Budgets"
            sub={clock && !period?.endDate ? `${clock.daysLeft} days left in this cycle` : undefined}
            action={<Button size="sm" variant="ghost" onClick={() => go('plan', 'budgets')}>{lines.length ? 'All' : 'Set up'}</Button>}
          />
          {lines.length === 0 ? (
            <EmptyState icon="target" title="No budgets yet" body="Give categories a monthly limit to see how you're tracking." />
          ) : (
            <div className="space-y-3 px-4 pb-4">
              {lines.slice(0, 4).map(b => (
                <div key={b.cat.id}>
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <span className="font-medium">{b.cat.emoji} {b.cat.name}</span>
                    <span className={`num ${b.remainingMinor < 0 ? 'font-semibold text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'}`}>
                      {b.remainingMinor < 0 ? `${fmt(-b.remainingMinor, 'LKR', { compactCents: true })} over` : `${fmt(b.remainingMinor, 'LKR', { compactCents: true })} left`}
                    </span>
                  </div>
                  <Progress value={b.usage} color={b.cat.color} />
                </div>
              ))}
            </div>
          )}
        </Card>
      )
    },

    goals: () => {
      const views = d.goals.filter(g => !g.archived).map(g => goalView(g, d.goalEntries, today))
      return (
        <Card key="goals">
          <CardHeader title="Savings goals" action={<Button size="sm" variant="ghost" onClick={() => go('plan', 'goals')}>{views.length ? 'All' : 'Create'}</Button>} />
          {views.length === 0 ? (
            <EmptyState icon="piggy" title="No goals yet" body="Emergency fund, a trip, a new bike — set a target and track it." />
          ) : (
            <div className="space-y-3 px-4 pb-4">
              {views.slice(0, 3).map(v => (
                <div key={v.goal.id}>
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <span className="font-medium">{v.goal.emoji} {v.goal.name}</span>
                    <span className="num text-slate-500 dark:text-slate-400">
                      {fmtShort(v.savedMinor)} / {fmtShort(v.goal.targetMinor)}
                    </span>
                  </div>
                  <Progress value={v.progress} color={v.goal.color} />
                </div>
              ))}
            </div>
          )}
        </Card>
      )
    },

    networth: () => {
      const hist = netWorthHistory(nwSaved, accounts, txns, fx, 6)
      const first = hist[0]?.netMinor
      const change = first != null ? nw.netMinor - first : null
      return (
        <Card key="networth" className="cursor-pointer" onClick={() => go('wealth', 'networth')}>
          <CardHeader title="Net worth" sub={`${fmtShort(nw.assetsMinor)} assets · ${fmtShort(nw.liabilitiesMinor)} owed`} />
          <div className="px-4">
            <p className="num text-2xl font-bold tracking-tight">{fmt(nw.netMinor, 'LKR', { compactCents: true })}</p>
            {change != null && hist.length > 1 && (
              <p className={`num text-xs font-medium ${change >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                {change >= 0 ? '▲' : '▼'} {fmt(Math.abs(change), 'LKR', { compactCents: true })} over {hist.length} months
              </p>
            )}
          </div>
          <div className="h-16 px-1 pb-2">
            {hist.length > 1 && (
              <ResponsiveContainer>
                <AreaChart data={hist} margin={{ top: 8, bottom: 0, left: 0, right: 0 }}>
                  <defs>
                    <linearGradient id="nwfill" x1="0" x2="0" y1="0" y2="1">
                      <stop offset="0" stopColor="var(--accent-500)" stopOpacity={0.25} />
                      <stop offset="1" stopColor="var(--accent-500)" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <Area dataKey="netMinor" stroke="var(--accent-500)" strokeWidth={2} fill="url(#nwfill)" isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>
      )
    },

    cards: () => {
      const rows = accounts
        .filter(a => a.type === 'credit' && !a.archived)
        .map(a => {
          const cur = a.currency ?? 'LKR'
          const spent = periodTxns
            .filter(t => t.accountId === a.id && t.type === 'expense' && !t.adjustment)
            .reduce((s, t) => s + convertMinor(t.amountMinor, t.currency, cur, fx), 0)
          return { a, cur, spent }
        })
        .filter(r => r.spent > 0)
      if (!rows.length) return null
      return (
        <Card key="cards" className="overflow-hidden">
          <CardHeader title="Card spending" sub="Charged this cycle" />
          <Divided>
            {rows.map(({ a, cur, spent }) => (
              <div key={a.id} className="flex items-center gap-3 px-4 py-2.5">
                <Glyph icon="card" color={a.color} size={34} />
                <span className="min-w-0 flex-1 truncate text-sm font-medium">
                  {a.name}
                  {a.numberHint && <span className="text-slate-400"> ···{a.numberHint}</span>}
                </span>
                <span className="num text-sm font-semibold">{fmt(spent, cur, { compactCents: true })}</span>
              </div>
            ))}
          </Divided>
        </Card>
      )
    },

    recent: () => {
      const recent = [...txns].sort((a, b) => (a.date === b.date ? b.createdAt - a.createdAt : b.date.localeCompare(a.date))).slice(0, 7)
      return (
        <Card key="recent" className="overflow-hidden md:col-span-2">
          <CardHeader title="Recent transactions" action={<Button size="sm" variant="ghost" onClick={() => go('activity')}>See all</Button>} />
          {recent.length === 0 ? (
            <EmptyState icon="receipt" title="Nothing here yet" body="Add your first expense or income to get started." action={<Button icon="plus" onClick={() => openAdd()}>Add transaction</Button>} />
          ) : (
            <Divided className="pb-1">
              {recent.map(t => (
                <div key={t.id}>
                  <TxnRow t={t} onClick={() => openTxn(t)} />
                </div>
              ))}
            </Divided>
          )}
        </Card>
      )
    }
  }

  return (
    <div>
      <header className="mb-5 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm text-slate-500 dark:text-slate-400">{greeting}</p>
          <h1 className="text-2xl font-bold tracking-tight md:text-[28px]">Overview</h1>
        </div>
        <div className="flex items-center">
          <IconButton icon="search" label="Search (/)" onClick={() => go('activity', 'search')} />
          <IconButton icon="inbox" label="SMS import" badge={pendingCount} onClick={openSms} />
          <IconButton icon="bell" label="Alerts & reminders" badge={alerts.filter(a => a.tone !== 'info').length + dueReminderCount} onClick={() => setAlertsOpen(true)} />
          <IconButton icon="layers" label="Customize home" onClick={() => setCustomize(true)} />
          <IconButton icon="settings" label="Settings" className="md:hidden" onClick={() => go('settings')} />
        </div>
      </header>

      <QuickAdd />

      <div className="grid gap-4 md:grid-cols-2">{widgets.map(id => W[id]?.())}</div>

      <div className="mt-4 grid grid-cols-2 gap-3 md:hidden">
        <Shortcut icon="bars" label="Insights" onClick={() => go('insights')} />
        <Shortcut icon="calendar" label="Calendar" onClick={() => go('calendar')} />
        <Shortcut icon="tasks" label="Tasks" onClick={() => go('tasks')} />
        <Shortcut icon="settings" label="Settings" onClick={() => go('settings')} />
      </div>

      {payCard && <CardPayFlow account={payCard} onClose={() => setPayCard(null)} />}
      {alertsOpen && (
        <Sheet title="Alerts" onClose={() => setAlertsOpen(false)}>
          {alerts.length === 0 ? (
            <EmptyState icon="check" title="All clear" body="No overdue bills, budget overruns or unusual spending right now." />
          ) : (
            <Card className="mb-4 overflow-hidden">
              <Divided>
                {alerts.map(a => (
                  <AlertRow key={a.id} a={a} onNavigate={() => setAlertsOpen(false)} />
                ))}
              </Divided>
            </Card>
          )}
          <Button variant="secondary" className="w-full" icon="bell" onClick={() => { setAlertsOpen(false); openReminders() }}>
            Reminders{dueReminderCount ? ` · ${dueReminderCount} due` : ''}
          </Button>
          <p className="mt-3 text-center text-xs text-slate-500">Choose which alerts appear in Settings → Notifications.</p>
        </Sheet>
      )}
      {customize && <CustomizeSheet current={widgets} onClose={() => setCustomize(false)} />}
    </div>
  )
}

function Mini({ label, value, tone, delta, invert }: { label: string; value: string; tone?: 'pos' | 'neg'; delta?: number | null; invert?: boolean }) {
  const good = delta == null ? null : invert ? delta <= 0 : delta >= 0
  return (
    <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/50">
      <p className="text-[11px] text-slate-500 dark:text-slate-400">{label}</p>
      <p className={`num text-base font-semibold ${tone === 'pos' ? 'text-emerald-600 dark:text-emerald-400' : tone === 'neg' ? 'text-rose-600 dark:text-rose-400' : ''}`}>{value}</p>
      {delta != null && delta !== 0 && (
        <p className={`num text-[10px] font-medium ${good ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
          {delta > 0 ? '▲' : '▼'} {fmtShort(Math.abs(delta))} vs last
        </p>
      )}
    </div>
  )
}

function AlertRow({ a, onNavigate }: { a: ReturnType<typeof computeAlerts>[number]; onNavigate?: () => void }) {
  const color = a.tone === 'neg' ? '#e11d48' : a.tone === 'warn' ? '#d97706' : '#0284c7'
  return (
    <button
      onClick={() => {
        onNavigate?.()
        if (a.to) go(a.to.route, a.to.sub)
      }}
      className="flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-slate-50 dark:hover:bg-slate-800/40"
    >
      <Glyph icon={a.icon} color={color} size={34} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{a.title}</span>
        <span className="block truncate text-xs text-slate-500 dark:text-slate-400">{a.body}</span>
      </span>
      <Icon name="chevronRight" size={16} className="text-slate-400" />
    </button>
  )
}

function Upcoming({ onPayCard }: { onPayCard: (a: Account) => void }) {
  const d = useFinance()
  const until = addDaysISO(todayISO(), 14)
  const items = dueRecurring(d, until)
  const cards = cardDues(d)
  if (!items.length && !cards.length)
    return (
      <Card>
        <CardHeader title="Upcoming" sub="Next 14 days" action={<Button size="sm" variant="ghost" onClick={() => go('plan', 'bills')}>Bills</Button>} />
        <EmptyState icon="calendar" title="Nothing due soon" body="Add bills and subscriptions under Plan to see them here." />
      </Card>
    )
  return (
    <Card className="overflow-hidden">
      <CardHeader title="Upcoming" sub="Next 14 days" action={<Button size="sm" variant="ghost" onClick={() => go('calendar')}>Calendar</Button>} />
      <Divided>
        {cards.map(c => {
          const days = daysUntil(c.dueDate)
          return (
            <div key={c.account.id} className="flex items-center gap-3 px-4 py-2.5">
              <Glyph icon="card" color={c.account.color} size={34} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{c.account.name} bill</p>
                <p className={`text-xs ${days <= 5 ? 'font-medium text-amber-600 dark:text-amber-400' : 'text-slate-500 dark:text-slate-400'}`}>
                  {fmt(c.dueMinor, c.currency, { compactCents: true })} · due {shortDate(c.dueDate)}
                </p>
              </div>
              <Button
                size="sm"
                variant="ghost"
                onClick={async () => {
                  await db.accounts.update(c.account.id, { lastPaidMonth: currentMonth(), statementMinor: undefined })
                  toast('Hidden until next month', { action: { label: 'Undo', run: () => db.accounts.where('id').equals(c.account.id).modify(a => void delete a.lastPaidMonth) } })
                }}
              >
                Dismiss
              </Button>
              <Button size="sm" onClick={() => onPayCard(c.account)}>Pay</Button>
            </div>
          )
        })}
        {items.map(r => {
          const days = daysUntil(r.nextDue)
          const when = days < 0 ? `overdue · ${friendlyDate(r.nextDue)}` : days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`
          return (
            <div key={r.id} className="flex items-center gap-3 px-4 py-2.5">
              <Glyph emoji={d.catById.get(r.categoryId)?.emoji ?? '🔁'} color={d.catById.get(r.categoryId)?.color} size={34} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{r.name}</p>
                <p className={`text-xs ${days < 0 ? 'font-medium text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'}`}>
                  {r.kind === 'income' ? '+' : ''}
                  {fmt(r.amountMinor, r.currency, { compactCents: true })} · {when}
                </p>
              </div>
              <Button size="sm" variant="ghost" onClick={async () => { await skipRecurring(r); toast(`Skipped ${r.name}`) }}>
                Skip
              </Button>
              <Button
                size="sm"
                onClick={async () => {
                  if (r.kind === 'income') {
                    openAdd({ type: 'income', amount: (r.amountMinor / 100).toFixed(2), currency: r.currency, categoryId: r.categoryId, accountId: r.accountId, note: r.name, recurringId: r.id })
                    return
                  }
                  await logRecurring(r)
                  toast(`Logged ${r.name}`)
                }}
              >
                {r.kind === 'income' ? 'Receive' : 'Pay'}
              </Button>
            </div>
          )
        })}
      </Divided>
    </Card>
  )
}

function Cashflow() {
  const { txns, fx } = useFinance()
  const data = useMemo(
    () =>
      monthlySeries(txns, currentMonth(), 6, fx).map(m => ({
        ...m,
        label: new Date(`${m.month}-01T00:00:00`).toLocaleString('en-US', { month: 'short' }),
        income: m.earningMinor / 100,
        spending: m.spendingMinor / 100
      })),
    [txns, fx]
  )
  const avgSave = data.filter(m => m.earningMinor > 0)
  const rate = avgSave.length ? Math.round(avgSave.reduce((s, m) => s + (m.savingsRate ?? 0), 0) / avgSave.length) : null
  return (
    <Card>
      <CardHeader title="Income vs spending" sub={`Last 6 calendar months${rate != null ? ` · avg savings rate ${rate}%` : ''}`} />
      <div className="h-40 px-2 pb-3">
        <ResponsiveContainer>
          <BarChart data={data} barGap={2} margin={{ top: 4, right: 8, left: 8, bottom: 0 }}>
            <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fontSize: 11, fill: '#94a3b8' }} />
            <Tooltip
              cursor={{ fill: 'rgba(148,163,184,0.12)' }}
              contentStyle={{ borderRadius: 12, border: 'none', fontSize: 12, boxShadow: '0 8px 24px rgba(0,0,0,.15)' }}
              formatter={(v, name) => [fmt(Math.round(Number(v) * 100), 'LKR', { compactCents: true }), name === 'income' ? 'Income' : 'Spending']}
            />
            <Bar dataKey="income" fill="#10b981" radius={[4, 4, 0, 0]} maxBarSize={18} isAnimationActive={false} />
            <Bar dataKey="spending" fill="var(--accent-500)" radius={[4, 4, 0, 0]} maxBarSize={18} isAnimationActive={false} />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <div className="flex gap-4 px-4 pb-4 text-[11px] text-slate-500">
        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-emerald-500" /> Income</span>
        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm bg-accent-500" /> Spending</span>
      </div>
    </Card>
  )
}

/** One-tap entry from saved templates, plus the fastest path to a blank form. */
function QuickAdd() {
  const { templates, catById } = useFinance()
  const top = [...templates].sort((a, b) => b.uses - a.uses).slice(0, 6)
  return (
    <div className={top.length ? '-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1 md:mx-0 md:px-0' : 'mb-4 grid grid-cols-3 gap-2 md:flex'}>
      <button onClick={() => openAdd({ type: 'expense' })} className="flex shrink-0 items-center justify-center gap-2 rounded-xl bg-white px-3 py-2 text-sm font-medium card md:justify-start hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800">
        <Icon name="arrowUp" size={16} className="text-rose-500" /> Expense
      </button>
      <button onClick={() => openAdd({ type: 'income' })} className="flex shrink-0 items-center justify-center gap-2 rounded-xl bg-white px-3 py-2 text-sm font-medium card md:justify-start hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800">
        <Icon name="arrowDown" size={16} className="text-emerald-500" /> Income
      </button>
      <button onClick={() => openAdd({ type: 'transfer' })} className="flex shrink-0 items-center justify-center gap-2 rounded-xl bg-white px-3 py-2 text-sm font-medium card md:justify-start hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800">
        <Icon name="transfer" size={16} className="text-sky-500" /> Transfer
      </button>
      {top.map(t => (
        <button
          key={t.id}
          onClick={() => {
            db.templates.update(t.id, { uses: t.uses + 1 })
            openAdd({
              type: t.type,
              amount: t.amountMinor ? (t.amountMinor / 100).toFixed(2) : undefined,
              currency: t.currency,
              categoryId: t.categoryId || undefined,
              accountId: t.accountId,
              toAccountId: t.toAccountId,
              note: t.note,
              merchant: t.merchant,
              tags: t.tags
            })
          }}
          className="flex shrink-0 items-center justify-center gap-2 rounded-xl bg-white px-3 py-2 text-sm font-medium card md:justify-start hover:bg-slate-50 dark:bg-slate-900 dark:hover:bg-slate-800"
        >
          <span>{catById.get(t.categoryId)?.emoji ?? '⚡'}</span>
          {t.name}
          {t.amountMinor ? <span className="num text-xs text-slate-500">{fmtShort(t.amountMinor, t.currency)}</span> : null}
        </button>
      ))}
    </div>
  )
}

function Shortcut({ icon, label, onClick }: { icon: Parameters<typeof Icon>[0]['name']; label: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="surface flex items-center gap-3 p-3 text-left text-sm font-medium hover:bg-slate-50 dark:hover:bg-slate-800">
      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent-500/10 text-accent-600 dark:text-accent-400">
        <Icon name={icon} size={18} />
      </span>
      {label}
    </button>
  )
}

function CustomizeSheet({ current, onClose }: { current: WidgetId[]; onClose: () => void }) {
  const [list, setList] = useState<WidgetId[]>(current)
  const hidden = WIDGETS.filter(w => !list.includes(w.id))
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir
    if (j < 0 || j >= list.length) return
    const next = [...list]
    ;[next[i], next[j]] = [next[j], next[i]]
    setList(next)
  }
  async function save() {
    await db.settings.update('app', { widgets: list })
    toast('Home updated')
    onClose()
  }
  return (
    <Sheet title="Customize Home" onClose={onClose}>
      <p className="mb-3 text-sm text-slate-500">Reorder or hide cards. Hidden cards can be added back below.</p>
      <Card className="mb-4 overflow-hidden">
        <Divided>
          {list.map((id, i) => (
            <div key={id} className="flex items-center gap-2 px-3 py-2">
              <span className="flex-1 text-sm font-medium">{WIDGETS.find(w => w.id === id)?.label}</span>
              <IconButton icon="chevronLeft" label="Move up" className="h-8 w-8 rotate-90" onClick={() => move(i, -1)} disabled={i === 0} />
              <IconButton icon="chevronRight" label="Move down" className="h-8 w-8 rotate-90" onClick={() => move(i, 1)} disabled={i === list.length - 1} />
              <IconButton icon="eyeOff" label="Hide" className="h-8 w-8" onClick={() => setList(list.filter(x => x !== id))} />
            </div>
          ))}
        </Divided>
      </Card>
      {hidden.length > 0 && (
        <>
          <p className="eyebrow mb-2">Hidden</p>
          <div className="mb-4 flex flex-wrap gap-2">
            {hidden.map(w => (
              <Button key={w.id} size="sm" variant="secondary" icon="plus" onClick={() => setList([...list, w.id])}>
                {w.label}
              </Button>
            ))}
          </div>
        </>
      )}
      <div className="flex gap-2">
        <Button variant="secondary" className="flex-1" onClick={() => setList(DEFAULT_WIDGETS)}>Reset</Button>
        <Button className="flex-1" onClick={save}>Save</Button>
      </div>
    </Sheet>
  )
}

function HomeSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading">
      <div className="skeleton h-8 w-40" />
      <div className="skeleton h-44 w-full rounded-2xl" />
      <div className="grid gap-4 md:grid-cols-2">
        <div className="skeleton h-40 rounded-2xl" />
        <div className="skeleton h-40 rounded-2xl" />
      </div>
    </div>
  )
}
