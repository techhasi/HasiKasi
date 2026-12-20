import { useMemo, useState } from 'react'
import { db, type Category } from '../db/db'
import { useFinance } from '../lib/data'
import { fmt, parseAmount, toInput } from '../lib/money'
import { byCategory, inPeriod } from '../lib/ledger'
import { toast } from '../ui/feedback'
import { Button, Glyph, Toggle } from '../ui/kit'
import Sheet from './Sheet'

/** Set or clear the per-cycle limit for an expense category, with optional rollover. */
export default function BudgetSheet({ category, spentMinor, onClose }: { category: Category; spentMinor: number; onClose: () => void }) {
  const { txns, periods, fx } = useFinance()
  const [amount, setAmount] = useState(category.budgetMinor ? toInput(category.budgetMinor) : '')
  const [rollover, setRollover] = useState(!!category.rollover)
  const [error, setError] = useState('')

  // Average of the last 3 completed cycles, as a suggestion grounded in real spending
  const history = useMemo(() => {
    const done = periods.filter(p => p.endDate !== null).slice(-3)
    return done.map(p => byCategory(inPeriod(txns, p), 'expense', fx).get(category.id) ?? 0)
  }, [periods, txns, fx, category.id])
  const avg = history.length ? Math.round(history.reduce((s, v) => s + v, 0) / history.length) : null

  async function save() {
    const minor = parseAmount(amount)
    if (!minor) return setError('Enter a valid amount')
    const open = periods[periods.length - 1]
    await db.categories.update(category.id, {
      budgetMinor: minor,
      rollover: rollover || undefined,
      // Rollover counts from the current cycle forward; turning it on never rewrites the past
      rolloverSince: rollover ? (category.rollover ? category.rolloverSince : open?.startDate) : undefined
    })
    toast(`${category.name} budget saved`)
    onClose()
  }

  async function clear() {
    await db.categories.update(category.id, { budgetMinor: undefined, rollover: undefined, rolloverSince: undefined })
    toast('Budget removed')
    onClose()
  }

  return (
    <Sheet onClose={onClose} title={`${category.name} budget`}>
      <div className="mb-4 flex items-center gap-3">
        <Glyph emoji={category.emoji} color={category.color} size={48} />
        <div className="text-sm">
          <p>
            Spent <b className="num">{fmt(spentMinor, 'LKR', { compactCents: true })}</b> this cycle
          </p>
          {avg !== null && (
            <p className="text-slate-500">
              Average of last {history.length} cycle{history.length > 1 ? 's' : ''}: <span className="num">{fmt(avg, 'LKR', { compactCents: true })}</span>
            </p>
          )}
        </div>
      </div>

      <div className="mb-2 flex items-end justify-center gap-2">
        <span className="mb-2 text-sm font-semibold text-slate-400">Rs</span>
        <input
          autoFocus
          aria-label="Budget amount"
          inputMode="decimal"
          placeholder="0"
          value={amount}
          onChange={e => setAmount(e.target.value)}
          className="num w-48 bg-transparent text-center text-4xl font-bold outline-none placeholder:text-slate-300 dark:placeholder:text-slate-700"
        />
      </div>
      {avg !== null && avg > 0 && (
        <div className="mb-4 flex justify-center">
          <button onClick={() => setAmount(toInput(Math.ceil(avg / 10000) * 10000))} className="rounded-full bg-slate-100 px-3 py-1 text-xs font-medium dark:bg-slate-800">
            Use average, rounded up
          </button>
        </div>
      )}
      <div className="mb-4">
        <div className="flex items-center justify-between gap-3"><span className="text-sm font-medium">Roll over unspent (and overspent) amounts</span><Toggle checked={rollover} onChange={setRollover} label="Roll over" /></div>
        <p className="mt-1 text-xs text-slate-500">Starts from this cycle. Leftover adds to next cycle's limit; overspending reduces it.</p>
      </div>

      {error && <p className="mb-3 text-center text-sm font-medium text-rose-500">{error}</p>}
      <Button size="lg" className="w-full" onClick={save}>
        Save budget
      </Button>
      {category.budgetMinor != null && (
        <Button variant="danger" className="mt-2 w-full" onClick={clear}>
          Remove budget
        </Button>
      )}
    </Sheet>
  )
}
