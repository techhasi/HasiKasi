import { useMemo, useState } from 'react'
import { db, uid, CURRENCIES, type Currency, type Recurring, type RecurringKind } from '../db/db'
import { useFinance } from '../lib/data'
import { parseAmount, fmt, symbolOf, toInput } from '../lib/money'
import { firstDue, logRecurring, payOffLoan, loanRemaining, scheduleLabel, monthlyEquivalent } from '../lib/recurring'
import { amortize } from '../lib/debts'
import { sortCats } from '../lib/categories'
import { shortDate, todayISO } from '../lib/dates'
import { openTxn } from '../lib/sheets'
import { audit } from '../lib/audit'
import { confirmDialog, toast } from '../ui/feedback'
import { Button, Label, Segmented } from '../ui/kit'
import Sheet from './Sheet'
import TxnRow from './TxnRow'

const KINDS: { id: RecurringKind; label: string }[] = [
  { id: 'subscription', label: 'Subscription' },
  { id: 'bill', label: 'Bill' },
  { id: 'loan', label: 'Loan' },
  { id: 'income', label: 'Income' }
]

/** Schedule choices; `m` = every N months on a day of month, `d` = every N days from the next due date. */
const SCHEDULES = [
  { id: 'd1', label: 'Daily' },
  { id: 'd7', label: 'Weekly' },
  { id: 'd14', label: 'Every 2 weeks' },
  { id: 'm1', label: 'Monthly' },
  { id: 'm3', label: 'Quarterly' },
  { id: 'm6', label: 'Every 6 months' },
  { id: 'm12', label: 'Yearly' }
]

const scheduleIdOf = (r?: Recurring) => (r?.everyDays ? `d${r.everyDays}` : `m${r?.intervalMonths ?? 1}`)

/** Add or edit a bill, subscription, loan or expected income. */
export default function RecurringSheet({ edit, defaultKind, onClose }: { edit?: Recurring; defaultKind?: RecurringKind; onClose: () => void }) {
  const { categories, accounts, txns, settings } = useFinance()
  const [kind, setKind] = useState<RecurringKind>(edit?.kind ?? defaultKind ?? 'subscription')
  const [name, setName] = useState(edit?.name ?? '')
  const [amount, setAmount] = useState(edit ? toInput(edit.amountMinor) : '')
  const [currency, setCurrency] = useState<Currency>(edit?.currency ?? settings.currency ?? 'LKR')
  const [categoryId, setCategoryId] = useState<string | null>(edit?.categoryId ?? null)
  const [accountId, setAccountId] = useState<string | null>(edit?.accountId ?? null)
  const [schedule, setSchedule] = useState(SCHEDULES.some(s => s.id === scheduleIdOf(edit)) ? scheduleIdOf(edit) : 'm1')
  const [nextDue, setNextDue] = useState(edit?.nextDue ?? firstDue(new Date().getDate()))
  const [note, setNote] = useState(edit?.note ?? '')
  const [principal, setPrincipal] = useState(edit?.principalMinor ? toInput(edit.principalMinor) : '')
  const [paid, setPaid] = useState(edit?.paidMinor ? toInput(edit.paidMinor) : '')
  const [rate, setRate] = useState(edit?.interestRate != null ? String(edit.interestRate) : '')
  const [error, setError] = useState('')

  const catKind = kind === 'income' ? 'income' : 'expense'
  const cats = useMemo(() => sortCats(categories.filter(c => c.kind === catKind && !c.archived)), [categories, catKind])
  const accs = accounts.filter(a => !a.archived || a.id === edit?.accountId)
  const fallbackCat = cats.find(c => c.name === (kind === 'income' ? 'Salary' : 'Bills'))?.id ?? cats[0]?.id ?? null
  const effectiveCategoryId = categoryId && cats.some(c => c.id === categoryId) ? categoryId : fallbackCat
  const effectiveAccountId =
    accountId ?? (kind === 'income' ? settings.defaultIncomeAccountId : settings.defaultExpenseAccountId) ?? accs[0]?.id ?? null
  const remaining = edit && edit.kind === 'loan' ? loanRemaining(edit) : 0
  const history = useMemo(
    () => (edit ? txns.filter(t => t.recurringId === edit.id).sort((a, b) => b.date.localeCompare(a.date)) : []),
    [txns, edit]
  )
  const cancelled = edit?.active === false

  // Live payoff estimate for loans with a rate
  const payoff = useMemo(() => {
    if (kind !== 'loan') return null
    const p = parseAmount(principal)
    const inst = parseAmount(amount)
    const already = parseAmount(paid, { allowZero: true }) ?? 0
    const r = Number(rate)
    if (!p || !inst || !rate.trim() || !Number.isFinite(r) || r < 0) return null
    return amortize(Math.max(0, p - already), r, inst)
  }, [kind, principal, amount, paid, rate])

  async function save() {
    const amountMinor = parseAmount(amount)
    if (!name.trim()) return setError('Enter a name')
    if (!amountMinor) return setError('Enter a valid amount')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDue)) return setError('Pick the next due date')
    if (!effectiveCategoryId || !effectiveAccountId) return setError('Pick a category and account')
    const everyDays = schedule.startsWith('d') ? Number(schedule.slice(1)) : undefined
    const intervalMonths = schedule.startsWith('m') ? Number(schedule.slice(1)) : edit?.intervalMonths ?? 1

    let principalMinor: number | undefined
    let paidMinor: number | undefined
    let interestRate: number | undefined
    if (kind === 'loan') {
      principalMinor = parseAmount(principal) ?? undefined
      if (!principalMinor) return setError('Enter the total loan amount')
      paidMinor = paid.trim() ? parseAmount(paid, { allowZero: true }) ?? 0 : edit?.paidMinor ?? 0
      if (rate.trim()) {
        interestRate = Number(rate)
        if (!Number.isFinite(interestRate) || interestRate < 0 || interestRate > 100) return setError('Interest rate must be 0–100%')
      }
    }

    // Price history: remember the old amount when it changes
    let priceHistory = edit?.priceHistory
    if (edit && edit.amountMinor !== amountMinor) priceHistory = [...(edit.priceHistory ?? []), { date: todayISO(), amountMinor: edit.amountMinor }]

    const fields: Partial<Recurring> = {
      name: name.trim(),
      kind,
      amountMinor,
      currency,
      categoryId: effectiveCategoryId,
      accountId: effectiveAccountId,
      dayOfMonth: Number(nextDue.slice(8, 10)),
      intervalMonths,
      everyDays,
      nextDue,
      note: note.trim(),
      principalMinor,
      paidMinor,
      interestRate,
      priceHistory
    }
    if (edit) {
      await db.recurring.update(edit.id, fields)
      if (edit.amountMinor !== amountMinor) toast(`Price change recorded: ${fmt(edit.amountMinor, currency)} → ${fmt(amountMinor, currency)}`)
      else toast('Saved')
    } else {
      await db.recurring.add({ id: uid(), ...fields, startDate: todayISO(), createdAt: Date.now() } as Recurring)
      toast(`${KINDS.find(k => k.id === kind)!.label} added`)
    }
    onClose()
  }

  async function setCancelled(on: boolean) {
    if (!edit) return
    await db.recurring.update(edit.id, on ? { active: false, cancelledAt: todayISO() } : { active: undefined, cancelledAt: undefined, nextDue: edit.nextDue < todayISO() ? firstDue(edit.dayOfMonth) : edit.nextDue })
    await audit(on ? 'Cancelled recurring' : 'Reactivated recurring', edit.name)
    toast(on ? `${edit.name} cancelled; history kept` : `${edit.name} reactivated`)
    onClose()
  }

  async function remove() {
    if (!edit) return
    const ok = await confirmDialog({
      title: `Delete ${edit.name}?`,
      body: history.length ? `Its ${history.length} logged payments stay in your history. To stop it but keep it listed, cancel instead.` : 'This cannot be undone.',
      confirmLabel: 'Delete',
      danger: true
    })
    if (!ok) return
    await db.recurring.delete(edit.id)
    await audit('Deleted recurring', edit.name)
    toast('Deleted')
    onClose()
  }

  async function payoffNow() {
    if (!edit) return
    if (!(await confirmDialog({ title: 'Settle this loan?', body: `Logs a payment of ${fmt(remaining, edit.currency)} and marks it paid off.`, confirmLabel: 'Settle' }))) return
    await payOffLoan(edit)
    toast('Loan settled')
    onClose()
  }

  return (
    <Sheet onClose={onClose} title={edit ? `Edit ${KINDS.find(k => k.id === edit.kind)?.label.toLowerCase()}` : 'New recurring'}>
      <Segmented className="mb-4" value={kind} onChange={setKind} options={KINDS} />

      <Label>Name</Label>
      <input
        autoFocus={!edit}
        placeholder={kind === 'loan' ? 'e.g. Bike loan' : kind === 'income' ? 'e.g. Salary, Rent received' : 'e.g. Netflix, Electricity'}
        value={name}
        onChange={e => setName(e.target.value)}
        className="field mb-4"
      />

      <div className="mb-4 grid grid-cols-[auto_1fr] gap-2">
        <div>
          <Label>Currency</Label>
          <select value={currency} onChange={e => setCurrency(e.target.value)} className="field">
            {CURRENCIES.map(c => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label>{kind === 'loan' ? 'Instalment' : 'Amount'} ({symbolOf(currency)})</Label>
          <input inputMode="decimal" placeholder="0.00" value={amount} onChange={e => setAmount(e.target.value)} className="field num" />
        </div>
      </div>

      <div className="mb-4 grid grid-cols-2 gap-2">
        <div>
          <Label>Repeats</Label>
          <select value={schedule} onChange={e => setSchedule(e.target.value)} className="field">
            {SCHEDULES.map(s => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label>Next due</Label>
          <input type="date" value={nextDue} onChange={e => setNextDue(e.target.value)} className="field" />
        </div>
      </div>

      {kind === 'loan' && (
        <div className="mb-4 grid grid-cols-3 gap-2">
          <div>
            <Label>Total loan</Label>
            <input inputMode="decimal" value={principal} onChange={e => setPrincipal(e.target.value)} className="field num" />
          </div>
          <div>
            <Label>Paid so far</Label>
            <input inputMode="decimal" value={paid} onChange={e => setPaid(e.target.value)} className="field num" />
          </div>
          <div>
            <Label>Rate % / yr</Label>
            <input inputMode="decimal" placeholder="optional" value={rate} onChange={e => setRate(e.target.value)} className="field num" />
          </div>
          {payoff && (
            <p className="col-span-3 text-xs text-slate-500">
              {payoff.feasible
                ? `At this instalment: about ${payoff.months} more payments, ${fmt(payoff.interestMinor, currency, { compactCents: true })} interest.`
                : 'This instalment does not cover the monthly interest.'}
            </p>
          )}
        </div>
      )}

      <div className="mb-4 grid grid-cols-2 gap-2">
        <div>
          <Label>Category</Label>
          <select value={effectiveCategoryId ?? ''} onChange={e => setCategoryId(e.target.value)} className="field">
            {cats.map(c => (
              <option key={c.id} value={c.id}>
                {c.emoji} {c.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <Label>{kind === 'income' ? 'Paid into' : 'Paid from'}</Label>
          <select value={effectiveAccountId ?? ''} onChange={e => setAccountId(e.target.value)} className="field">
            {accs.map(a => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <Label>Note</Label>
      <input placeholder="Optional" value={note} onChange={e => setNote(e.target.value)} className="field mb-4" />

      {error && <p className="mb-3 text-center text-sm font-medium text-rose-500">{error}</p>}

      {edit && !cancelled && (
        <div className="mb-3 grid gap-2 sm:grid-cols-2">
          <Button
            variant="secondary"
            icon="check"
            onClick={async () => {
              await logRecurring(edit)
              toast(`${edit.kind === 'income' ? 'Received' : 'Paid'} ${fmt(edit.amountMinor, edit.currency, { compactCents: true })}`)
              onClose()
            }}
          >
            Log {edit.kind === 'income' ? 'receipt' : edit.kind === 'loan' ? 'instalment' : 'payment'} now
          </Button>
          {edit.kind === 'loan' && remaining > 0 && (
            <Button variant="secondary" icon="coins" onClick={payoffNow}>
              Pay off {fmt(remaining, edit.currency, { compactCents: true })}
            </Button>
          )}
        </div>
      )}

      <Button size="lg" className="w-full" onClick={save}>
        {edit ? 'Save changes' : 'Add'}
      </Button>
      {edit && (
        <div className="mt-2 grid grid-cols-2 gap-2">
          <Button variant="secondary" onClick={() => setCancelled(!cancelled)}>
            {cancelled ? 'Reactivate' : 'Cancel it'}
          </Button>
          <Button variant="danger" icon="trash" onClick={remove}>
            Delete
          </Button>
        </div>
      )}

      {edit && (
        <div className="mt-6">
          <p className="eyebrow mb-2">
            {scheduleLabel(edit)} · ≈ {fmt(monthlyEquivalent(edit), edit.currency, { compactCents: true })}/month
            {cancelled && edit.cancelledAt && ` · cancelled ${shortDate(edit.cancelledAt)}`}
          </p>
          {edit.priceHistory && edit.priceHistory.length > 0 && (
            <div className="mb-4 rounded-xl bg-slate-50 p-3 text-xs dark:bg-slate-800/60">
              <p className="mb-1 font-semibold">Price history</p>
              {edit.priceHistory.map((p, i) => (
                <p key={i} className="num text-slate-500">
                  until {shortDate(p.date)}: {fmt(p.amountMinor, edit.currency)}
                </p>
              ))}
              <p className="num">now: {fmt(edit.amountMinor, edit.currency)}</p>
            </div>
          )}
          <p className="mb-2 text-xs font-semibold text-slate-500">Payment history ({history.length})</p>
          {history.length === 0 ? (
            <p className="text-xs text-slate-400">Nothing logged yet. Payments logged from Home, Plan or here appear below.</p>
          ) : (
            <div className="divide-y divide-slate-100 overflow-hidden rounded-xl border border-slate-100 dark:divide-slate-800 dark:border-slate-800">
              {history.slice(0, 24).map(t => (
                <TxnRow key={t.id} t={t} showDate onClick={() => openTxn(t)} />
              ))}
            </div>
          )}
        </div>
      )}
    </Sheet>
  )
}
