import Dexie, { type EntityTable } from 'dexie'

/** ISO 4217 code. LKR is the reporting (base) currency; others convert via rates in Settings. */
export type Currency = string
/** Currencies offered in pickers (any ISO code is accepted in data). */
export const CURRENCIES = ['LKR', 'USD', 'EUR', 'GBP', 'INR', 'THB', 'AUD', 'AED', 'SGD', 'JPY'] as const
export const BASE_CURRENCY = 'LKR'
export type TxnType = 'expense' | 'income' | 'transfer'
/** Types that have a category and count toward totals (i.e. not transfers). */
export type CategoryKind = 'expense' | 'income'
export type Theme = 'system' | 'light' | 'dark'

export interface Category {
  id: string
  name: string
  emoji: string
  color: string
  kind: CategoryKind
  builtin?: boolean
  /** expense categories only: monthly budget in LKR minor units (unset = no budget) */
  budgetMinor?: number
  /** manual sort position within its kind (unset = seed order) */
  order?: number
  /** budget rollover: unspent (or overspent) budget carries into the next cycle */
  rollover?: boolean
  /** rollover counts cycles starting on/after this ISO date (when it was switched on) */
  rolloverSince?: string
  /** hidden from pickers; existing transactions keep it */
  archived?: boolean
}

export type AccountType = 'cash' | 'bank' | 'debit' | 'credit' | 'wallet' | 'other'

export interface Account {
  id: string
  name: string
  type: AccountType
  color: string
  /** account's own currency; balances are kept in it (default LKR) */
  currency?: Currency
  /** opening balance in minor units of the account's currency */
  openingMinor: number
  /** last 3-4 digits of the card/account, used to auto-match SMS imports */
  numberHint?: string
  /** bank accounts: flag as a savings account (shown distinctly) */
  isSavings?: boolean
  /** credit cards: this month's statement amount due (LKR minor); unset = use outstanding balance */
  statementMinor?: number
  /** credit cards: "YYYY-MM" when the bill was last marked paid, hides the due reminder */
  lastPaidMonth?: string
  /** credit cards: credit limit (LKR minor), used to show available credit */
  creditLimitMinor?: number
  /** hidden from pickers and lists; balance still counts toward net worth */
  archived?: boolean
  /** optional emoji shown instead of the type icon */
  emoji?: string
}

export interface Txn {
  id: string
  type: TxnType
  /** amount in minor units (cents) of `currency` */
  amountMinor: number
  currency: Currency
  /** empty string for transfers (no category) */
  categoryId: string
  /** source account for expenses/transfers, destination for income */
  accountId: string
  /** transfers only: destination account */
  toAccountId?: string
  /** transfers only: amount arriving in the destination account's currency
   *  (differs from amountMinor for cross-currency transfers) */
  toAmountMinor?: number
  /** ISO date YYYY-MM-DD */
  date: string
  note: string
  /** income only: this txn (salary) started a new budget period */
  startsPeriod?: boolean
  /** balance correction: affects account balances but not spending/earning totals */
  adjustment?: boolean
  /** expenses only: the part that is really mine (amountMinor minus what friends owe). Unset = all of it.
   *  Budgets, stats and totals use this; account balances always use the full amountMinor. */
  ownShareMinor?: number
  /** repayment from a friend: balance-only entry (like an adjustment) linked to the receivable it settles */
  receivableId?: string
  /** income only: money back for an earlier purchase. `categoryId` is an EXPENSE category and the
   *  amount reduces that category's spending instead of counting as earnings. */
  refund?: boolean
  /** expense/income: amount spread over several categories (sums to amountMinor). `categoryId` holds the largest part. */
  splits?: { categoryId: string; amountMinor: number }[]
  /** who was paid / who paid (shop, person, employer) */
  merchant?: string
  tags?: string[]
  /** HH:MM (24h), optional */
  time?: string
  /** the bill/subscription/loan schedule this payment came from */
  recurringId?: string
  /** non-LKR txns: LKR per 1 unit of `currency` on the day it was entered, so old totals don't move with today's rate */
  fxRate?: number
  updatedAt?: number
  createdAt: number
}

/** Money friends owe me for part of an expense (e.g. a gathering paid on my card). */
export interface Receivable {
  id: string
  /** the expense this came from */
  txnId: string
  /** who owes it; empty = "Friends" */
  person: string
  /** amount owed, minor units of `currency` */
  amountMinor: number
  currency: Currency
  /** amount given up on; it moves back into my own share of the expense */
  writtenOffMinor?: number
  createdAt: number
}

export interface Receipt {
  txnId: string
  blob: Blob
}

export interface Period {
  id: string
  /** ISO date YYYY-MM-DD (inclusive) */
  startDate: string
  /** ISO date YYYY-MM-DD (inclusive), null = currently active */
  endDate: string | null
  /** balance carried in from previous period, LKR minor units */
  carryInMinor: number
}

export interface Settings {
  id: 'app'
  currency: Currency
  theme: Theme
  carryOver: boolean
  /** manual LKR per 1 USD rate used to convert USD txns in totals */
  usdRate: number
  /** cloud backup: private GitHub repo "owner/name" + fine-grained PAT */
  backupRepo?: string
  backupToken?: string
  /** last day a daily cloud backup succeeded (ISO date) */
  lastBackupDay?: string
  /** startDate of the last budget cycle snapshotted to the cloud */
  lastCycleBackup?: string
  /** Face ID app lock (WebAuthn platform credential), device-specific */
  lockEnabled?: boolean
  lockCredentialId?: string
  /** Google Calendar OAuth client id (public), for the tasks calendar overlay */
  gcalClientId?: string
  /** account auto-selected when adding an expense / income */
  defaultExpenseAccountId?: string
  defaultIncomeAccountId?: string
  /** Twelve Data API key (free) for gold + stock live prices; crypto is keyless */
  marketApiKey?: string
  /** Google AI Studio (Gemini) API key for AI insights; device-only, never backed up */
  geminiApiKey?: string
  /** Gemini model id (default: gemini-flash-latest) */
  geminiModel?: string
  /** accent colour name (see lib/theme.ts) */
  accent?: string
  /** LKR per 1 unit, for currencies other than LKR/USD (USD keeps using usdRate) */
  fxRates?: Record<string, number>
  /** re-lock after the app was in the background this long (ms); default 60 000 */
  lockAfterMs?: number
  /** in-app alert switches (all on by default) */
  alerts?: { bills?: boolean; budgets?: boolean; unusual?: boolean; goals?: boolean; lowBalance?: boolean }
  /** Home widgets in display order; ids missing from the list are hidden */
  widgets?: string[]
  /** user agreed that AI features may send summarised figures to Google Gemini */
  aiConsent?: boolean
  /** onboarding finished */
  onboarded?: boolean
}

export type Priority = 'none' | 'low' | 'medium' | 'high'
export type Recurrence = 'none' | 'daily' | 'weekdays' | 'weekly' | 'monthly'

export interface Subtask {
  id: string
  title: string
  done: boolean
}

/** A to-do task in the Tasks section. */
export interface Task {
  id: string
  title: string
  notes: string
  done: boolean
  completedAt?: number
  /** ISO date YYYY-MM-DD */
  dueDate?: string
  /** HH:MM (24h) */
  dueTime?: string
  priority: Priority
  /** owning list/project, or null for the inbox */
  listId: string | null
  subtasks: Subtask[]
  recurrence: Recurrence
  /** manual sort order within a day/list */
  order: number
  createdAt: number
}

/** A task list / project. */
export interface TaskList {
  id: string
  name: string
  emoji: string
  color: string
  order: number
}

/** A repeating payment: subscription/bill, or a loan with payoff tracking. */
export type RecurringKind = 'subscription' | 'bill' | 'loan' | 'income'

export interface Recurring {
  id: string
  name: string
  /** subscription/bill: money out on a schedule; loan: installments with payoff tracking;
   *  income: expected money in (salary, rent received) */
  kind: RecurringKind
  /** installment amount in minor units of `currency` */
  amountMinor: number
  currency: Currency
  categoryId: string
  accountId: string
  /** 1-31, clamped to shorter months */
  dayOfMonth: number
  /** 1 = monthly, 3 = quarterly, 12 = yearly */
  intervalMonths: number
  /** next occurrence (ISO date) */
  nextDue: string
  note: string
  /** loans: total to repay / repaid so far, minor units of `currency` */
  principalMinor?: number
  paidMinor?: number
  /** day-based schedules (1 = daily, 7 = weekly, 14 = fortnightly); overrides the month interval */
  everyDays?: number
  /** false = cancelled (kept for history; no longer due) */
  active?: boolean
  cancelledAt?: string
  /** previous amounts, oldest first, recorded when the amount changes */
  priceHistory?: { date: string; amountMinor: number }[]
  /** loans: annual interest rate in percent, and the start date */
  interestRate?: number
  startDate?: string
  createdAt: number
}

export type InvestmentType = 'savings' | 'fd' | 'stocks' | 'crypto' | 'gold' | 'epf' | 'property' | 'vehicle' | 'other'
/** Types that carry a live-priced market quantity (symbol + units held). */
export const MARKET_TYPES: InvestmentType[] = ['stocks', 'crypto', 'gold']

export interface Investment {
  id: string
  name: string
  type: InvestmentType
  /** manual/fallback current value in minor units of `currency`
   *  (for market assets this is superseded by quantity × live price) */
  valueMinor: number
  currency: Currency
  note: string
  updatedAt: number

  // ── Fixed deposits ──
  /** FD: bank account the money was moved from (optional; drives a withdrawal) */
  sourceAccountId?: string
  /** FD: deposit/start date (ISO), defaults to creation day */
  startDate?: string
  /** FD: maturity date (ISO) */
  maturityDate?: string
  /** FD: annual interest rate, percent (e.g. 12.5) */
  interestRate?: number
  /** FD: explicit maturity value in minor units (overrides rate-based estimate) */
  maturityAmountMinor?: number
  /** linked reminder id (FD maturity) */
  reminderId?: string

  // ── Market assets (stocks / crypto / gold) ──
  /** ticker / coin id / 'XAU' — see prices.ts */
  symbol?: string
  /** units held (shares, coins, or grams/oz of gold) */
  quantity?: number
  /** display/holding unit: 'shares' | 'coins' | 'g' | 'oz' | 'sovereign' */
  unit?: string
  /** total amount paid (cost basis) in minor units of `currency`, for profit/loss */
  costBasisMinor?: number
  /** cached live price per unit, in USD minor units */
  livePriceMinor?: number
  /** epoch ms of the last successful price fetch */
  livePriceAt?: number
  /** manual valuations over time (property, vehicles, gold…), oldest first */
  valueHistory?: { date: string; valueMinor: number }[]
  /** income earned from it (dividends, interest), in `currency` minor units */
  incomeMinor?: number
}

/** A savings goal. Money is earmarked through GoalEntry rows; it does not move between accounts. */
export interface Goal {
  id: string
  name: string
  emoji: string
  color: string
  /** LKR minor units */
  targetMinor: number
  /** ISO date */
  targetDate?: string
  /** account the money sits in, for reference */
  accountId?: string
  note: string
  archived?: boolean
  createdAt: number
}

/** A contribution (+) or withdrawal (−) for a goal, LKR minor units. */
export interface GoalEntry {
  id: string
  goalId: string
  amountMinor: number
  date: string
  note: string
  createdAt: number
}

/** Month-end net worth record, LKR minor units. */
export interface NetWorthPoint {
  /** YYYY-MM */
  month: string
  assetsMinor: number
  liabilitiesMinor: number
  at: number
}

/** A saved transaction shape for one-tap entry. */
export interface Template {
  id: string
  name: string
  type: TxnType
  amountMinor?: number
  currency: Currency
  categoryId: string
  accountId: string
  toAccountId?: string
  merchant?: string
  note: string
  tags?: string[]
  uses: number
  createdAt: number
}

/** Sensitive actions, kept on this device only. Never holds amounts or notes. */
export interface AuditEntry {
  id: string
  at: number
  action: string
  detail: string
}

export type ReminderSource = 'manual' | 'fd'

/** A dated reminder shown in-app and optionally mirrored to Google Calendar. */
export interface Reminder {
  id: string
  title: string
  /** ISO date YYYY-MM-DD */
  date: string
  /** HH:MM (24h), omitted = all-day */
  time?: string
  note?: string
  done?: boolean
  source: ReminderSource
  /** linked entity id (e.g. investment for FD maturity) */
  refId?: string
  /** Google Calendar event id if mirrored there */
  gcalEventId?: string
  createdAt: number
}

/** A bank-SMS candidate awaiting user approval in the import inbox. */
export interface PendingTxn {
  id: string
  raw: string
  type: CategoryKind
  amountMinor: number
  currency: Currency
  date: string
  merchant: string
  accountHint: string | null
  /** bank-stated available balance from the SMS, for reconciliation */
  balanceMinor?: number
  balanceCurrency?: Currency
  createdAt: number
}

/** Learned bank-SMS merchant -> category, so repeat merchants are pre-categorised. */
export interface MerchantRule {
  /** normalised merchant name */
  merchant: string
  categoryId: string
}

/** Safety copy of all data taken right before a restore, so it can be undone. */
export interface Snapshot {
  id: string
  createdAt: number
  json: Blob
}

export const db = new Dexie('budget-app') as Dexie & {
  txns: EntityTable<Txn, 'id'>
  categories: EntityTable<Category, 'id'>
  accounts: EntityTable<Account, 'id'>
  receipts: EntityTable<Receipt, 'txnId'>
  periods: EntityTable<Period, 'id'>
  settings: EntityTable<Settings, 'id'>
  pending: EntityTable<PendingTxn, 'id'>
  recurring: EntityTable<Recurring, 'id'>
  investments: EntityTable<Investment, 'id'>
  tasks: EntityTable<Task, 'id'>
  taskLists: EntityTable<TaskList, 'id'>
  reminders: EntityTable<Reminder, 'id'>
  merchantRules: EntityTable<MerchantRule, 'merchant'>
  receivables: EntityTable<Receivable, 'id'>
  snapshots: EntityTable<Snapshot, 'id'>
  goals: EntityTable<Goal, 'id'>
  goalEntries: EntityTable<GoalEntry, 'id'>
  netWorth: EntityTable<NetWorthPoint, 'month'>
  templates: EntityTable<Template, 'id'>
  audit: EntityTable<AuditEntry, 'id'>
}

db.version(1).stores({
  txns: 'id, date, type, categoryId, accountId',
  categories: 'id, kind',
  accounts: 'id',
  receipts: 'txnId',
  periods: 'id, startDate',
  settings: 'id'
})

db.version(2).stores({
  pending: 'id, createdAt'
})

db.version(3).stores({
  recurring: 'id, nextDue',
  investments: 'id'
})

db.version(4).stores({
  tasks: 'id, listId, dueDate, done, order',
  taskLists: 'id, order'
})

db.version(5).stores({
  reminders: 'id, date, done'
})

db.version(6).stores({
  merchantRules: 'merchant',
  snapshots: 'id'
})

db.version(7).stores({
  txns: 'id, date, type, categoryId, accountId, receivableId',
  receivables: 'id, txnId'
})

// v8: redesign. Additive only — new tables plus new indexes; existing rows are untouched.
db.version(8).stores({
  txns: 'id, date, type, categoryId, accountId, receivableId, toAccountId, recurringId, *tags',
  goals: 'id',
  goalEntries: 'id, goalId, date',
  netWorth: 'month',
  templates: 'id',
  audit: 'id, at'
})

export const uid = () => crypto.randomUUID()

export const DEFAULT_SETTINGS: Settings = {
  id: 'app',
  currency: 'LKR',
  theme: 'dark',
  carryOver: true,
  usdRate: 300,
  // Default backup destination; the token is entered once per install in
  // Settings and lives only in IndexedDB (never in code — the repo is public).
  backupRepo: 'techhasi/hasikasi-backups'
}

export const DEFAULT_EXPENSE_CATEGORIES: Omit<Category, 'id'>[] = [
  { name: 'Food', emoji: '🍔', color: '#f97316', kind: 'expense', builtin: true },
  { name: 'Groceries', emoji: '🛒', color: '#84cc16', kind: 'expense', builtin: true },
  { name: 'Transport', emoji: '🚕', color: '#eab308', kind: 'expense', builtin: true },
  { name: 'Bills', emoji: '⚡', color: '#06b6d4', kind: 'expense', builtin: true },
  { name: 'Shopping', emoji: '🛍️', color: '#ec4899', kind: 'expense', builtin: true },
  { name: 'Health', emoji: '💊', color: '#ef4444', kind: 'expense', builtin: true },
  { name: 'Entertainment', emoji: '🎬', color: '#8b5cf6', kind: 'expense', builtin: true },
  { name: 'Education', emoji: '📚', color: '#3b82f6', kind: 'expense', builtin: true },
  { name: 'Other', emoji: '📦', color: '#64748b', kind: 'expense', builtin: true }
]

export const DEFAULT_INCOME_CATEGORIES: Omit<Category, 'id'>[] = [
  { name: 'Salary', emoji: '💼', color: '#10b981', kind: 'income', builtin: true },
  { name: 'Freelance', emoji: '💻', color: '#6366f1', kind: 'income', builtin: true },
  { name: 'Interest', emoji: '🏦', color: '#0ea5e9', kind: 'income', builtin: true },
  { name: 'Gift', emoji: '🎁', color: '#f43f5e', kind: 'income', builtin: true },
  { name: 'Other', emoji: '💰', color: '#64748b', kind: 'income', builtin: true }
]

/** Seed defaults on first run; safe to call every launch. */
export async function initDb() {
  await db.transaction('rw', [db.categories, db.accounts, db.settings, db.periods, db.taskLists], async () => {
    const existing = await db.settings.get('app')
    if (!existing) {
      await db.settings.add(DEFAULT_SETTINGS)
    } else if (!existing.backupRepo) {
      await db.settings.update('app', { backupRepo: DEFAULT_SETTINGS.backupRepo })
    }
    if ((await db.taskLists.count()) === 0) {
      await db.taskLists.bulkAdd([
        { id: uid(), name: 'Personal', emoji: '🏡', color: '#6366f1', order: 0 },
        { id: uid(), name: 'Work', emoji: '💼', color: '#0ea5e9', order: 1 },
        { id: uid(), name: 'Shopping', emoji: '🛒', color: '#f59e0b', order: 2 }
      ])
    }
    if ((await db.categories.count()) === 0) {
      await db.categories.bulkAdd(
        [DEFAULT_EXPENSE_CATEGORIES, DEFAULT_INCOME_CATEGORIES].flatMap(list => list.map((c, i) => ({ ...c, id: uid(), order: i })))
      )
    }
    if ((await db.accounts.count()) === 0) {
      await db.accounts.add({ id: uid(), name: 'Cash', type: 'cash', color: '#10b981', openingMinor: 0 })
    } else {
      // Migrate legacy generic 'card' accounts to 'credit' (statement/due features target credit cards)
      const legacy = (await db.accounts.toArray()).filter(a => (a.type as string) === 'card')
      for (const a of legacy) await db.accounts.update(a.id, { type: 'credit' })
    }
    if ((await db.periods.count()) === 0) {
      // Initial period starts on the 1st of the current month; the first
      // salary entry will close it and start the real salary-cycle.
      const now = new Date()
      const first = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`
      await db.periods.add({ id: uid(), startDate: first, endDate: null, carryInMinor: 0 })
    }
  })
}

export async function getSettings(): Promise<Settings> {
  return (await db.settings.get('app')) ?? DEFAULT_SETTINGS
}
