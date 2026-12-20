import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, type Recurring } from '../db/db'
import { useFinance } from '../lib/data'
import { fmt, toLKR } from '../lib/money'
import { addMonths, partsOf } from '../lib/ledger'
import { isActive, occurrences } from '../lib/recurring'
import { cardDues } from '../lib/upcoming'
import { addDaysISO, friendlyDate, todayISO } from '../lib/dates'
import { openReminders } from '../lib/sheets'
import { Badge, Button, Card, EmptyState, PageHeader, Segmented, Stepper } from '../ui/kit'
import RecurringSheet from '../components/RecurringSheet'

type EventKind = 'bill' | 'income' | 'card' | 'goal' | 'fd' | 'reminder'
interface CalEvent {
  date: string
  kind: EventKind
  title: string
  /** LKR minor; positive = money in */
  minor?: number
  rec?: Recurring
  done?: boolean
}

const KIND_STYLE: Record<EventKind, { dot: string; label: string }> = {
  bill: { dot: 'bg-rose-500', label: 'Bill' },
  income: { dot: 'bg-emerald-500', label: 'Income' },
  card: { dot: 'bg-amber-500', label: 'Card due' },
  goal: { dot: 'bg-violet-500', label: 'Goal' },
  fd: { dot: 'bg-cyan-500', label: 'FD matures' },
  reminder: { dot: 'bg-slate-400', label: 'Reminder' }
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

export default function CalendarScreen() {
  const d = useFinance()
  const { recurring, goals, investments, txns, fx } = d
  const reminders = useLiveQuery(() => db.reminders.toArray(), [], [])
  const today = todayISO()
  const [view, setView] = useState<'month' | 'agenda'>('month')
  const [month, setMonth] = useState(today.slice(0, 7))
  const [selected, setSelected] = useState(today)
  const [editing, setEditing] = useState<Recurring | null>(null)

  // Events from the start of the shown month through the agenda horizon
  const horizon = useMemo(() => {
    const monthEnd = addDaysISO(`${addMonths(month, 1)}-01`, -1)
    const agendaEnd = addDaysISO(today, 60)
    return monthEnd > agendaEnd ? monthEnd : agendaEnd
  }, [month, today])

  const events = useMemo(() => {
    const out: CalEvent[] = []
    for (const r of recurring.filter(isActive)) {
      for (const date of occurrences(r, horizon)) {
        const lkr = toLKR(r.amountMinor, r.currency, fx)
        out.push({ date, kind: r.kind === 'income' ? 'income' : 'bill', title: r.name, minor: r.kind === 'income' ? lkr : -lkr, rec: r })
      }
    }
    for (const c of cardDues(d)) out.push({ date: c.dueDate, kind: 'card', title: `${c.account.name} statement`, minor: -toLKR(c.dueMinor, c.currency, fx) })
    for (const g of goals) if (g.targetDate && !g.archived) out.push({ date: g.targetDate, kind: 'goal', title: `${g.emoji} ${g.name} target` })
    for (const i of investments) if (i.type === 'fd' && i.maturityDate) out.push({ date: i.maturityDate, kind: 'fd', title: i.name })
    for (const r of reminders) out.push({ date: r.date, kind: 'reminder', title: r.title, done: r.done })
    return out.sort((a, b) => a.date.localeCompare(b.date))
  }, [recurring, horizon, fx, d, goals, investments, reminders])

  const byDate = useMemo(() => {
    const m = new Map<string, CalEvent[]>()
    for (const e of events) m.set(e.date, [...(m.get(e.date) ?? []), e])
    return m
  }, [events])

  // Actual spending per day, for past days in the grid
  const spentByDate = useMemo(() => {
    const m = new Map<string, number>()
    for (const t of txns) {
      if (!t.date.startsWith(month)) continue
      for (const p of partsOf(t, fx)) if (p.kind === 'expense') m.set(t.date, (m.get(t.date) ?? 0) + p.minor)
    }
    return m
  }, [txns, month, fx])

  const grid = useMemo(() => {
    const first = new Date(`${month}-01T00:00`)
    const lead = (first.getDay() + 6) % 7 // Monday-first
    const start = addDaysISO(`${month}-01`, -lead)
    return Array.from({ length: 42 }, (_, i) => addDaysISO(start, i))
  }, [month])

  const monthOut = events.filter(e => e.date.startsWith(month) && e.minor && e.minor < 0 && e.date >= today).reduce((s, e) => s + -(e.minor ?? 0), 0)
  const monthIn = events.filter(e => e.date.startsWith(month) && e.minor && e.minor > 0 && e.date >= today).reduce((s, e) => s + (e.minor ?? 0), 0)

  const dayList = (list: CalEvent[]) => (
    <ul className="divide-y divide-slate-100 dark:divide-slate-800">
      {list.map((e, i) => (
        <li key={i}>
          <button disabled={!e.rec} onClick={() => e.rec && setEditing(e.rec)} className="flex w-full items-center gap-3 px-1 py-2.5 text-left disabled:cursor-default">
            <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${KIND_STYLE[e.kind].dot}`} />
            <span className="min-w-0 flex-1">
              <span className={`block truncate text-sm font-medium ${e.done ? 'line-through opacity-60' : ''}`}>{e.title}</span>
              <span className="block text-xs text-slate-500">{KIND_STYLE[e.kind].label}</span>
            </span>
            {e.minor !== undefined && (
              <span className={`num text-sm font-semibold ${e.minor > 0 ? 'text-emerald-600 dark:text-emerald-400' : ''}`}>
                {e.minor > 0 ? '+' : '−'}
                {fmt(Math.abs(e.minor), 'LKR', { compactCents: true })}
              </span>
            )}
          </button>
        </li>
      ))}
    </ul>
  )

  const agendaDays = useMemo(() => {
    const out: [string, CalEvent[]][] = []
    for (const [date, list] of byDate) if (date >= today && date <= addDaysISO(today, 60)) out.push([date, list])
    return out.sort((a, b) => a[0].localeCompare(b[0]))
  }, [byDate, today])

  return (
    <div>
      <PageHeader
        title="Calendar"
        sub="Bills, income, card dues, goals and reminders"
        actions={
          <Button size="sm" variant="secondary" icon="bell" onClick={openReminders}>
            Reminders
          </Button>
        }
      />
      <Segmented className="mb-4" value={view} onChange={setView} options={[{ id: 'month', label: 'Month' }, { id: 'agenda', label: 'Next 60 days' }]} />

      {view === 'month' ? (
        <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
          <Card className="p-3 sm:p-4">
            <Stepper
              label={new Date(`${month}-01T00:00`).toLocaleString('en', { month: 'long', year: 'numeric' })}
              onPrev={() => setMonth(m => addMonths(m, -1))}
              onNext={() => setMonth(m => addMonths(m, 1))}
              badge={
                month !== today.slice(0, 7) ? (
                  <button
                    className="text-xs font-semibold text-accent-600"
                    onClick={() => {
                      setMonth(today.slice(0, 7))
                      setSelected(today)
                    }}
                  >
                    Today
                  </button>
                ) : undefined
              }
            />
            <div className="mt-3 grid grid-cols-7 text-center text-[11px] font-semibold text-slate-400">
              {WEEKDAYS.map(w => (
                <span key={w} className="py-1">
                  {w}
                </span>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {grid.map(date => {
                const inMonth = date.startsWith(month)
                const list = byDate.get(date) ?? []
                const spent = spentByDate.get(date)
                const isSel = date === selected
                return (
                  <button
                    key={date}
                    onClick={() => setSelected(date)}
                    aria-label={`${friendlyDate(date)}${list.length ? `, ${list.length} events` : ''}`}
                    aria-pressed={isSel}
                    className={`flex min-h-14 flex-col items-center rounded-xl p-1 text-xs sm:min-h-20 ${isSel ? 'bg-accent-500/15 ring-1 ring-accent-500' : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'} ${inMonth ? '' : 'opacity-35'}`}
                  >
                    <span className={`mb-0.5 flex h-6 w-6 items-center justify-center rounded-full ${date === today ? 'bg-accent-600 font-bold text-white' : ''}`}>{Number(date.slice(8))}</span>
                    <span className="flex flex-wrap justify-center gap-0.5">
                      {[...new Set(list.map(e => e.kind))].slice(0, 4).map(k => (
                        <span key={k} className={`h-1.5 w-1.5 rounded-full ${KIND_STYLE[k].dot}`} />
                      ))}
                    </span>
                    {spent && date <= today && inMonth ? <span className="num mt-auto hidden text-[10px] text-slate-500 sm:block">{fmt(spent, 'LKR').replace(/\.\d+$/, '').replace(/^Rs\s?/, '')}</span> : null}
                  </button>
                )
              })}
            </div>
            <div className="mt-3 flex flex-wrap gap-3 text-[11px] text-slate-500">
              {Object.entries(KIND_STYLE).map(([k, s]) => (
                <span key={k} className="flex items-center gap-1">
                  <span className={`h-2 w-2 rounded-full ${s.dot}`} />
                  {s.label}
                </span>
              ))}
            </div>
          </Card>
          <div className="space-y-4">
            <Card className="p-4">
              <p className="mb-2 text-sm font-semibold">{friendlyDate(selected)}</p>
              {(byDate.get(selected) ?? []).length === 0 ? <p className="text-sm text-slate-500">Nothing scheduled.</p> : dayList(byDate.get(selected)!)}
              {spentByDate.get(selected) ? (
                <p className="mt-2 text-xs text-slate-500">
                  Spent that day: <span className="num">{fmt(spentByDate.get(selected)!, 'LKR', { compactCents: true })}</span>
                </p>
              ) : null}
            </Card>
            <Card className="p-4">
              <p className="eyebrow mb-2">Rest of this month</p>
              <div className="flex justify-between text-sm">
                <span>Scheduled out</span>
                <span className="num font-semibold">{fmt(monthOut, 'LKR', { compactCents: true })}</span>
              </div>
              <div className="flex justify-between text-sm">
                <span>Expected in</span>
                <span className="num font-semibold text-emerald-600 dark:text-emerald-400">{fmt(monthIn, 'LKR', { compactCents: true })}</span>
              </div>
            </Card>
          </div>
        </div>
      ) : agendaDays.length === 0 ? (
        <Card>
          <EmptyState icon="calendar" title="Nothing scheduled" body="Add bills, income or reminders and they'll appear here." />
        </Card>
      ) : (
        <div className="space-y-3">
          {agendaDays.map(([date, list]) => (
            <Card key={date} className="p-4">
              <p className="mb-1 flex items-center gap-2 text-sm font-semibold">
                {friendlyDate(date)}
                {date === today && <Badge tone="accent">today</Badge>}
              </p>
              {dayList(list)}
            </Card>
          ))}
        </div>
      )}
      {editing && <RecurringSheet edit={editing} onClose={() => setEditing(null)} />}
    </div>
  )
}
