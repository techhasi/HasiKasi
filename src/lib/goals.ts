import type { Goal, GoalEntry } from '../db/db'
import { dayNum } from './ledger'

export interface GoalView {
  goal: Goal
  savedMinor: number
  remainingMinor: number
  /** 0..1 */
  progress: number
  /** needed per month to hit the target date, null without a date */
  monthlyNeededMinor: number | null
  /** average saved per month over the last 3 months of entries */
  pace: number
  /** projected completion (ISO) at the current pace, null if no pace */
  eta: string | null
  done: boolean
}

export function goalView(goal: Goal, entries: GoalEntry[], today: string): GoalView {
  const mine = entries.filter(e => e.goalId === goal.id)
  const saved = mine.reduce((s, e) => s + e.amountMinor, 0)
  const remaining = Math.max(0, goal.targetMinor - saved)
  let monthlyNeeded: number | null = null
  if (goal.targetDate && remaining > 0) {
    // whole calendar months left (contributions are usually monthly)
    const [ty, tm] = goal.targetDate.split('-').map(Number)
    const [y, m] = today.split('-').map(Number)
    const months = Math.max(1, ty * 12 + tm - (y * 12 + m))
    monthlyNeeded = Math.ceil(remaining / months)
  }
  // pace: net contributions in the last 90 days, per month
  const since = dayNum(today) - 90
  const recent = mine.filter(e => dayNum(e.date) >= since).reduce((s, e) => s + e.amountMinor, 0)
  const pace = Math.max(0, Math.round(recent / 3))
  let eta: string | null = null
  if (remaining === 0) eta = today
  else if (pace > 0) {
    const days = Math.ceil((remaining / pace) * 30.44)
    eta = new Date((dayNum(today) + days) * 86_400_000).toISOString().slice(0, 10)
  }
  return {
    goal,
    savedMinor: saved,
    remainingMinor: remaining,
    progress: goal.targetMinor > 0 ? Math.min(1, Math.max(0, saved / goal.targetMinor)) : 0,
    monthlyNeededMinor: monthlyNeeded,
    pace,
    eta,
    done: saved >= goal.targetMinor
  }
}
