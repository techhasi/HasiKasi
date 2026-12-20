import { db, uid, getSettings, type Period, type Txn } from '../db/db'
import { addDaysISO } from './dates'
import { fxOf, type Fx } from './money'
import { totalsOf, inPeriod } from './ledger'

export async function getActivePeriod(): Promise<Period | undefined> {
  const all = await db.periods.orderBy('startDate').toArray()
  return all.find(p => p.endDate === null) ?? all[all.length - 1]
}

/** Txns belonging to a period (inclusive date range). */
export function txnsInPeriod(txns: Txn[], period: Period): Txn[] {
  return inPeriod(txns, period)
}

export interface PeriodTotals {
  spendingMinor: number
  earningMinor: number
  carryInMinor: number
  /** carryIn + earning - spending */
  balanceMinor: number
}

export function computeTotals(txns: Txn[], period: Period, fx: Fx): PeriodTotals {
  const t = totalsOf(inPeriod(txns, period), fx)
  return {
    spendingMinor: t.spendingMinor,
    earningMinor: t.earningMinor,
    carryInMinor: period.carryInMinor,
    balanceMinor: period.carryInMinor + t.netMinor
  }
}

/**
 * Close the active period the day before `salaryDate` and open a new one.
 * Called when an income txn is saved with "starts new period" on.
 * If carry-over is enabled in settings, the closing balance rolls in.
 */
export async function startNewPeriod(salaryDate: string): Promise<void> {
  await db.transaction('rw', [db.periods, db.txns, db.settings], async () => {
    const active = await getActivePeriod()
    const settings = await getSettings()

    if (active && active.endDate === null) {
      // Guard: salary dated on/before the period start can't close it sensibly.
      if (salaryDate <= active.startDate) return

      const txns = await db.txns.toArray()
      const totals = computeTotals(txns, active, fxOf(settings))
      await db.periods.update(active.id, { endDate: addDaysISO(salaryDate, -1) })
      await db.periods.add({
        id: uid(),
        startDate: salaryDate,
        endDate: null,
        carryInMinor: settings.carryOver ? totals.balanceMinor : 0
      })
    } else {
      await db.periods.add({ id: uid(), startDate: salaryDate, endDate: null, carryInMinor: 0 })
    }
  })
}
