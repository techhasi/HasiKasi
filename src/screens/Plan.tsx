import { useMemo, useState } from 'react'
import { type Category, type Goal, type Recurring, type RecurringKind } from '../db/db'
import { useFinance } from '../lib/data'
import { go } from '../lib/route'
import { fmt, toLKR } from '../lib/money'
import { budgetLines, byCategory, cycleClock, inPeriod, project } from '../lib/ledger'
import { advanceSchedule, isActive, isOutflow, logRecurring, monthlyEquivalent, scheduleLabel, skipRecurring } from '../lib/recurring'
import { goalView } from '../lib/goals'
import { daysUntil, periodLabel, shortDate, todayISO } from '../lib/dates'
import { sortCats } from '../lib/categories'
import { toast } from '../ui/feedback'
import { Badge, Button, Card, CardHeader, EmptyState, Glyph, PageHeader, Progress, Segmented, Stat, Stepper } from '../ui/kit'
import BudgetSheet from '../components/BudgetSheet'
import CategoriesSheet from '../components/CategoriesSheet'
import CategoryTxnsSheet from '../components/CategoryTxnsSheet'
import RecurringSheet from '../components/RecurringSheet'
import { GoalDetailSheet, GoalEditSheet } from '../components/GoalSheet'

type Tab = 'budgets' | 'bills' | 'goals'
const TABS: { id: Tab; label: string }[] = [
  { id: 'budgets', label: 'Budgets' },
  { id: 'bills', label: 'Bills & income' },
  { id: 'goals', label: 'Goals' }
]

export default function Plan({ sub }: { sub?: string }) {
  const tab: Tab = TABS.some(t => t.id === sub) ? (sub as Tab) : 'budgets'
  return (
    <div>
      <PageHeader title="Plan" sub="Budgets, recurring money and savings goals" />
      <Segmented className="mb-5" value={tab} onChange={v => go('plan', v)} options={TABS} />
      {tab === 'budgets' && <BudgetsTab />}
      {tab === 'bills' && <BillsTab />}
      {tab === 'goals' && <GoalsTab />}
    </div>
  )
}

// ── Budgets ──

function BudgetsTab() {
  const { categories, txns, periods, fx, loaded } = useFinance()
  const [offset, setOffset] = useState(0)
  const idx = Math.max(0, periods.length - 1 - offset)
  const period = periods[idx]
  const prevPeriod = idx > 0 ? periods[idx - 1] : undefined
  const [editing, setEditing] = useState<{ cat: Category; spent: number } | null>(null)
  const [viewing, setViewing] = useState<Category | null>(null)
  const [catsOpen, setCatsOpen] = useState(false)

  const lines = useMemo(() => budgetLines(categories, txns, periods, idx, fx), [categories, txns, periods, idx, fx])
  const spent = useMemo(() => (period ? byCategory(inPeriod(txns, period), 'expense', fx) : new Map<string, number>()), [txns, period, fx])
  const prevSpent = useMemo(() => (prevPeriod ? byCategory(inPeriod(txns, prevPeriod), 'expense', fx) : new Map<string, number>()), [txns, prevPeriod, fx])
  const clock = period ? cycleClock(period, periods, todayISO()) : null

  const totalAvail = lines.reduce((s, l) => s + l.availableMinor, 0)
  const totalSpent = lines.reduce((s, l) => s + l.spentMinor, 0)
  const left = totalAvail - totalSpent
  const forecast = clock ? project(totalSpent, clock) : null
  const perDay = clock && clock.daysLeft > 0 && left > 0 ? Math.floor(left / clock.daysLeft) : null
  const unbudgeted = sortCats(categories.filter(c => c.kind === 'expense' && !c.archived && !(c.budgetMinor && c.budgetMinor > 0)))

  if (loaded && !period) {
    return (
      <Card>
        <EmptyState icon="target" title="No budget cycle yet" body="Your first cycle starts when you log a salary, or from your first transaction." />
      </Card>
    )
  }

  return (
    <div className="space-y-4">
      <Stepper
        label={period ? periodLabel(period.startDate, period.endDate) : '…'}
        onPrev={() => setOffset(o => Math.min(o + 1, periods.length - 1))}
        onNext={() => setOffset(o => Math.max(0, o - 1))}
        prevDisabled={offset >= periods.length - 1}
        nextDisabled={offset === 0}
        badge={clock && clock.daysLeft > 0 ? <Badge>{clock.daysLeft} days left</Badge> : undefined}
      />

      {lines.length > 0 && (
        <Card className="p-5">
          <div className="mb-3 flex items-end justify-between gap-4">
            <div>
              <p className="eyebrow">{left >= 0 ? 'Left to spend' : 'Over budget'}</p>
              <p className={`num text-3xl font-bold ${left < 0 ? 'text-rose-500' : ''}`}>{fmt(Math.abs(left), 'LKR', { compactCents: true })}</p>
            </div>
            <p className="num text-right text-sm text-slate-500">
              {fmt(totalSpent, 'LKR', { compactCents: true })}
              <br />
              of {fmt(totalAvail, 'LKR', { compactCents: true })}
            </p>
          </div>
          <Progress value={totalAvail > 0 ? totalSpent / totalAvail : 1} height={8} />
          {clock && clock.daysLeft > 0 && <p className="mt-1 text-[11px] text-slate-500">Day {clock.day} of ~{clock.length}</p>}
          <div className="mt-3 grid grid-cols-2 gap-3 text-sm">
            {perDay !== null && <Stat label="Safe per day" value={fmt(perDay, 'LKR', { compactCents: true })} />}
            {forecast !== null && offset === 0 && (
              <Stat label="Forecast at this pace" value={fmt(forecast, 'LKR', { compactCents: true })} tone={forecast > totalAvail ? 'neg' : 'pos'} sub={forecast > totalAvail ? `${fmt(forecast - totalAvail, 'LKR', { compactCents: true })} over` : 'within budget'} />
            )}
          </div>
        </Card>
      )}

      <Card className="p-4">
        <CardHeader
          title="Budgeted categories"
          action={
            <Button size="sm" variant="ghost" onClick={() => setCatsOpen(true)}>
              Categories
            </Button>
          }
        />
        {lines.length === 0 ? (
          <EmptyState icon="target" title="No budgets yet" body="Tap a category below to give it a limit for each salary cycle." />
        ) : (
          <ul className="space-y-4">
            {lines
              .sort((a, b) => b.usage - a.usage)
              .map(l => {
                const last = prevSpent.get(l.cat.id) ?? 0
                const proj = clock && offset === 0 ? project(l.spentMinor, clock) : null
                return (
                  <li key={l.cat.id}>
                    <button className="w-full text-left" onClick={() => setViewing(l.cat)}>
                      <div className="mb-1.5 flex items-center gap-3">
                        <Glyph emoji={l.cat.emoji} color={l.cat.color} size={34} />
                        <div className="min-w-0 flex-1">
                          <p className="flex items-center gap-1.5 truncate text-sm font-medium">
                            {l.cat.name}
                            {l.cat.rollover && <Badge tone="accent">rollover</Badge>}
                          </p>
                          <p className="text-xs text-slate-500">
                            {l.remainingMinor >= 0 ? `${fmt(l.remainingMinor, 'LKR', { compactCents: true })} left` : `${fmt(-l.remainingMinor, 'LKR', { compactCents: true })} over`}
                            {l.carryMinor !== 0 && ` · ${l.carryMinor > 0 ? '+' : '−'}${fmt(Math.abs(l.carryMinor), 'LKR', { compactCents: true })} carried`}
                            {prevPeriod && ` · last cycle ${fmt(last, 'LKR', { compactCents: true })}`}
                          </p>
                        </div>
                        <p className="num text-right text-sm">
                          <span className="font-semibold">{fmt(l.spentMinor, 'LKR', { compactCents: true })}</span>
                          <span className="block text-xs text-slate-500">/ {fmt(l.availableMinor, 'LKR', { compactCents: true })}</span>
                        </p>
                      </div>
                      <Progress value={l.usage} />
                      {proj !== null && proj > l.availableMinor && l.usage < 1 && (
                        <p className="mt-1 text-[11px] text-amber-600 dark:text-amber-400">On pace for {fmt(proj, 'LKR', { compactCents: true })}, over by the cycle end</p>
                      )}
                    </button>
                    <button className="mt-1 text-[11px] font-semibold text-accent-600 dark:text-accent-400" onClick={() => setEditing({ cat: l.cat, spent: l.spentMinor })}>
                      Edit limit
                    </button>
                  </li>
                )
              })}
          </ul>
        )}
      </Card>

      {unbudgeted.length > 0 && (
        <Card className="p-4">
          <CardHeader title="No budget set" sub="Spending this cycle" />
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {unbudgeted.map(c => (
              <button key={c.id} onClick={() => setEditing({ cat: c, spent: spent.get(c.id) ?? 0 })} className="flex items-center gap-2 rounded-xl border border-slate-100 p-2.5 text-left hover:border-accent-300 dark:border-slate-800">
                <span className="text-lg">{c.emoji}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-medium">{c.name}</span>
                  <span className="num block text-[11px] text-slate-500">{fmt(spent.get(c.id) ?? 0, 'LKR', { compactCents: true })}</span>
                </span>
                <span className="text-xs font-bold text-accent-600">+</span>
              </button>
            ))}
          </div>
        </Card>
      )}

      {editing && <BudgetSheet category={editing.cat} spentMinor={editing.spent} onClose={() => setEditing(null)} />}
      {viewing && period && <CategoryTxnsSheet category={viewing} period={period} onClose={() => setViewing(null)} />}
      {catsOpen && <CategoriesSheet onClose={() => setCatsOpen(false)} />}
    </div>
  )
}

// ── Bills, subscriptions, loans, income ──

const KIND_LABEL: Record<RecurringKind, string> = { subscription: 'Subscriptions', bill: 'Bills', loan: 'Loans', income: 'Expected income' }
const KIND_EMOJI: Record<RecurringKind, string> = { subscription: '🔁', bill: '🧾', loan: '🏦', income: '💰' }

function BillsTab() {
  const { recurring, fx, accById, loaded } = useFinance()
  const [editing, setEditing] = useState<{ edit?: Recurring; kind?: RecurringKind } | null>(null)
  const [showCancelled, setShowCancelled] = useState(false)
  const active = recurring.filter(isActive)
  const inactive = recurring.filter(r => !isActive(r))

  const monthlyOut = active.filter(r => isOutflow(r.kind)).reduce((s, r) => s + toLKR(monthlyEquivalent(r), r.currency, fx), 0)
  const monthlyIn = active.filter(r => !isOutflow(r.kind)).reduce((s, r) => s + toLKR(monthlyEquivalent(r), r.currency, fx), 0)
  const subsMonthly = active.filter(r => r.kind === 'subscription').reduce((s, r) => s + toLKR(monthlyEquivalent(r), r.currency, fx), 0)

  const row = (r: Recurring) => {
    const days = daysUntil(r.nextDue)
    const live = isActive(r)
    const acc = accById.get(r.accountId)
    const lastPrice = r.priceHistory?.[r.priceHistory.length - 1]
    return (
      <li key={r.id} className={`flex items-center gap-3 p-3.5 ${live ? '' : 'opacity-60'}`}>
        <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => setEditing({ edit: r })}>
          <Glyph emoji={KIND_EMOJI[r.kind]} color={r.kind === 'income' ? '#10b981' : '#6366f1'} size={38} />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{r.name}</p>
            <p className="truncate text-xs text-slate-500">
              {scheduleLabel(r)}
              {live ? ` · next ${shortDate(r.nextDue)}` : r.cancelledAt ? ` · cancelled ${shortDate(r.cancelledAt)}` : ' · finished'}
              {acc && ` · ${acc.name}`}
            </p>
          </div>
          <div className="text-right">
            <p className={`num text-sm font-semibold ${r.kind === 'income' ? 'text-emerald-600 dark:text-emerald-400' : ''}`}>{fmt(r.amountMinor, r.currency, { compactCents: true })}</p>
            {lastPrice && lastPrice.amountMinor !== r.amountMinor && (
              <p className={`text-[11px] ${r.amountMinor > lastPrice.amountMinor ? 'text-rose-500' : 'text-emerald-600'}`}>
                {r.amountMinor > lastPrice.amountMinor ? '▲' : '▼'} was {fmt(lastPrice.amountMinor, r.currency, { compactCents: true })}
              </p>
            )}
            {live && days <= 3 && <Badge tone={days < 0 ? 'neg' : 'warn'}>{days < 0 ? `${-days}d overdue` : days === 0 ? 'today' : `in ${days}d`}</Badge>}
          </div>
        </button>
        {live && days <= 7 && (
          <div className="flex shrink-0 flex-col gap-1">
            <Button
              size="sm"
              onClick={async () => {
                await logRecurring(r)
                toast(`${r.kind === 'income' ? 'Received' : 'Paid'} ${r.name}`)
              }}
            >
              {r.kind === 'income' ? 'Got it' : 'Pay'}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={async () => {
                await skipRecurring(r)
                toast(`Skipped to ${shortDate(advanceSchedule(r))}`)
              }}
            >
              Skip
            </Button>
          </div>
        )}
      </li>
    )
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Card className="p-4">
          <Stat label="Out / month" value={fmt(monthlyOut, 'LKR', { compactCents: true })} sub={`${fmt(monthlyOut * 12, 'LKR', { compactCents: true })} a year`} />
        </Card>
        <Card className="p-4">
          <Stat label="In / month" value={fmt(monthlyIn, 'LKR', { compactCents: true })} tone="pos" />
        </Card>
        <Card className="col-span-2 p-4 sm:col-span-1">
          <Stat label="Subscriptions" value={fmt(subsMonthly, 'LKR', { compactCents: true })} sub="per month" />
        </Card>
      </div>
      <div className="flex justify-end">
        <Button size="sm" icon="plus" onClick={() => setEditing({})}>
          Add
        </Button>
      </div>
      {loaded && recurring.length === 0 && (
        <Card>
          <EmptyState icon="repeat" title="Nothing recurring yet" body="Add rent, utilities, subscriptions, loan instalments or your salary. Due items show up on Home and in the calendar." action={<Button onClick={() => setEditing({})}>Add recurring</Button>} />
        </Card>
      )}
      {(['bill', 'subscription', 'loan', 'income'] as RecurringKind[]).map(k => {
        const list = active.filter(r => r.kind === k)
        if (!list.length) return null
        const perMonth = list.reduce((s, r) => s + toLKR(monthlyEquivalent(r), r.currency, fx), 0)
        return (
          <Card key={k} className="overflow-hidden">
            <div className="flex items-center justify-between px-4 pt-4">
              <h3 className="text-sm font-semibold">{KIND_LABEL[k]}</h3>
              <span className="num text-xs text-slate-500">≈ {fmt(perMonth, 'LKR', { compactCents: true })}/mo</span>
            </div>
            <ul className="divide-y divide-slate-100 dark:divide-slate-800">{list.map(row)}</ul>
          </Card>
        )
      })}
      {inactive.length > 0 && (
        <div>
          <button onClick={() => setShowCancelled(s => !s)} className="mb-2 text-xs font-semibold text-accent-600 dark:text-accent-400">
            {showCancelled ? 'Hide' : 'Show'} {inactive.length} cancelled or finished
          </button>
          {showCancelled && (
            <Card className="overflow-hidden">
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">{inactive.map(row)}</ul>
            </Card>
          )}
        </div>
      )}
      {editing && <RecurringSheet edit={editing.edit} defaultKind={editing.kind} onClose={() => setEditing(null)} />}
    </div>
  )
}

// ── Goals ──

function GoalsTab() {
  const { goals, goalEntries, loaded } = useFinance()
  const [editing, setEditing] = useState<{ edit?: Goal } | null>(null)
  const [viewing, setViewing] = useState<Goal | null>(null)
  const [showArchived, setShowArchived] = useState(false)
  const today = todayISO()
  const views = useMemo(() => goals.filter(g => showArchived || !g.archived).map(g => goalView(g, goalEntries, today)), [goals, goalEntries, today, showArchived])
  const totalSaved = views.reduce((s, v) => s + v.savedMinor, 0)
  const totalTarget = views.reduce((s, v) => s + v.goal.targetMinor, 0)
  const archived = goals.filter(g => g.archived).length

  return (
    <div className="space-y-4">
      {views.length > 0 && (
        <Card className="p-5">
          <p className="eyebrow">Saved toward goals</p>
          <p className="num text-3xl font-bold">{fmt(totalSaved, 'LKR', { compactCents: true })}</p>
          <p className="mb-3 text-sm text-slate-500">of {fmt(totalTarget, 'LKR', { compactCents: true })}</p>
          <Progress value={totalTarget ? totalSaved / totalTarget : 0} height={8} color="#10b981" />
        </Card>
      )}
      <div className="flex justify-end">
        <Button size="sm" icon="plus" onClick={() => setEditing({})}>
          New goal
        </Button>
      </div>
      {loaded && views.length === 0 ? (
        <Card>
          <EmptyState icon="piggy" title="No goals yet" body="Set a target like an emergency fund or a trip, then log contributions to track progress and an ETA." action={<Button onClick={() => setEditing({})}>Create a goal</Button>} />
        </Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-2">
          {views.map(v => {
            const behind = v.monthlyNeededMinor != null && v.pace < v.monthlyNeededMinor && !v.done
            const overdue = v.goal.targetDate && v.goal.targetDate < today && !v.done
            return (
              <Card key={v.goal.id} as="div" className={`cursor-pointer p-4 hover:border-accent-300 ${v.goal.archived ? 'opacity-60' : ''}`} onClick={() => setViewing(v.goal)}>
                <div className="mb-3 flex items-center gap-3">
                  <Glyph emoji={v.goal.emoji} color={v.goal.color} size={42} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{v.goal.name}</p>
                    <p className="text-xs text-slate-500">{v.goal.targetDate ? `by ${shortDate(v.goal.targetDate)}` : 'no deadline'}</p>
                  </div>
                  {v.done ? <Badge tone="pos">Reached</Badge> : overdue ? <Badge tone="neg">Past date</Badge> : behind ? <Badge tone="warn">Behind</Badge> : null}
                </div>
                <Progress value={v.progress} color={v.goal.color} height={8} />
                <div className="mt-2 flex justify-between text-xs">
                  <span className="num font-medium">
                    {fmt(v.savedMinor, 'LKR', { compactCents: true })} <span className="text-slate-500">/ {fmt(v.goal.targetMinor, 'LKR', { compactCents: true })}</span>
                  </span>
                  <span className="text-slate-500">
                    {v.done ? '🎉' : v.monthlyNeededMinor != null ? `${fmt(v.monthlyNeededMinor, 'LKR', { compactCents: true })}/mo needed` : v.eta ? `ETA ${shortDate(v.eta)}` : `${Math.round(v.progress * 100)}%`}
                  </span>
                </div>
              </Card>
            )
          })}
        </div>
      )}
      {archived > 0 && (
        <button onClick={() => setShowArchived(s => !s)} className="text-xs font-semibold text-accent-600 dark:text-accent-400">
          {showArchived ? 'Hide' : 'Show'} {archived} archived
        </button>
      )}
      {viewing && (
        <GoalDetailSheet
          goal={goals.find(g => g.id === viewing.id) ?? viewing}
          onClose={() => setViewing(null)}
          onEdit={() => {
            setEditing({ edit: goals.find(g => g.id === viewing.id) ?? viewing })
            setViewing(null)
          }}
        />
      )}
      {editing && <GoalEditSheet edit={editing.edit} onClose={() => setEditing(null)} />}
    </div>
  )
}
