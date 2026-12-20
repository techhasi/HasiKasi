import { useMemo, useState } from 'react'
import { db, uid, CURRENCIES, type Account, type Currency, type Txn } from '../db/db'
import { useFinance } from '../lib/data'
import { fmt, parseAmount, symbolOf, toInput } from '../lib/money'
import { computeBalances, addAdjustment } from '../lib/balances'
import { inPeriod, totalsOf } from '../lib/ledger'
import { currentMonth, periodLabel } from '../lib/dates'
import { loanInstallmentByAccount, loanRemainingByAccount } from '../lib/recurring'
import { openTxn } from '../lib/sheets'
import { audit } from '../lib/audit'
import { confirmDialog, toast } from '../ui/feedback'
import { Button, Label, Stepper, Toggle, Progress, EmptyState } from '../ui/kit'
import Sheet from './Sheet'
import TxnRow from './TxnRow'

export const ACCOUNT_TYPES = [
  { id: 'cash', label: 'Cash', emoji: '💵' },
  { id: 'bank', label: 'Bank', emoji: '🏦' },
  { id: 'debit', label: 'Debit card', emoji: '🏧' },
  { id: 'credit', label: 'Credit card', emoji: '💳' },
  { id: 'wallet', label: 'Digital wallet', emoji: '📱' },
  { id: 'other', label: 'Other', emoji: '🗂️' }
] as const

export const ACCOUNT_COLORS = ['#10b981', '#6366f1', '#f59e0b', '#06b6d4', '#ec4899', '#8b5cf6', '#ef4444', '#64748b']

export const accountEmoji = (a: Account) => a.emoji ?? (a.isSavings ? '🐷' : ACCOUNT_TYPES.find(t => t.id === a.type)?.emoji ?? '🏦')
export const accountTypeLabel = (a: Account) => (a.isSavings ? 'Savings' : ACCOUNT_TYPES.find(t => t.id === a.type)?.label ?? a.type)

/** Amount still due on a card this month: revolving balance (minus instalment plans) + this month's instalments. */
export function cardDueMinor(a: Account, balanceMinor: number, loanRem: Map<string, number>, loanInst: Map<string, number>) {
  if (a.type !== 'credit') return 0
  return Math.max(0, -balanceMinor - (loanRem.get(a.id) ?? 0)) + (loanInst.get(a.id) ?? 0)
}

/** One account's activity per salary cycle, with pay-bill and edit actions. */
export function AccountDetailSheet({ account, onClose, onEdit, onPayBill }: { account: Account; onClose: () => void; onEdit: () => void; onPayBill: () => void }) {
  const { txns, accounts, periods, recurring, fx } = useFinance()
  const accCur = account.currency ?? 'LKR'
  const [offset, setOffset] = useState(0)
  const period = periods.length ? periods[Math.max(0, periods.length - 1 - offset)] : undefined

  const balance = useMemo(() => computeBalances(accounts, txns, fx).get(account.id) ?? 0, [accounts, txns, fx, account.id])
  const due = useMemo(
    () => cardDueMinor(account, balance, loanRemainingByAccount(recurring), loanInstallmentByAccount(recurring)),
    [account, balance, recurring]
  )
  const rows = useMemo(() => {
    const mine = txns.filter(t => t.accountId === account.id || t.toAccountId === account.id)
    return (period ? inPeriod(mine, period) : mine).sort((a, b) => (a.date === b.date ? b.createdAt - a.createdAt : b.date.localeCompare(a.date)))
  }, [txns, account.id, period])
  // Spending counted with the shared ledger rules (own share, refunds, no transfers/adjustments), in LKR
  const totals = useMemo(() => totalsOf(rows.filter(t => t.accountId === account.id), fx), [rows, account.id, fx])

  return (
    <Sheet
      onClose={onClose}
      title={
        <div className="flex items-center justify-between gap-2">
          <span className="truncate">{account.name}</span>
          <Button size="sm" variant="secondary" icon="edit" onClick={onEdit}>
            Edit
          </Button>
        </div>
      }
    >
      <p className="eyebrow">Balance</p>
      <p className={`num mb-1 text-3xl font-bold ${balance < 0 ? 'text-rose-500' : ''}`}>{fmt(balance, accCur, { compactCents: true })}</p>
      {account.type === 'credit' && account.creditLimitMinor != null && (
        <div className="mb-3">
          <Progress value={Math.max(0, -balance) / account.creditLimitMinor} />
          <p className="mt-1 text-xs text-slate-500">
            {fmt(Math.max(0, account.creditLimitMinor + balance), accCur, { compactCents: true })} available of {fmt(account.creditLimitMinor, accCur, { compactCents: true })}
          </p>
        </div>
      )}
      {account.archived && <p className="mb-3 rounded-xl bg-slate-100 p-2 text-xs text-slate-500 dark:bg-slate-800">Archived: hidden from pickers, kept in history.</p>}

      {account.type === 'credit' && due > 0 && (
        <Button className="mb-3 w-full" icon="card" onClick={onPayBill}>
          Pay bill · {fmt(due, accCur, { compactCents: true })}
        </Button>
      )}
      {account.type === 'credit' && due <= 0 && account.lastPaidMonth === currentMonth() && (
        <div className="mb-3 flex items-center justify-between rounded-xl bg-emerald-50 px-4 py-3 dark:bg-emerald-500/10">
          <span className="text-sm font-semibold text-emerald-600 dark:text-emerald-400">Bill settled this month</span>
          <Button size="sm" variant="ghost" onClick={() => db.accounts.where('id').equals(account.id).modify(a => void delete a.lastPaidMonth)}>
            Undo
          </Button>
        </div>
      )}

      <Stepper
        label={period ? periodLabel(period.startDate, period.endDate) : 'All time'}
        onPrev={() => setOffset(o => Math.min(o + 1, periods.length - 1))}
        onNext={() => setOffset(o => Math.max(o - 1, 0))}
        prevDisabled={offset >= periods.length - 1}
        nextDisabled={offset === 0}
      />
      <div className="my-3 grid grid-cols-2 gap-2">
        <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
          <p className="text-xs text-slate-500">Spent (LKR)</p>
          <p className="num text-lg font-semibold">{fmt(totals.spendingMinor, 'LKR', { compactCents: true })}</p>
        </div>
        <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
          <p className="text-xs text-slate-500">Earned (LKR)</p>
          <p className="num text-lg font-semibold text-emerald-600 dark:text-emerald-400">{fmt(totals.earningMinor, 'LKR', { compactCents: true })}</p>
        </div>
      </div>
      {rows.length === 0 ? (
        <EmptyState icon="receipt" title="No activity this cycle" />
      ) : (
        <div className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-100 dark:divide-slate-800 dark:border-slate-800">
          {rows.map((t: Txn) => (
            <TxnRow key={t.id} t={t} showDate onClick={() => openTxn(t)} />
          ))}
        </div>
      )}
    </Sheet>
  )
}

/** Create or edit an account; edit also offers balance reconciliation, archive and delete. */
export function AccountSheet({ edit, onClose }: { edit?: Account; onClose: () => void }) {
  const { txns, accounts, recurring, investments, fx, settings } = useFinance()
  const balanceMinor = edit ? computeBalances(accounts, txns, fx).get(edit.id) ?? 0 : 0
  const [name, setName] = useState(edit?.name ?? '')
  const [type, setType] = useState<Account['type']>(edit?.type ?? 'bank')
  const [cur, setCur] = useState<Currency>(edit?.currency ?? 'LKR')
  const [color, setColor] = useState(edit?.color ?? ACCOUNT_COLORS[1])
  const [opening, setOpening] = useState(edit && edit.openingMinor ? toInput(edit.openingMinor) : '')
  const [numberHint, setNumberHint] = useState(edit?.numberHint ?? '')
  const [isSavings, setIsSavings] = useState(edit?.isSavings ?? false)
  const [creditLimit, setCreditLimit] = useState(edit?.creditLimitMinor ? toInput(edit.creditLimitMinor) : '')
  const [available, setAvailable] = useState('')
  const [actual, setActual] = useState('')
  const [error, setError] = useState('')

  async function save() {
    if (!name.trim()) return setError('Enter a name')
    const hint = numberHint.replace(/\D/g, '').slice(-4)
    const fields: Partial<Account> = {
      name: name.trim(),
      type,
      color,
      isSavings: type === 'bank' ? isSavings || undefined : undefined,
      currency: cur,
      numberHint: hint || undefined,
      statementMinor: undefined
    }
    if (type === 'credit') {
      const limitMinor = creditLimit.trim() ? parseAmount(creditLimit) : undefined
      if (creditLimit.trim() && !limitMinor) return setError('Invalid credit limit')
      fields.creditLimitMinor = limitMinor ?? undefined
      // You enter what is AVAILABLE to spend; owed balance = available − limit
      let target: number | null = null
      if (available.trim()) {
        if (!limitMinor) return setError('Enter the credit limit first')
        const avail = parseAmount(available, { allowZero: true })
        if (avail === null) return setError('Invalid available amount')
        target = avail - limitMinor
      }
      if (edit) {
        await db.accounts.update(edit.id, fields)
        if (target !== null && target !== balanceMinor) await addAdjustment(edit.id, target - balanceMinor, 'Balance set from available credit', undefined, cur)
      } else {
        await db.accounts.add({ id: uid(), openingMinor: target ?? 0, ...fields } as Account)
      }
    } else {
      fields.creditLimitMinor = undefined
      const openingMinor = opening.trim() ? parseAmount(opening, { allowZero: true, allowNegative: true }) : 0
      if (openingMinor === null) return setError('Invalid opening balance')
      if (edit) {
        await db.accounts.update(edit.id, { ...fields, openingMinor })
        if (actual.trim()) {
          const target = parseAmount(actual, { allowZero: true, allowNegative: true })
          if (target === null) return setError('Invalid actual balance')
          // opening may have changed in this same save; reconcile against the new figure
          const newBalance = balanceMinor + (openingMinor - (edit.openingMinor ?? 0))
          if (target !== newBalance) await addAdjustment(edit.id, target - newBalance, 'Manual balance adjustment', undefined, cur)
        }
      } else {
        await db.accounts.add({ id: uid(), ...fields, openingMinor } as Account)
      }
    }
    if (edit) await audit('Edited account', edit.name)
    toast(edit ? 'Account saved' : 'Account added')
    onClose()
  }

  async function toggleArchive() {
    if (!edit) return
    await db.accounts.update(edit.id, { archived: edit.archived ? undefined : true })
    toast(edit.archived ? 'Account restored' : 'Account archived')
    onClose()
  }

  async function remove() {
    if (!edit) return
    const used =
      txns.some(t => t.accountId === edit.id || t.toAccountId === edit.id) ||
      recurring.some(r => r.accountId === edit.id) ||
      investments.some(i => i.sourceAccountId === edit.id)
    if (used) {
      const ok = await confirmDialog({
        title: 'This account has history',
        body: 'Deleting it would orphan its transactions and break balances. Archive it instead? It disappears from pickers but its history stays intact.',
        confirmLabel: 'Archive'
      })
      if (ok) await toggleArchive()
      return
    }
    if (!(await confirmDialog({ title: `Delete ${edit.name}?`, body: 'It has no transactions, so nothing else changes.', confirmLabel: 'Delete', danger: true }))) return
    await db.accounts.delete(edit.id)
    const patch: Record<string, undefined> = {}
    if (settings.defaultExpenseAccountId === edit.id) patch.defaultExpenseAccountId = undefined
    if (settings.defaultIncomeAccountId === edit.id) patch.defaultIncomeAccountId = undefined
    if (Object.keys(patch).length) await db.settings.update('app', patch)
    await audit('Deleted account', edit.name)
    toast('Account deleted')
    onClose()
  }

  return (
    <Sheet onClose={onClose} title={edit ? 'Edit account' : 'New account'}>
      <Label>Name</Label>
      <input autoFocus={!edit} placeholder="e.g. HNB Savings" value={name} onChange={e => setName(e.target.value)} className="field mb-4" />

      <Label>Type</Label>
      <div className="mb-4 grid grid-cols-3 gap-2">
        {ACCOUNT_TYPES.map(t => (
          <button
            key={t.id}
            onClick={() => setType(t.id)}
            className={`rounded-xl border p-2.5 text-xs font-medium ${type === t.id ? 'border-accent-500 bg-accent-500/10 text-accent-700 dark:text-accent-300' : 'border-slate-200 dark:border-slate-700'}`}
          >
            <span className="block text-lg">{t.emoji}</span>
            {t.label}
          </button>
        ))}
      </div>
      {type === 'bank' && (
        <div className="flex items-center justify-between"><span className="text-sm font-medium">Savings account</span><Toggle checked={isSavings} onChange={setIsSavings} label="Savings account" /></div>
      )}

      <div className="my-4 grid grid-cols-2 gap-3">
        <div>
          <Label>Currency</Label>
          <select value={cur} onChange={e => setCur(e.target.value)} className="field">
            {CURRENCIES.map(c => (
              <option key={c} value={c}>
                {c} ({symbolOf(c)})
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label>Last 4 digits</Label>
          <input inputMode="numeric" placeholder="for SMS matching" value={numberHint} onChange={e => setNumberHint(e.target.value)} className="field" />
        </div>
      </div>
      {edit && cur !== (edit.currency ?? 'LKR') && (
        <p className="mb-3 rounded-xl bg-amber-50 p-3 text-xs text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
          Changing currency reinterprets this account's opening balance in {cur}. Check the balance after saving.
        </p>
      )}
      {cur !== 'LKR' && !(cur === 'USD' || settings.fxRates?.[cur]) && (
        <p className="mb-3 rounded-xl bg-amber-50 p-3 text-xs text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
          No {cur} → LKR rate set yet. Add one in Settings → Currencies, or totals will count {cur} at face value.
        </p>
      )}

      <Label>Colour</Label>
      <div className="mb-4 flex flex-wrap gap-2">
        {ACCOUNT_COLORS.map(c => (
          <button key={c} aria-label={`Colour ${c}`} onClick={() => setColor(c)} className={`h-7 w-7 rounded-full ${color === c ? 'ring-2 ring-slate-400 ring-offset-2 dark:ring-offset-slate-900' : ''}`} style={{ backgroundColor: c }} />
        ))}
      </div>

      {type !== 'credit' && (
        <>
          <Label>Opening balance ({symbolOf(cur)})</Label>
          <input inputMode="decimal" placeholder="0.00" value={opening} onChange={e => setOpening(e.target.value)} className="field num mb-4" />
        </>
      )}
      {type === 'credit' && (
        <div className="mb-4 grid grid-cols-2 gap-3">
          <div>
            <Label>Credit limit</Label>
            <input inputMode="decimal" value={creditLimit} onChange={e => setCreditLimit(e.target.value)} className="field num" />
          </div>
          <div>
            <Label>Available now</Label>
            <input
              inputMode="decimal"
              placeholder={edit ? toInput(Math.max(0, (edit.creditLimitMinor ?? 0) + balanceMinor)) : ''}
              value={available}
              onChange={e => setAvailable(e.target.value)}
              className="field num"
            />
          </div>
          <p className="col-span-2 -mt-1 text-xs text-slate-500">Enter what you can still spend; the owed balance is limit − available.</p>
        </div>
      )}
      {edit && type !== 'credit' && (
        <>
          <Label>Actual balance now</Label>
          <input inputMode="decimal" placeholder={`App shows ${toInput(balanceMinor)}`} value={actual} onChange={e => setActual(e.target.value)} className="field num mb-1" />
          <p className="mb-4 text-xs text-slate-500">The difference is logged as an adjustment, which never counts as spending or income.</p>
        </>
      )}
      {error && <p className="mb-3 text-center text-sm font-medium text-rose-500">{error}</p>}
      <Button size="lg" className="w-full" onClick={save}>
        {edit ? 'Save changes' : 'Add account'}
      </Button>
      {edit && (
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Button variant="secondary" onClick={toggleArchive}>
            {edit.archived ? 'Unarchive' : 'Archive'}
          </Button>
          <Button variant="danger" icon="trash" onClick={remove}>
            Delete
          </Button>
        </div>
      )}
    </Sheet>
  )
}
