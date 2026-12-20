import { db } from '../db/db'
import { audit } from '../lib/audit'
import { Button } from '../ui/kit'

/** Shown before anything is sent to Gemini. Nothing leaves the device until the user allows it. */
export default function AiConsent({ sends }: { sends: string }) {
  return (
    <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm dark:border-amber-500/30 dark:bg-amber-500/10">
      <p className="mb-1 font-semibold">Send a summary to Google Gemini?</p>
      <p className="mb-2 text-slate-600 dark:text-slate-300">
        To write this analysis, HasiKasi sends {sends} to Google using your own API key. Account numbers, notes and receipts are never sent.
        Google's API terms apply to that data.
      </p>
      <p className="mb-3 text-xs text-slate-500">You can withdraw this any time in Settings → AI insights.</p>
      <Button
        size="sm"
        onClick={async () => {
          await db.settings.update('app', { aiConsent: true })
          await audit('AI consent given')
        }}
      >
        Allow and continue
      </Button>
    </div>
  )
}
