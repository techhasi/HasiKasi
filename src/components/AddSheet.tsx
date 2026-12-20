import { useEffect, useMemo, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, uid, CURRENCIES, type Currency, type Txn, type TxnType } from '../db/db'
import { useFinance } from '../lib/data'
import { parseAmount, fmt, symbolOf, rateOf, toInput } from '../lib/money'
import { todayISO, addDaysISO, friendlyDate } from '../lib/dates'
import { compressImage } from '../lib/image'
import { startNewPeriod } from '../lib/periods'
import { sortCats, suggestCategory, learnMerchant } from '../lib/categories'
import { equalSplitOwed, paidOf } from '../lib/receivables'
import { recentCategories, allTags } from '../lib/ledger'
import { advanceSchedule } from '../lib/recurring'
import { audit } from '../lib/audit'
import { toast } from '../ui/feedback'
import { Button, Label, Segmented, Toggle } from '../ui/kit'
import Icon from '../ui/Icon'
import Sheet from './Sheet'

const CATEGORY_COLORS = ['#f97316', '#eab308', '#84cc16', '#10b981', '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899', '#ef4444', '#64748b']

export interface AddInitial {
  type?: TxnType
  amount?: string
  currency?: Currency
  date?: string
  note?: string
  accountId?: string
  toAccountId?: string
  categoryId?: string
  merchant?: string
  tags?: string[]
  /** paying/receiving a scheduled item: links the txn and advances the schedule on save */
  recurringId?: string
  refund?: boolean
}

const TYPE_LABEL: Record<TxnType, string> = { expense: 'Expense', income: 'Income', transfer: 'Transfer' }

export default function AddSheet({
  onClose,
  initial,
  edit,
  onSaved
}: {
  onClose: () => void
  initial?: AddInitial
  /** when set, the sheet edits this existing transaction instead of adding */
  edit?: Txn
  onSaved?: (saved: Txn) => void
}) {
  const { settings, categories: allCategories, accounts: allAccounts, txns, fx } = useFinance()
  const accounts = useMemo(() => allAccounts.filter(a => !a.archived || a.id === edit?.accountId || a.id === edit?.toAccountId), [allAccounts, edit])
  const existingReceipt = useLiveQuery(() => (edit ? db.receipts.get(edit.id) : undefined), [edit?.id])

  const [type, setType] = useState<TxnType>(edit?.type ?? initial?.type ?? 'expense')
  const [refund, setRefund] = useState(edit?.refund ?? initial?.refund ?? false)
  const [amount, setAmount] = useState(edit ? toInput(edit.amountMinor) : (initial?.amount ?? ''))
  const [currency, setCurrency] = useState<Currency | null>(edit?.currency ?? initial?.currency ?? null)
  const [categoryId, setCategoryId] = useState<string | null>(edit?.categoryId || initial?.categoryId || null)
  const [accountId, setAccountId] = useState<string | null>(edit?.accountId ?? initial?.accountId ?? null)
  const [toAccountId, setToAccountId] = useState<string | null>(edit?.toAccountId ?? initial?.toAccountId ?? null)
  const [date, setDate] = useState(edit?.date ?? initial?.date ?? todayISO())
  const [time, setTime] = useState(edit?.time ?? '')
  const [note, setNote] = useState(edit?.note ?? initial?.note ?? '')
  const [merchant, setMerchant] = useState(edit?.merchant ?? initial?.merchant ?? '')
  const [tags, setTags] = useState<string[]>(edit?.tags ?? initial?.tags ?? [])
  const [tagText, setTagText] = useState('')
  const [receipt, setReceipt] = useState<File | null>(null)
  const [startsPeriod, setStartsPeriod] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [duplicate, setDuplicate] = useState<Txn | null>(null)
  const [more, setMore] = useState(!!(edit?.tags?.length || edit?.time || edit?.splits?.length))
  const [saveTemplate, setSaveTemplate] = useState(false)
  // Category split
  const [splitOn, setSplitOn] = useState(!!edit?.splits?.length)
  const [splits, setSplits] = useState<{ categoryId: string; amount: string }[]>(
    edit?.splits?.map(s => ({ categoryId: s.categoryId, amount: toInput(s.amountMinor) })) ?? []
  )
  // "Friends owe me" split (expenses only)
  const existingRec = useLiveQuery(() => (edit ? db.receivables.where('txnId').equals(edit.id).first() : undefined), [edit?.id])
  const [owedOn, setOwedOn] = useState(false)
  const [splitN, setSplitN] = useState(2)
  const [owedText, setOwedText] = useState('')
  const [owedManual, setOwedManual] = useState(false)
  const [person, setPerson] = useState('')
  const recLoaded = useRef(false)
  const suggestedFor = useRef('')

  const [received, setReceived] = useState(edit?.toAmountMinor ? toInput(edit.toAmountMinor) : '')

  // New-category mini form
  const [newCatOpen, setNewCatOpen] = useState(false)
  const [newCatName, setNewCatName] = useState('')
  const [newCatEmoji, setNewCatEmoji] = useState('✨')
  const [newCatColor, setNewCatColor] = useState(CATEGORY_COLORS[5])

  const fileRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (existingRec && !recLoaded.current) {
      recLoaded.current = true
      setOwedOn(true)
      setOwedManual(true)
      setOwedText(toInput(existingRec.amountMinor))
      setPerson(existingRec.person)
    }
  }, [existingRec])

  useEffect(() => {
    if (!owedOn || owedManual) return
    const minor = parseAmount(amount)
    setOwedText(minor ? toInput(equalSplitOwed(minor, splitN)) : '')
  }, [amount, splitN, owedOn, owedManual])

  // Refunds are filed under the EXPENSE category they reverse
  const catKind = type === 'income' && refund ? 'expense' : type === 'transfer' ? 'expense' : type
  const cats = useMemo(
    () => sortCats(allCategories.filter(c => c.kind === catKind && (!c.archived || c.id === edit?.categoryId))),
    [allCategories, catKind, edit?.categoryId]
  )
  const recent = useMemo(() => (type === 'transfer' ? [] : recentCategories(txns, catKind, 4).filter(id => cats.some(c => c.id === id))), [txns, catKind, cats, type])
  const knownTags = useMemo(() => allTags(txns), [txns])
  const merchants = useMemo(() => {
    const set = new Set<string>()
    for (const t of txns) if (t.merchant) set.add(t.merchant)
    return [...set].sort().slice(0, 300)
  }, [txns])

  // Smart category: when a known merchant is typed, preselect the category it was filed under before
  useEffect(() => {
    if (edit || type === 'transfer' || categoryId || !merchant.trim() || suggestedFor.current === merchant) return
    const m = merchant
    const id = setTimeout(async () => {
      suggestedFor.current = m
      const found = await suggestCategory(m, catKind)
      if (found) setCategoryId(c => c ?? found)
    }, 250)
    return () => clearTimeout(id)
  }, [merchant, catKind, type, categoryId, edit])

  const selectedCat = cats.find(c => c.id === categoryId)
  const preferredDefault = type === 'income' ? settings.defaultIncomeAccountId : settings.defaultExpenseAccountId
  const validPreferred = preferredDefault && accounts.some(a => a.id === preferredDefault) ? preferredDefault : undefined
  const effectiveAccountId = accountId ?? validPreferred ?? accounts[0]?.id ?? null
  const effectiveToAccountId = toAccountId ?? accounts.find(a => a.id !== effectiveAccountId)?.id ?? null
  const fromCur = accounts.find(a => a.id === effectiveAccountId)?.currency ?? 'LKR'
  const toCur = accounts.find(a => a.id === effectiveToAccountId)?.currency ?? 'LKR'
  const crossCurrency = type === 'transfer' && fromCur !== toCur
  const activeCurrency = type === 'transfer' ? fromCur : (currency ?? fromCur ?? settings.currency ?? 'LKR')
  const isSalary = !edit && type === 'income' && !refund && selectedCat?.name === 'Salary'
  const amountMinor = parseAmount(amount)
  const splitTotal = splits.reduce((s, x) => s + (parseAmount(x.amount) ?? 0), 0)
  const currencyOptions = useMemo(() => {
    const set = new Set<string>(['LKR', 'USD', ...Object.keys(settings.fxRates ?? {}), ...accounts.map(a => a.currency ?? 'LKR')])
    if (edit) set.add(edit.currency)
    return (CURRENCIES as readonly string[]).filter(c => set.has(c)).concat([...set].filter(c => !(CURRENCIES as readonly string[]).includes(c)))
  }, [settings.fxRates, accounts, edit])

  async function addCategory() {
    const name = newCatName.trim()
    if (!name || type === 'transfer') return
    const id = uid()
    await db.categories.add({ id, name, emoji: newCatEmoji || '✨', color: newCatColor, kind: catKind, order: cats.length })
    setCategoryId(id)
    setNewCatOpen(false)
    setNewCatName('')
  }

  function addTag(raw: string) {
    const t = raw.trim().replace(/^#/, '').toLowerCase().replace(/\s+/g, '-')
    if (t && !tags.includes(t)) setTags([...tags, t])
    setTagText('')
  }

  async function save() {
    if (!amountMinor) return setError('Enter a valid amount')
    if (!effectiveAccountId) return setError('Pick an account')
    let toAmountMinor: number | undefined
    if (type === 'transfer') {
      if (accounts.length < 2) return setError('Add a second account first (Wealth → Accounts)')
      if (!effectiveToAccountId || effectiveToAccountId === effectiveAccountId) return setError('Pick two different accounts')
      if (crossCurrency) {
        toAmountMinor = parseAmount(received) ?? undefined
        if (!toAmountMinor) return setError(`Enter the amount received in ${toCur}`)
      } else {
        toAmountMinor = amountMinor
      }
    } else if (!splitOn && (!categoryId || !cats.some(c => c.id === categoryId))) {
      return setError('Pick a category')
    }
    // Category split validation
    let cleanSplits: { categoryId: string; amountMinor: number }[] | undefined
    if (type !== 'transfer' && splitOn) {
      const rows = splits.map(s => ({ categoryId: s.categoryId, amountMinor: parseAmount(s.amount) ?? 0 })).filter(s => s.amountMinor > 0 && s.categoryId)
      if (rows.length < 2) return setError('A split needs at least two categories with amounts')
      if (rows.reduce((s, r) => s + r.amountMinor, 0) !== amountMinor)
        return setError(`Split parts add up to ${fmt(splitTotal, activeCurrency)}, not ${fmt(amountMinor, activeCurrency)}`)
      cleanSplits = rows
    }
    let owedMinor = 0
    if (type === 'expense' && owedOn) {
      const o = parseAmount(owedText)
      if (!o) return setError('Enter how much friends owe you')
      if (o > amountMinor) return setError("Friends can't owe more than the expense")
      owedMinor = o
    }
    if (existingRec) {
      const handled = paidOf(existingRec, await db.txns.where('receivableId').equals(existingRec.id).toArray()) + (existingRec.writtenOffMinor ?? 0)
      if (handled > 0 && !(type === 'expense' && owedOn)) return setError('Repayments are already recorded for this — you can’t remove the split')
      if (handled > owedMinor && type === 'expense' && owedOn)
        return setError(`Friends already repaid or you wrote off ${fmt(handled, existingRec.currency, { compactCents: true })} — they must owe at least that`)
    }
    setError('')

    // Duplicate check: same type + amount within ±2 days (skip when editing or after "Add anyway")
    if (!edit && !duplicate) {
      const near = await db.txns
        .where('date')
        .between(addDaysISO(date, -2), addDaysISO(date, 2), true, true)
        .filter(t => t.type === type && t.amountMinor === amountMinor && t.currency === activeCurrency)
        .first()
      if (near) {
        setDuplicate(near)
        return
      }
    }
    setSaving(true)
    try {
      const primaryCat = cleanSplits ? [...cleanSplits].sort((a, b) => b.amountMinor - a.amountMinor)[0].categoryId : categoryId
      // Freeze today's rate on foreign-currency entries so old totals don't move when rates change
      const fxRate = activeCurrency === 'LKR' ? undefined : edit?.currency === activeCurrency && edit.fxRate ? edit.fxRate : (rateOf(activeCurrency, fx) ?? undefined)
      const fields = {
        type,
        amountMinor,
        currency: activeCurrency,
        categoryId: type === 'transfer' ? '' : primaryCat!,
        accountId: effectiveAccountId,
        toAccountId: type === 'transfer' ? effectiveToAccountId! : undefined,
        toAmountMinor: type === 'transfer' ? toAmountMinor : undefined,
        date,
        time: time || undefined,
        note: note.trim(),
        merchant: type === 'transfer' ? undefined : merchant.trim() || undefined,
        tags: tags.length ? tags : undefined,
        refund: type === 'income' && refund ? true : undefined,
        splits: cleanSplits,
        fxRate,
        ownShareMinor: type === 'expense' && owedOn ? amountMinor - (owedMinor - (existingRec?.writtenOffMinor ?? 0)) : undefined,
        updatedAt: edit ? Date.now() : undefined
      }

      let saved: Txn
      if (edit) {
        saved = { ...edit, ...fields }
        await db.txns.update(edit.id, fields)
        await audit('Edited transaction', edit.date)
      } else {
        const willStartPeriod = isSalary && startsPeriod
        if (willStartPeriod) await startNewPeriod(date)
        saved = { id: uid(), ...fields, recurringId: initial?.recurringId, startsPeriod: willStartPeriod || undefined, createdAt: Date.now() }
        await db.txns.add(saved)
        // Paying a scheduled item from here rolls its schedule forward
        if (initial?.recurringId) {
          const r = await db.recurring.get(initial.recurringId)
          if (r) await db.recurring.update(r.id, { nextDue: advanceSchedule(r), ...(r.kind === 'loan' ? { paidMinor: (r.paidMinor ?? 0) + amountMinor } : {}) })
        }
      }

      if (type === 'expense' && owedOn) {
        if (existingRec) await db.receivables.update(existingRec.id, { person: person.trim(), amountMinor: owedMinor, currency: activeCurrency })
        else await db.receivables.add({ id: uid(), txnId: saved.id, person: person.trim(), amountMinor: owedMinor, currency: activeCurrency, createdAt: Date.now() })
      } else if (existingRec) {
        await db.receivables.delete(existingRec.id)
      }

      if (receipt) {
        const blob = await compressImage(receipt)
        await db.receipts.put({ txnId: saved.id, blob })
      }
      if (merchant.trim() && primaryCat && type !== 'transfer' && !cleanSplits) learnMerchant(merchant, primaryCat).catch(() => {})
      if (saveTemplate) {
        await db.templates.add({
          id: uid(),
          name: merchant.trim() || note.trim() || selectedCat?.name || TYPE_LABEL[type],
          type,
          amountMinor,
          currency: activeCurrency,
          categoryId: fields.categoryId,
          accountId: effectiveAccountId,
          toAccountId: fields.toAccountId,
          merchant: fields.merchant,
          note: fields.note,
          tags: fields.tags,
          uses: 1,
          createdAt: Date.now()
        })
      }
      onSaved?.(saved)
      toast(edit ? 'Changes saved' : `${refund && type === 'income' ? 'Refund' : TYPE_LABEL[type]} added`, {
        action: edit
          ? undefined
          : {
              label: 'Undo',
              run: async () => {
                await db.transaction('rw', [db.txns, db.receipts, db.receivables], async () => {
                  await db.txns.delete(saved.id)
                  await db.receipts.delete(saved.id)
                  await db.receivables.where('txnId').equals(saved.id).delete()
                })
              }
            }
      })
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save')
      setSaving(false)
    }
  }

  const accent = type === 'expense' ? 'text-rose-600 dark:text-rose-400' : type === 'income' ? 'text-emerald-600 dark:text-emerald-400' : 'text-sky-600 dark:text-sky-400'

  return (
    <Sheet onClose={onClose} title={edit ? 'Edit transaction' : null}>
      {!edit && (
        <Segmented
          className="mb-5"
          value={type}
          onChange={t => {
            setType(t)
            setCategoryId(null)
            setSplitOn(false)
            setRefund(false)
          }}
          options={(['expense', 'income', 'transfer'] as const).map(t => ({ id: t, label: TYPE_LABEL[t] }))}
        />
      )}

      {/* Amount */}
      <div className="mb-1 flex items-center justify-center gap-2">
        {type === 'transfer' ? (
          <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-sm font-semibold text-slate-500 dark:bg-slate-800 dark:text-slate-400">{fromCur}</span>
        ) : (
          <select
            aria-label="Currency"
            value={activeCurrency}
            onChange={e => setCurrency(e.target.value)}
            className="rounded-lg bg-slate-100 px-2 py-1 text-sm font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300"
          >
            {currencyOptions.map(c => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        )}
        <input
          autoFocus={!edit}
          inputMode="decimal"
          aria-label="Amount"
          placeholder="0"
          value={amount}
          onChange={e => {
            setAmount(e.target.value)
            setDuplicate(null)
          }}
          onKeyDown={e => e.key === 'Enter' && save()}
          className={`num w-48 bg-transparent text-center text-5xl font-bold tracking-tight outline-none placeholder:text-slate-300 dark:placeholder:text-slate-700 ${accent}`}
        />
      </div>
      <p className="mb-5 text-center text-xs text-slate-400">
        {activeCurrency !== 'LKR' && amountMinor && rateOf(activeCurrency, fx)
          ? `≈ ${fmt(Math.round(amountMinor * rateOf(activeCurrency, fx)!), 'LKR', { compactCents: true })} at ${rateOf(activeCurrency, fx)} LKR/${activeCurrency}`
          : type === 'transfer'
            ? 'Amount sent'
            : '\u00a0'}
      </p>

      {crossCurrency && (
        <div className="mb-4 rounded-2xl bg-amber-50 p-3 dark:bg-amber-500/10">
          <Label>Amount received ({toCur})</Label>
          <input inputMode="decimal" placeholder="0.00" value={received} onChange={e => setReceived(e.target.value)} className="field num" />
          <p className="mt-1.5 text-xs text-amber-700 dark:text-amber-400">Enter exactly what landed in the destination account so both balances stay right.</p>
        </div>
      )}

      {type === 'transfer' ? (
        <div className="mb-4 grid grid-cols-[1fr_auto_1fr] items-end gap-2">
          <div>
            <Label htmlFor="from">From</Label>
            <select id="from" value={effectiveAccountId ?? ''} onChange={e => setAccountId(e.target.value)} className="field">
              {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </div>
          <button
            aria-label="Swap accounts"
            onClick={() => {
              setAccountId(effectiveToAccountId)
              setToAccountId(effectiveAccountId)
            }}
            className="mb-1 flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <Icon name="transfer" size={18} />
          </button>
          <div>
            <Label htmlFor="to">To</Label>
            <select id="to" value={effectiveToAccountId ?? ''} onChange={e => setToAccountId(e.target.value)} className="field">
              {accounts.filter(a => a.id !== effectiveAccountId).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </div>
        </div>
      ) : (
        <>
          {/* Merchant */}
          <div className="mb-4">
            <Label htmlFor="merchant">{type === 'expense' ? 'Paid to' : refund ? 'Refunded by' : 'Received from'}</Label>
            <input id="merchant" list="merchant-list" value={merchant} onChange={e => setMerchant(e.target.value)} placeholder={type === 'expense' ? 'Shop, person or service' : 'Employer, client, person'} className="field" />
            <datalist id="merchant-list">
              {merchants.map(m => <option key={m} value={m} />)}
            </datalist>
          </div>

          {type === 'income' && !edit?.startsPeriod && (
            <label className="mb-4 flex items-center justify-between gap-3 rounded-xl bg-slate-50 px-3 py-2.5 dark:bg-slate-800/60">
              <span>
                <span className="block text-sm font-medium">This is a refund</span>
                <span className="block text-xs text-slate-500">Reduces spending in a category instead of counting as income</span>
              </span>
              <Toggle checked={refund} onChange={v => { setRefund(v); setCategoryId(null) }} label="Refund" />
            </label>
          )}

          {/* Category */}
          {!splitOn && (
            <>
              <div className="mb-1.5 flex items-center justify-between">
                <Label>{refund ? 'Category refunded' : 'Category'}</Label>
                {recent.length > 0 && !categoryId && <span className="text-[11px] text-slate-400">Recent first</span>}
              </div>
              <div className="mb-4 grid grid-cols-4 gap-2 sm:grid-cols-5">
                {[...recent.map(id => cats.find(c => c.id === id)!), ...cats.filter(c => !recent.includes(c.id))].map(c => (
                  <button
                    key={c.id}
                    onClick={() => setCategoryId(c.id)}
                    aria-pressed={categoryId === c.id}
                    className={`flex flex-col items-center gap-1 rounded-xl border p-2 ${
                      categoryId === c.id ? 'border-accent-500 bg-accent-500/10' : 'border-transparent bg-slate-50 hover:bg-slate-100 dark:bg-slate-800/60 dark:hover:bg-slate-800'
                    }`}
                  >
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg text-base" style={{ backgroundColor: `${c.color}22` }}>{c.emoji}</span>
                    <span className="w-full truncate text-center text-[10px] font-medium">{c.name}</span>
                  </button>
                ))}
                <button onClick={() => setNewCatOpen(o => !o)} className="flex flex-col items-center gap-1 rounded-xl border border-dashed border-slate-300 p-2 text-slate-400 dark:border-slate-600">
                  <span className="flex h-8 w-8 items-center justify-center"><Icon name="plus" size={18} /></span>
                  <span className="text-[10px] font-medium">New</span>
                </button>
              </div>
            </>
          )}

          {newCatOpen && (
            <div className="mb-4 rounded-2xl bg-slate-50 p-3 dark:bg-slate-800/60">
              <div className="mb-2 flex gap-2">
                <input aria-label="Emoji" value={newCatEmoji} onChange={e => setNewCatEmoji(e.target.value.slice(-2))} className="field w-12 text-center text-lg" />
                <input placeholder="Category name" value={newCatName} onChange={e => setNewCatName(e.target.value)} className="field flex-1" />
              </div>
              <div className="mb-2 flex flex-wrap gap-1.5">
                {CATEGORY_COLORS.map(c => (
                  <button key={c} aria-label={`Colour ${c}`} onClick={() => setNewCatColor(c)} className={`h-6 w-6 rounded-full ${newCatColor === c ? 'ring-2 ring-slate-400 ring-offset-2 dark:ring-offset-slate-900' : ''}`} style={{ backgroundColor: c }} />
                ))}
              </div>
              <Button size="sm" className="w-full" onClick={addCategory}>Add category</Button>
            </div>
          )}

          {/* Split across categories */}
          {!refund && (
            <div className="mb-4">
              {!splitOn ? (
                <button
                  onClick={() => {
                    setSplitOn(true)
                    const half = amountMinor ? Math.floor(amountMinor / 2) : 0
                    setSplits([
                      { categoryId: categoryId ?? cats[0]?.id ?? '', amount: half ? toInput(amountMinor! - half) : '' },
                      { categoryId: cats.find(c => c.id !== categoryId)?.id ?? '', amount: half ? toInput(half) : '' }
                    ])
                  }}
                  className="flex items-center gap-1.5 text-xs font-semibold text-accent-600 dark:text-accent-400"
                >
                  <Icon name="split" size={14} /> Split across categories
                </button>
              ) : (
                <div className="rounded-2xl bg-slate-50 p-3 dark:bg-slate-800/60">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-sm font-medium">Split</span>
                    <button onClick={() => { setSplitOn(false); setSplits([]) }} className="text-xs font-semibold text-slate-500">Remove split</button>
                  </div>
                  {splits.map((s, i) => (
                    <div key={i} className="mb-2 flex gap-2">
                      <select aria-label="Split category" value={s.categoryId} onChange={e => setSplits(splits.map((x, j) => (j === i ? { ...x, categoryId: e.target.value } : x)))} className="field flex-1">
                        {cats.map(c => <option key={c.id} value={c.id}>{c.emoji} {c.name}</option>)}
                      </select>
                      <input aria-label="Split amount" inputMode="decimal" value={s.amount} onChange={e => setSplits(splits.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} className="field num w-28" placeholder="0.00" />
                      {splits.length > 2 && (
                        <button aria-label="Remove part" onClick={() => setSplits(splits.filter((_, j) => j !== i))} className="px-1 text-slate-400"><Icon name="x" size={16} /></button>
                      )}
                    </div>
                  ))}
                  <div className="flex items-center justify-between text-xs">
                    <button onClick={() => setSplits([...splits, { categoryId: cats[0]?.id ?? '', amount: '' }])} className="font-semibold text-accent-600 dark:text-accent-400">+ Add part</button>
                    {amountMinor ? (
                      <span className={`num ${splitTotal === amountMinor ? 'text-emerald-600' : 'text-amber-600'}`}>
                        {splitTotal === amountMinor ? 'Balanced' : `${fmt(amountMinor - splitTotal, activeCurrency)} ${amountMinor - splitTotal > 0 ? 'unassigned' : 'too much'}`}
                      </span>
                    ) : null}
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* Date + Account */}
      <div className="mb-4 grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="date">Date</Label>
          <input id="date" type="date" value={date} onChange={e => { setDate(e.target.value); setDuplicate(null) }} className="field" />
          {date > todayISO() && <p className="mt-1 text-[11px] text-amber-600">Future date</p>}
        </div>
        {type !== 'transfer' && (
          <div>
            <Label htmlFor="account">Account</Label>
            <select id="account" value={effectiveAccountId ?? ''} onChange={e => setAccountId(e.target.value)} className="field">
              {accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </div>
        )}
      </div>

      <Label htmlFor="note">Note</Label>
      <input id="note" placeholder="Optional" value={note} onChange={e => setNote(e.target.value)} className="field mb-4" />

      {/* Friends owe me (expense only) */}
      {type === 'expense' && (
        <div className="mb-4 rounded-2xl bg-slate-50 p-3 dark:bg-slate-800/60">
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm font-medium">Friends owe me part of this</span>
            <Toggle checked={owedOn} onChange={setOwedOn} label="Friends owe me" />
          </div>
          {owedOn && (
            <div className="mt-3">
              <div className="mb-3 flex items-center gap-2 text-sm">
                <span className="text-slate-500">Split between</span>
                <button aria-label="Fewer people" onClick={() => { setSplitN(n => Math.max(2, n - 1)); setOwedManual(false) }} className="h-7 w-7 rounded-full bg-slate-200 font-bold dark:bg-slate-700">−</button>
                <span className="num w-5 text-center font-semibold">{splitN}</span>
                <button aria-label="More people" onClick={() => { setSplitN(n => Math.min(30, n + 1)); setOwedManual(false) }} className="h-7 w-7 rounded-full bg-slate-200 font-bold dark:bg-slate-700">+</button>
                <span className="text-slate-500">people (incl. me)</span>
              </div>
              <Label>They owe me ({activeCurrency})</Label>
              <input inputMode="decimal" value={owedText} onChange={e => { setOwedText(e.target.value); setOwedManual(true) }} placeholder="0.00" className="field num mb-3" />
              <Label>Who? (optional)</Label>
              <input value={person} onChange={e => setPerson(e.target.value)} placeholder="Leave empty for “Friends”" className="field mb-2" />
              {(() => {
                const o = parseAmount(owedText)
                return amountMinor && o && o <= amountMinor ? (
                  <p className="text-xs text-slate-500">
                    Your share: <b>{fmt(amountMinor - o, activeCurrency, { compactCents: true })}</b> — only this counts toward budgets and stats. The full {fmt(amountMinor, activeCurrency, { compactCents: true })} still leaves your account.
                  </p>
                ) : null
              })()}
            </div>
          )}
        </div>
      )}

      {/* More: time, tags, receipt, template */}
      <button onClick={() => setMore(m => !m)} className="mb-3 flex items-center gap-1 text-xs font-semibold text-slate-500">
        <Icon name="chevronDown" size={14} className={more ? 'rotate-180' : ''} /> {more ? 'Fewer options' : 'Time, tags, receipt, template'}
      </button>
      {more && (
        <div className="mb-4 space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="time">Time</Label>
              <input id="time" type="time" value={time} onChange={e => setTime(e.target.value)} className="field" />
            </div>
            <div>
              <Label>Receipt</Label>
              <input ref={fileRef} type="file" accept="image/*" hidden onChange={e => setReceipt(e.target.files?.[0] ?? null)} />
              <button onClick={() => fileRef.current?.click()} className="field flex items-center gap-2 truncate text-left text-slate-500">
                <Icon name="receipt" size={16} />
                <span className="truncate">{receipt ? receipt.name : existingReceipt ? 'Replace photo' : 'Attach photo'}</span>
              </button>
            </div>
          </div>
          <div>
            <Label htmlFor="tags">Tags</Label>
            <div className="field flex flex-wrap items-center gap-1.5">
              {tags.map(t => (
                <span key={t} className="flex items-center gap-1 rounded-md bg-accent-500/10 px-1.5 py-0.5 text-xs font-medium text-accent-700 dark:text-accent-300">
                  #{t}
                  <button aria-label={`Remove ${t}`} onClick={() => setTags(tags.filter(x => x !== t))}><Icon name="x" size={12} /></button>
                </span>
              ))}
              <input
                id="tags"
                list="tag-list"
                value={tagText}
                onChange={e => setTagText(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' || e.key === ',' || e.key === ' ') {
                    e.preventDefault()
                    addTag(tagText)
                  } else if (e.key === 'Backspace' && !tagText && tags.length) setTags(tags.slice(0, -1))
                }}
                onBlur={() => tagText && addTag(tagText)}
                placeholder={tags.length ? '' : 'trip, work, family…'}
                className="min-w-20 flex-1 bg-transparent text-sm outline-none"
              />
              <datalist id="tag-list">{knownTags.map(t => <option key={t} value={t} />)}</datalist>
            </div>
          </div>
          {!edit && (
            <label className="flex items-center justify-between gap-3">
              <span className="text-sm">Save as a quick-add template</span>
              <Toggle checked={saveTemplate} onChange={setSaveTemplate} label="Save as template" />
            </label>
          )}
        </div>
      )}

      {isSalary && (
        <label className="mb-4 flex items-center justify-between gap-3 rounded-2xl bg-emerald-50 p-3 dark:bg-emerald-500/10">
          <span className="text-sm font-medium text-emerald-800 dark:text-emerald-300">Start a new budget cycle from this date</span>
          <Toggle checked={startsPeriod} onChange={setStartsPeriod} label="Start new cycle" />
        </label>
      )}

      {edit?.startsPeriod && (
        <p className="mb-4 rounded-2xl bg-amber-50 p-3 text-xs text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">This salary started a budget cycle. Editing it won't move the cycle's start date.</p>
      )}

      {duplicate && (
        <div className="mb-3 rounded-2xl border border-amber-300 bg-amber-50 p-3 dark:border-amber-500/30 dark:bg-amber-500/10" role="alert">
          <p className="text-sm font-semibold text-amber-800 dark:text-amber-300">Possible duplicate</p>
          <p className="mt-0.5 text-xs text-amber-700 dark:text-amber-400">
            A {duplicate.type} of {fmt(duplicate.amountMinor, duplicate.currency, { compactCents: true })} already exists on {friendlyDate(duplicate.date)}
            {duplicate.note && ` (“${duplicate.note}”)`}. Save anyway?
          </p>
        </div>
      )}

      {error && <p className="mb-3 text-center text-sm font-medium text-rose-600" role="alert">{error}</p>}

      <Button size="lg" className={`w-full ${duplicate ? '!bg-amber-600' : ''}`} onClick={save} disabled={saving}>
        {saving ? 'Saving…' : duplicate ? 'Add anyway' : edit ? 'Save changes' : `Add ${refund && type === 'income' ? 'refund' : TYPE_LABEL[type].toLowerCase()}`}
        {!saving && amountMinor ? <span className="num font-medium opacity-80">· {symbolOf(activeCurrency)} {toInput(amountMinor).replace(/\.00$/, '')}</span> : null}
      </Button>
    </Sheet>
  )
}
