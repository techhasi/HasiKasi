import { useEffect, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, type Txn } from '../db/db'
import { useFinance } from '../lib/data'
import { fmt, toInput, txnToLKR } from '../lib/money'
import { friendlyDate, todayISO } from '../lib/dates'
import { deleteForTxn, viewOf } from '../lib/receivables'
import { scheduleLabel } from '../lib/recurring'
import { audit } from '../lib/audit'
import { toast } from '../ui/feedback'
import { Button, Glyph } from '../ui/kit'
import Sheet from './Sheet'
import AddSheet from './AddSheet'

/** Delete a transaction with its receipt and receivable, returning what's needed to undo. */
export async function deleteTxn(txn: Txn): Promise<() => Promise<void>> {
  const receipt = await db.receipts.get(txn.id)
  const recs = await db.receivables.where('txnId').equals(txn.id).toArray()
  await db.transaction('rw', [db.txns, db.receipts, db.receivables], async () => {
    await db.txns.delete(txn.id)
    await db.receipts.delete(txn.id)
    await deleteForTxn(txn.id)
  })
  await audit('Deleted transaction', txn.date)
  return async () => {
    await db.transaction('rw', [db.txns, db.receipts, db.receivables], async () => {
      await db.txns.put(txn)
      if (receipt) await db.receipts.put(receipt)
      if (recs.length) await db.receivables.bulkPut(recs)
    })
  }
}

export default function TxnDetail({ txn: initialTxn, onClose }: { txn: Txn; onClose: () => void }) {
  const { catById, accById, recurring, fx } = useFinance()
  // Follow live edits of this record
  const txn = useLiveQuery(() => db.txns.get(initialTxn.id), [initialTxn.id]) ?? initialTxn
  const receipt = useLiveQuery(() => db.receipts.get(txn.id), [txn.id])
  const owed = useLiveQuery(async () => {
    const r = await db.receivables.where('txnId').equals(txn.id).first()
    if (!r) return undefined
    return viewOf(r, await db.txns.where('receivableId').equals(r.id).toArray())
  }, [txn.id])
  const [receiptUrl, setReceiptUrl] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [duplicating, setDuplicating] = useState(false)

  const category = catById.get(txn.categoryId)
  const account = accById.get(txn.accountId)
  const toAccount = txn.toAccountId ? accById.get(txn.toAccountId) : undefined
  const schedule = txn.recurringId ? recurring.find(r => r.id === txn.recurringId) : undefined
  const isTransfer = txn.type === 'transfer'
  const isAdjustment = !!txn.adjustment

  useEffect(() => {
    if (!receipt) return
    const url = URL.createObjectURL(receipt.blob)
    setReceiptUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [receipt])

  async function remove() {
    const undo = await deleteTxn(txn)
    toast('Transaction deleted', { action: { label: 'Undo', run: () => void undo() } })
    onClose()
  }

  const heading = isAdjustment ? (txn.receivableId ? 'Repayment from friends' : 'Balance adjustment') : isTransfer ? 'Transfer' : txn.merchant || category?.name || 'Transaction'
  const color = isTransfer || isAdjustment ? 'text-slate-700 dark:text-slate-200' : txn.type === 'expense' ? '' : 'text-emerald-600 dark:text-emerald-400'

  return (
    <Sheet onClose={onClose} title={null}>
      <div className="mb-5 flex flex-col items-center text-center">
        <Glyph emoji={isTransfer || isAdjustment ? undefined : (category?.emoji ?? '❓')} icon={isTransfer ? 'transfer' : isAdjustment ? 'scale' : undefined} color={isTransfer ? '#0ea5e9' : (category?.color ?? '#64748b')} size={52} />
        <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">{heading}</p>
        <p className={`num text-3xl font-bold tracking-tight ${color}`}>
          {isTransfer ? '' : txn.type === 'expense' ? '−' : '+'}
          {fmt(txn.amountMinor, txn.currency)}
        </p>
        {txn.currency !== 'LKR' && <p className="num text-xs text-slate-500">≈ {fmt(txnToLKR(txn, txn.amountMinor, fx), 'LKR', { compactCents: true })}{txn.fxRate ? ` at ${txn.fxRate}` : ''}</p>}
        {txn.refund && <span className="mt-1 rounded-md bg-emerald-500/10 px-2 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-400">Refund</span>}
      </div>

      <div className="mb-4 divide-y divide-slate-100 overflow-hidden rounded-2xl bg-slate-50 dark:divide-slate-800 dark:bg-slate-800/50">
        <Row label="Date" value={`${friendlyDate(txn.date)}${txn.time ? ` · ${txn.time}` : ''}`} />
        {isTransfer ? (
          <>
            <Row label="From" value={account?.name ?? '—'} />
            <Row label="To" value={toAccount?.name ?? '—'} />
            {txn.toAmountMinor != null && toAccount && (toAccount.currency ?? 'LKR') !== txn.currency && (
              <Row label="Received" value={fmt(txn.toAmountMinor, toAccount.currency ?? 'LKR', { compactCents: true })} />
            )}
          </>
        ) : (
          <Row label="Account" value={account?.name ?? '—'} />
        )}
        {!isTransfer && !isAdjustment && !txn.splits?.length && <Row label="Category" value={category ? `${category.emoji} ${category.name}` : '—'} />}
        {txn.splits && txn.splits.length > 1 && (
          <div className="px-4 py-3 text-sm">
            <p className="mb-1.5 text-slate-500">Split</p>
            {txn.splits.map((s, i) => (
              <div key={i} className="flex justify-between py-0.5">
                <span>{catById.get(s.categoryId)?.emoji} {catById.get(s.categoryId)?.name ?? '—'}</span>
                <span className="num font-medium">{fmt(s.amountMinor, txn.currency, { compactCents: true })}</span>
              </div>
            ))}
          </div>
        )}
        {txn.merchant && <Row label={txn.type === 'expense' ? 'Paid to' : 'From'} value={txn.merchant} />}
        {txn.note && <Row label="Note" value={txn.note} />}
        {txn.tags?.length ? <Row label="Tags" value={txn.tags.map(t => `#${t}`).join(' ')} /> : null}
        {schedule && <Row label="Schedule" value={`${schedule.name} · ${scheduleLabel(schedule)}`} />}
        {txn.type === 'expense' && txn.ownShareMinor != null && <Row label="Your share" value={fmt(txn.ownShareMinor, txn.currency, { compactCents: true })} />}
        {owed && (
          <Row
            label={`${owed.r.person || 'Friends'} owe${owed.r.person ? 's' : ''}`}
            value={owed.remainingMinor > 0 ? `${fmt(owed.remainingMinor, owed.r.currency, { compactCents: true })} left of ${fmt(owed.r.amountMinor, owed.r.currency, { compactCents: true })}` : 'All settled'}
          />
        )}
        {txn.startsPeriod && <Row label="Budget cycle" value="Started a new cycle" />}
        {txn.updatedAt && <Row label="Last edited" value={new Date(txn.updatedAt).toLocaleString()} />}
      </div>

      {receiptUrl && (
        <a href={receiptUrl} target="_blank" rel="noreferrer">
          <img src={receiptUrl} alt="Receipt" className="mb-4 max-h-80 w-full rounded-2xl border border-slate-200 object-contain dark:border-slate-700" />
        </a>
      )}

      <div className="grid grid-cols-3 gap-2">
        {/* Adjustments are corrections — delete and redo rather than edit */}
        {!isAdjustment && <Button icon="edit" onClick={() => setEditing(true)}>Edit</Button>}
        {!isAdjustment && <Button variant="secondary" icon="copy" onClick={() => setDuplicating(true)}>Copy</Button>}
        <Button variant="secondary" icon="trash" className={`!text-rose-600 ${isAdjustment ? 'col-span-3' : ''}`} onClick={remove}>Delete</Button>
      </div>

      {editing && <AddSheet edit={txn} onClose={() => setEditing(false)} />}
      {duplicating && (
        <AddSheet
          initial={{
            type: txn.type,
            amount: toInput(txn.amountMinor),
            currency: txn.currency,
            categoryId: txn.categoryId || undefined,
            accountId: txn.accountId,
            toAccountId: txn.toAccountId,
            note: txn.note,
            merchant: txn.merchant,
            tags: txn.tags,
            refund: txn.refund,
            date: todayISO()
          }}
          onSaved={onClose}
          onClose={() => setDuplicating(false)}
        />
      )}
    </Sheet>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3 text-sm">
      <span className="shrink-0 text-slate-500">{label}</span>
      <span className="truncate text-right font-medium">{value}</span>
    </div>
  )
}
