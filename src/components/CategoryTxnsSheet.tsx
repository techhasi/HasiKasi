import { useMemo, useState } from 'react'
import { type Category, type Period } from '../db/db'
import { useFinance } from '../lib/data'
import { fmt } from '../lib/money'
import { inPeriod, partsOf } from '../lib/ledger'
import { periodLabel } from '../lib/dates'
import { openTxn } from '../lib/sheets'
import { Button, EmptyState, Glyph } from '../ui/kit'
import Sheet from './Sheet'
import TxnRow from './TxnRow'
import BudgetSheet from './BudgetSheet'

/**
 * Every transaction that counts toward one category in a date range, using the shared ledger:
 * split parts, refunds (which reduce spending) and my share of shared expenses are all included.
 */
export default function CategoryTxnsSheet({ category, period, onClose }: { category: Category; period: Pick<Period, 'startDate' | 'endDate'>; onClose: () => void }) {
  const { txns, fx } = useFinance()
  const [budgetOpen, setBudgetOpen] = useState(false)

  const { list, total } = useMemo(() => {
    let sum = 0
    const out = []
    for (const t of inPeriod(txns, period)) {
      const mine = partsOf(t, fx).filter(p => p.categoryId === category.id && p.kind === category.kind)
      if (!mine.length) continue
      sum += mine.reduce((s, p) => s + p.minor, 0)
      out.push(t)
    }
    out.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt)
    return { list: out, total: sum }
  }, [txns, period, fx, category.id, category.kind])

  return (
    <Sheet onClose={onClose} title={category.name}>
      <div className="mb-4 flex items-center gap-3">
        <Glyph emoji={category.emoji} color={category.color} size={48} />
        <div>
          <p className={`num text-2xl font-bold ${category.kind === 'income' ? 'text-emerald-600 dark:text-emerald-400' : ''}`}>{fmt(total, 'LKR', { compactCents: true })}</p>
          <p className="text-xs text-slate-500">
            {periodLabel(period.startDate, period.endDate)} · {list.length} transaction{list.length === 1 ? '' : 's'}
          </p>
        </div>
      </div>
      {list.length === 0 ? (
        <EmptyState icon="receipt" title="Nothing in this range" />
      ) : (
        <div className="mb-4 divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-100 dark:divide-slate-800 dark:border-slate-800">
          {list.map(t => (
            <TxnRow key={t.id} t={t} showDate onClick={() => openTxn(t)} />
          ))}
        </div>
      )}
      {category.kind === 'expense' && (
        <Button variant="secondary" icon="target" className="w-full" onClick={() => setBudgetOpen(true)}>
          {category.budgetMinor != null ? 'Edit budget' : 'Set budget'}
        </Button>
      )}
      {budgetOpen && <BudgetSheet category={category} spentMinor={total} onClose={() => setBudgetOpen(false)} />}
    </Sheet>
  )
}
