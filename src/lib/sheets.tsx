import { useEffect, useState } from 'react'
import type { Txn } from '../db/db'
import AddSheet, { type AddInitial } from '../components/AddSheet'
import TxnDetail from '../components/TxnDetail'
import SmsImport from '../components/SmsImport'
import RemindersSheet from '../components/RemindersSheet'

/**
 * App-wide sheets that any screen can open (quick add, transaction detail, SMS inbox,
 * reminders) without threading state through props.
 */
type Req =
  | { kind: 'add'; initial?: AddInitial; edit?: Txn; duplicateOf?: Txn }
  | { kind: 'txn'; txn: Txn }
  | { kind: 'sms' }
  | { kind: 'reminders' }

let push: ((r: Req) => void) | null = null

export const openAdd = (initial?: AddInitial) => push?.({ kind: 'add', initial })
export const openEdit = (edit: Txn) => push?.({ kind: 'add', edit })
export const openTxn = (txn: Txn) => push?.({ kind: 'txn', txn })
export const openSms = () => push?.({ kind: 'sms' })
export const openReminders = () => push?.({ kind: 'reminders' })

export function SheetHost() {
  const [stack, setStack] = useState<Req[]>([])
  useEffect(() => {
    push = r => setStack(s => [...s, r])
    return () => {
      push = null
    }
  }, [])
  const close = (i: number) => setStack(s => s.filter((_, j) => j !== i))
  return (
    <>
      {stack.map((r, i) => {
        const onClose = () => close(i)
        switch (r.kind) {
          case 'add':
            return <AddSheet key={i} initial={r.initial} edit={r.edit} onClose={onClose} />
          case 'txn':
            return <TxnDetail key={i} txn={r.txn} onClose={onClose} />
          case 'sms':
            return <SmsImport key={i} onClose={onClose} />
          case 'reminders':
            return <RemindersSheet key={i} onClose={onClose} />
        }
      })}
    </>
  )
}
