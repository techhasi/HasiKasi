import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import {
  db,
  DEFAULT_SETTINGS,
  type Account,
  type Category,
  type Goal,
  type GoalEntry,
  type Investment,
  type Period,
  type Receivable,
  type Recurring,
  type Settings,
  type Template,
  type Txn
} from '../db/db'
import { fxOf, type FxTable } from './money'

/**
 * One live subscription per table for the whole app. Screens read from here instead of
 * each opening their own `db.txns.toArray()` query, so a large history is loaded once.
 */
export interface FinanceData {
  loaded: boolean
  settings: Settings
  fx: FxTable
  txns: Txn[]
  categories: Category[]
  accounts: Account[]
  periods: Period[]
  recurring: Recurring[]
  investments: Investment[]
  receivables: Receivable[]
  goals: Goal[]
  goalEntries: GoalEntry[]
  templates: Template[]
  catById: Map<string, Category>
  accById: Map<string, Account>
}

const Ctx = createContext<FinanceData | null>(null)

export function FinanceProvider({ children }: { children: ReactNode }) {
  const settings = useLiveQuery(() => db.settings.get('app'), [])
  const txns = useLiveQuery(() => db.txns.toArray(), [])
  const categories = useLiveQuery(() => db.categories.toArray(), [])
  const accounts = useLiveQuery(() => db.accounts.toArray(), [])
  const periods = useLiveQuery(() => db.periods.orderBy('startDate').toArray(), [])
  const recurring = useLiveQuery(() => db.recurring.orderBy('nextDue').toArray(), [])
  const investments = useLiveQuery(() => db.investments.toArray(), [])
  const receivables = useLiveQuery(() => db.receivables.toArray(), [])
  const goals = useLiveQuery(() => db.goals.toArray(), [])
  const goalEntries = useLiveQuery(() => db.goalEntries.toArray(), [])
  const templates = useLiveQuery(() => db.templates.toArray(), [])

  const value = useMemo<FinanceData>(() => {
    const s = settings ?? DEFAULT_SETTINGS
    const cats = categories ?? []
    const accs = accounts ?? []
    return {
      loaded: !!(txns && categories && accounts && periods),
      settings: s,
      fx: fxOf(s),
      txns: txns ?? [],
      categories: cats,
      accounts: accs,
      periods: periods ?? [],
      recurring: recurring ?? [],
      investments: investments ?? [],
      receivables: receivables ?? [],
      goals: goals ?? [],
      goalEntries: goalEntries ?? [],
      templates: templates ?? [],
      catById: new Map(cats.map(c => [c.id, c])),
      accById: new Map(accs.map(a => [a.id, a]))
    }
  }, [settings, txns, categories, accounts, periods, recurring, investments, receivables, goals, goalEntries, templates])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

export function useFinance(): FinanceData {
  const v = useContext(Ctx)
  if (!v) throw new Error('useFinance outside FinanceProvider')
  return v
}
