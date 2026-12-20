import type { Txn } from '../db/db'
import { useFinance } from '../lib/data'
import { fmt } from '../lib/money'
import { payeeOf } from '../lib/ledger'
import { Glyph } from '../ui/kit'
import Icon from '../ui/Icon'

/** One transaction line, used by every list. `selected` shows a checkbox for bulk mode. */
export default function TxnRow({
  t,
  onClick,
  selected,
  showDate
}: {
  t: Txn
  onClick: () => void
  selected?: boolean
  showDate?: boolean
}) {
  const { catById, accById } = useFinance()
  const isTransfer = t.type === 'transfer'
  const cat = catById.get(t.categoryId)
  const acc = accById.get(t.accountId)
  const toAcc = t.toAccountId ? accById.get(t.toAccountId) : undefined
  const payee = payeeOf(t)

  let title: string
  let glyph: { emoji?: string; icon?: 'transfer' | 'scale' | 'repeat'; color: string }
  if (t.adjustment) {
    title = t.receivableId ? 'Repayment' : 'Balance adjustment'
    glyph = { emoji: t.receivableId ? '🤝' : undefined, icon: t.receivableId ? undefined : 'scale', color: '#64748b' }
  } else if (isTransfer) {
    title = `To ${toAcc?.name ?? '?'}`
    glyph = { icon: 'transfer', color: '#0ea5e9' }
  } else {
    title = payee || cat?.name || 'Uncategorised'
    glyph = { emoji: cat?.emoji ?? '❓', color: cat?.color ?? '#64748b' }
  }

  const subParts: string[] = []
  if (!isTransfer && !t.adjustment) {
    if (payee) subParts.push(t.splits && t.splits.length > 1 ? `${t.splits.length} categories` : (cat?.name ?? ''))
    subParts.push(acc?.name ?? '')
  } else if (t.adjustment) subParts.push(acc?.name ?? '')
  else {
    subParts.push(`From ${acc?.name ?? '?'}`)
    if (t.note) subParts.push(t.note)
  }
  if (showDate) subParts.unshift(t.date)
  if (t.refund) subParts.unshift('Refund')
  const sub = subParts.filter(Boolean).join(' · ')

  const amountColor = isTransfer || t.adjustment ? 'text-slate-500 dark:text-slate-400' : t.type === 'income' ? 'text-emerald-600 dark:text-emerald-400' : ''
  const sign = isTransfer ? '' : t.type === 'expense' ? '−' : '+'

  return (
    <button
      onClick={onClick}
      className={`flex w-full items-center gap-3 px-4 py-2.5 text-left hover:bg-slate-50 active:bg-slate-100 dark:hover:bg-slate-800/40 dark:active:bg-slate-800 ${selected ? 'bg-accent-500/5' : ''}`}
    >
      {selected !== undefined && (
        <span
          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${selected ? 'border-accent-600 bg-accent-600 text-white' : 'border-slate-300 dark:border-slate-600'}`}
          aria-hidden
        >
          {selected && <Icon name="check" size={14} strokeWidth={2.5} />}
        </span>
      )}
      <Glyph emoji={glyph.emoji} icon={glyph.icon} color={glyph.color} size={38} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{title}</span>
        <span className="flex items-center gap-1.5 truncate text-xs text-slate-500 dark:text-slate-400">
          {sub}
          {t.recurringId && <Icon name="repeat" size={11} />}
          {t.tags?.slice(0, 2).map(tag => (
            <span key={tag} className="rounded bg-slate-100 px-1 text-[10px] dark:bg-slate-800">#{tag}</span>
          ))}
        </span>
      </span>
      <span className="shrink-0 text-right">
        <span className={`num block text-sm font-semibold ${amountColor}`}>
          {sign}
          {fmt(t.amountMinor, t.currency, { compactCents: true })}
        </span>
        {t.type === 'expense' && t.ownShareMinor != null && (
          <span className="num block text-[11px] text-slate-400">mine {fmt(t.ownShareMinor, t.currency, { compactCents: true })}</span>
        )}
      </span>
    </button>
  )
}
