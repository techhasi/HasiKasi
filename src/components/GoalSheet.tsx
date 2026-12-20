import { useMemo, useState } from 'react'
import { db, uid, type Goal } from '../db/db'
import { useFinance } from '../lib/data'
import { fmt, parseAmount, toInput } from '../lib/money'
import { goalView } from '../lib/goals'
import { shortDate, todayISO } from '../lib/dates'
import { audit } from '../lib/audit'
import { confirmDialog, toast } from '../ui/feedback'
import { Button, Glyph, Label, Progress, Segmented } from '../ui/kit'
import Sheet from './Sheet'

const GOAL_EMOJI = ['🎯', '🏠', '🚗', '✈️', '🎓', '💍', '🛡️', '💻', '👶', '🏖️', '📱', '💰']
const GOAL_COLORS = ['#6366f1', '#10b981', '#f59e0b', '#06b6d4', '#ec4899', '#8b5cf6', '#ef4444', '#64748b']

/** Create or edit a savings goal (target, date, linked account). */
export function GoalEditSheet({ edit, onClose }: { edit?: Goal; onClose: () => void }) {
  const { accounts } = useFinance()
  const [name, setName] = useState(edit?.name ?? '')
  const [emoji, setEmoji] = useState(edit?.emoji ?? '🎯')
  const [color, setColor] = useState(edit?.color ?? GOAL_COLORS[0])
  const [target, setTarget] = useState(edit ? toInput(edit.targetMinor) : '')
  const [date, setDate] = useState(edit?.targetDate ?? '')
  const [accountId, setAccountId] = useState(edit?.accountId ?? '')
  const [note, setNote] = useState(edit?.note ?? '')
  const [error, setError] = useState('')

  async function save() {
    const targetMinor = parseAmount(target)
    if (!name.trim()) return setError('Name your goal')
    if (!targetMinor) return setError('Enter a target amount')
    if (date && date <= todayISO() && !edit) return setError('Pick a future target date, or leave it empty')
    const fields = { name: name.trim(), emoji, color, targetMinor, targetDate: date || undefined, accountId: accountId || undefined, note: note.trim() }
    if (edit) await db.goals.update(edit.id, fields)
    else await db.goals.add({ id: uid(), ...fields, createdAt: Date.now() })
    toast(edit ? 'Goal saved' : 'Goal created')
    onClose()
  }

  async function remove() {
    if (!edit) return
    if (!(await confirmDialog({ title: `Delete “${edit.name}”?`, body: 'Its contribution history goes too. Your account balances are not affected.', confirmLabel: 'Delete', danger: true }))) return
    await db.transaction('rw', db.goals, db.goalEntries, async () => {
      await db.goalEntries.where('goalId').equals(edit.id).delete()
      await db.goals.delete(edit.id)
    })
    await audit('Deleted goal', edit.name)
    toast('Goal deleted')
    onClose()
  }

  return (
    <Sheet onClose={onClose} title={edit ? 'Edit goal' : 'New savings goal'}>
      <Label>Name</Label>
      <input autoFocus={!edit} placeholder="e.g. Emergency fund" value={name} onChange={e => setName(e.target.value)} className="field mb-4" />
      <div className="mb-4 flex flex-wrap gap-1.5">
        {GOAL_EMOJI.map(e => (
          <button key={e} onClick={() => setEmoji(e)} className={`h-10 w-10 rounded-xl text-xl ${emoji === e ? 'bg-accent-500/15 ring-2 ring-accent-500' : 'bg-slate-50 dark:bg-slate-800'}`}>
            {e}
          </button>
        ))}
      </div>
      <div className="mb-4 flex gap-2">
        {GOAL_COLORS.map(c => (
          <button key={c} aria-label={`Colour ${c}`} onClick={() => setColor(c)} className={`h-7 w-7 rounded-full ${color === c ? 'ring-2 ring-slate-400 ring-offset-2 dark:ring-offset-slate-900' : ''}`} style={{ backgroundColor: c }} />
        ))}
      </div>
      <div className="mb-4 grid grid-cols-2 gap-3">
        <div>
          <Label>Target (Rs)</Label>
          <input inputMode="decimal" value={target} onChange={e => setTarget(e.target.value)} className="field num" />
        </div>
        <div>
          <Label>By (optional)</Label>
          <input type="date" value={date} onChange={e => setDate(e.target.value)} className="field" />
        </div>
      </div>
      <Label>Kept in (optional)</Label>
      <select value={accountId} onChange={e => setAccountId(e.target.value)} className="field mb-4">
        <option value="">Not linked</option>
        {accounts
          .filter(a => !a.archived)
          .map(a => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
      </select>
      <Label>Note</Label>
      <input value={note} onChange={e => setNote(e.target.value)} className="field mb-4" />
      {error && <p className="mb-3 text-center text-sm font-medium text-rose-500">{error}</p>}
      <Button size="lg" className="w-full" onClick={save}>
        {edit ? 'Save' : 'Create goal'}
      </Button>
      {edit && (
        <div className="mt-2 grid grid-cols-2 gap-2">
          <Button
            variant="secondary"
            onClick={async () => {
              await db.goals.update(edit.id, { archived: edit.archived ? undefined : true })
              toast(edit.archived ? 'Goal restored' : 'Goal archived')
              onClose()
            }}
          >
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

/** A goal's progress, contribution/withdrawal entry and history. */
export function GoalDetailSheet({ goal, onClose, onEdit }: { goal: Goal; onClose: () => void; onEdit: () => void }) {
  const { goalEntries, accById } = useFinance()
  const v = useMemo(() => goalView(goal, goalEntries, todayISO()), [goal, goalEntries])
  const entries = goalEntries.filter(e => e.goalId === goal.id).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt)
  const [dir, setDir] = useState<'in' | 'out'>('in')
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(todayISO())
  const [note, setNote] = useState('')
  const [error, setError] = useState('')

  async function addEntry() {
    const minor = parseAmount(amount)
    if (!minor) return setError('Enter an amount')
    if (dir === 'out' && minor > v.savedMinor) return setError(`Only ${fmt(v.savedMinor)} saved so far`)
    await db.goalEntries.add({ id: uid(), goalId: goal.id, amountMinor: dir === 'in' ? minor : -minor, date, note: note.trim(), createdAt: Date.now() })
    const after = v.savedMinor + (dir === 'in' ? minor : -minor)
    toast(after >= goal.targetMinor && v.savedMinor < goal.targetMinor ? `🎉 ${goal.name} reached!` : dir === 'in' ? 'Contribution added' : 'Withdrawal recorded')
    setAmount('')
    setNote('')
    setError('')
  }

  return (
    <Sheet
      onClose={onClose}
      title={
        <div className="flex items-center justify-between gap-2">
          <span className="truncate">{goal.name}</span>
          <Button size="sm" variant="secondary" icon="edit" onClick={onEdit}>
            Edit
          </Button>
        </div>
      }
    >
      <div className="mb-4 flex items-center gap-3">
        <Glyph emoji={goal.emoji} color={goal.color} size={48} />
        <div className="flex-1">
          <p className="num text-2xl font-bold">{fmt(v.savedMinor, 'LKR', { compactCents: true })}</p>
          <p className="text-xs text-slate-500">of {fmt(goal.targetMinor, 'LKR', { compactCents: true })}{goal.accountId && accById.get(goal.accountId) ? ` · kept in ${accById.get(goal.accountId)!.name}` : ''}</p>
        </div>
        <p className="text-lg font-semibold">{Math.round(v.progress * 100)}%</p>
      </div>
      <Progress value={v.progress} color={goal.color} height={8} />
      <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
        <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
          <p className="text-slate-500">{goal.targetDate ? `Needed per month to ${shortDate(goal.targetDate)}` : 'Remaining'}</p>
          <p className="num text-sm font-semibold">{fmt(v.monthlyNeededMinor ?? v.remainingMinor, 'LKR', { compactCents: true })}</p>
        </div>
        <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
          <p className="text-slate-500">At your 3-month pace</p>
          <p className="text-sm font-semibold">{v.done ? 'Reached' : v.eta ? `Done by ${shortDate(v.eta)}` : 'No recent contributions'}</p>
        </div>
      </div>
      <p className="mt-2 text-[11px] text-slate-500">Goals earmark money; they don't move it between accounts.</p>

      <div className="mt-5 rounded-2xl border border-slate-200 p-3 dark:border-slate-700">
        <Segmented size="sm" className="mb-3" value={dir} onChange={setDir} options={[{ id: 'in', label: 'Add money' }, { id: 'out', label: 'Withdraw' }]} />
        <div className="mb-2 grid grid-cols-2 gap-2">
          <input aria-label="Amount" inputMode="decimal" placeholder="Amount (Rs)" value={amount} onChange={e => setAmount(e.target.value)} className="field num" />
          <input aria-label="Date" type="date" value={date} onChange={e => setDate(e.target.value)} className="field" />
        </div>
        <input aria-label="Note" placeholder="Note (optional)" value={note} onChange={e => setNote(e.target.value)} className="field mb-2" />
        {error && <p className="mb-2 text-sm text-rose-500">{error}</p>}
        <Button className="w-full" onClick={addEntry}>
          {dir === 'in' ? 'Add contribution' : 'Record withdrawal'}
        </Button>
      </div>

      <p className="eyebrow mb-2 mt-5">History</p>
      {entries.length === 0 ? (
        <p className="text-sm text-slate-500">No contributions yet.</p>
      ) : (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {entries.map(e => (
            <li key={e.id} className="flex items-center gap-3 py-2.5 text-sm">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{e.amountMinor >= 0 ? 'Contribution' : 'Withdrawal'}</p>
                <p className="truncate text-xs text-slate-500">
                  {shortDate(e.date)}
                  {e.note && ` · ${e.note}`}
                </p>
              </div>
              <span className={`num font-semibold ${e.amountMinor >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-500'}`}>
                {e.amountMinor >= 0 ? '+' : '−'}
                {fmt(Math.abs(e.amountMinor), 'LKR', { compactCents: true })}
              </span>
              <button
                aria-label="Delete entry"
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-rose-500 dark:hover:bg-slate-800"
                onClick={async () => {
                  await db.goalEntries.delete(e.id)
                  toast('Entry removed', { action: { label: 'Undo', run: () => void db.goalEntries.add(e) } })
                }}
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  )
}
