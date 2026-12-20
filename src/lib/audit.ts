import { db, uid } from '../db/db'

/** Record a sensitive action on this device. Never pass amounts, notes or other financial details. */
export async function audit(action: string, detail = ''): Promise<void> {
  try {
    await db.audit.add({ id: uid(), at: Date.now(), action, detail: detail.slice(0, 120) })
    // keep the log bounded
    const n = await db.audit.count()
    if (n > 500) {
      const old = await db.audit.orderBy('at').limit(n - 500).primaryKeys()
      await db.audit.bulkDelete(old)
    }
  } catch {
    /* logging must never break the action itself */
  }
}

/** Delete every record on this device (the cloud backup repo is not touched). */
export async function eraseAllData(): Promise<void> {
  await db.delete()
  try {
    localStorage.clear()
  } catch {
    /* ignore */
  }
}
