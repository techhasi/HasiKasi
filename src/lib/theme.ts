export const ACCENTS = [
  { id: 'indigo', label: 'Indigo', swatch: '#6366f1' },
  { id: 'violet', label: 'Violet', swatch: '#8b5cf6' },
  { id: 'blue', label: 'Blue', swatch: '#3b82f6' },
  { id: 'teal', label: 'Teal', swatch: '#14b8a6' },
  { id: 'emerald', label: 'Emerald', swatch: '#10b981' },
  { id: 'rose', label: 'Rose', swatch: '#f43f5e' },
  { id: 'amber', label: 'Amber', swatch: '#f59e0b' },
  { id: 'graphite', label: 'Graphite', swatch: '#475569' }
] as const

/** Home widgets, in their default order. */
export const WIDGETS = [
  { id: 'summary', label: 'Cycle summary' },
  { id: 'alerts', label: 'Alerts' },
  { id: 'upcoming', label: 'Upcoming bills' },
  { id: 'cashflow', label: 'Income vs spending' },
  { id: 'spending', label: 'Spending by category' },
  { id: 'budgets', label: 'Budgets' },
  { id: 'goals', label: 'Savings goals' },
  { id: 'networth', label: 'Net worth' },
  { id: 'cards', label: 'Card spending' },
  { id: 'recent', label: 'Recent transactions' }
] as const

export type WidgetId = (typeof WIDGETS)[number]['id']
export const DEFAULT_WIDGETS: WidgetId[] = WIDGETS.map(w => w.id)
