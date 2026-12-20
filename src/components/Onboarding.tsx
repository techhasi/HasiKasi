import { useEffect, useState } from 'react'
import { db } from '../db/db'
import { useFinance } from '../lib/data'
import { ACCENTS } from '../lib/theme'
import { fmt } from '../lib/money'
import { computeBalances } from '../lib/balances'
import { Button, Glyph } from '../ui/kit'
import { AccountSheet, accountEmoji, accountTypeLabel } from './AccountSheets'

/**
 * First-run setup. People who already have data (from before this version, or a restore)
 * skip it silently; nothing about their records changes.
 */
export default function Onboarding() {
  const { loaded, txns, accounts, recurring, settings, fx } = useFinance()
  const [step, setStep] = useState(0)
  const [adding, setAdding] = useState(false)

  const existingUser = txns.length > 0 || accounts.length > 1 || recurring.length > 0
  useEffect(() => {
    if (loaded && existingUser) db.settings.update('app', { onboarded: true })
  }, [loaded, existingUser])

  if (!loaded || existingUser) return null
  const finish = () => db.settings.update('app', { onboarded: true })
  const balances = computeBalances(accounts, txns, fx)

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/50 backdrop-blur-sm md:items-center" role="dialog" aria-modal="true" aria-label="Welcome to HasiKasi">
      <div className="animate-slide-up w-full max-w-md rounded-t-3xl bg-white p-6 pb-safe shadow-2xl dark:bg-slate-900 md:rounded-3xl md:pb-6">
        <div className="mb-5 flex gap-1.5">
          {[0, 1, 2].map(i => (
            <span key={i} className={`h-1 flex-1 rounded-full ${i <= step ? 'bg-accent-500' : 'bg-slate-200 dark:bg-slate-700'}`} />
          ))}
        </div>

        {step === 0 && (
          <>
            <img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" className="mb-4 h-14 w-14 rounded-2xl" />
            <h2 className="mb-2 text-2xl font-bold tracking-tight">Welcome to HasiKasi</h2>
            <p className="mb-4 text-sm text-slate-600 dark:text-slate-300">Track spending by salary cycle, plan bills and budgets, and watch your net worth grow.</p>
            <ul className="mb-6 space-y-2 text-sm text-slate-600 dark:text-slate-300">
              <li>🔒 Your data stays on this device. No account, no server.</li>
              <li>☁️ Optional backup to your own private GitHub repo.</li>
              <li>✨ AI insights only if you add your own key and agree.</li>
            </ul>
            <Button size="lg" className="w-full" onClick={() => setStep(1)}>
              Get started
            </Button>
          </>
        )}

        {step === 1 && (
          <>
            <h2 className="mb-1 text-xl font-bold">Make it yours</h2>
            <p className="mb-4 text-sm text-slate-500">Change these any time in Settings.</p>
            <p className="eyebrow mb-2">Theme</p>
            <div className="mb-4 grid grid-cols-3 gap-2">
              {(['system', 'light', 'dark'] as const).map(t => (
                <button
                  key={t}
                  onClick={() => db.settings.update('app', { theme: t })}
                  className={`rounded-xl border p-2.5 text-sm font-medium capitalize ${settings.theme === t ? 'border-accent-500 bg-accent-500/10' : 'border-slate-200 dark:border-slate-700'}`}
                >
                  {t}
                </button>
              ))}
            </div>
            <p className="eyebrow mb-2">Accent</p>
            <div className="mb-6 flex flex-wrap gap-2">
              {ACCENTS.map(a => (
                <button
                  key={a.id}
                  aria-label={a.label}
                  onClick={() => db.settings.update('app', { accent: a.id })}
                  className={`h-9 w-9 rounded-full ${(settings.accent ?? 'indigo') === a.id ? 'ring-2 ring-slate-400 ring-offset-2 dark:ring-offset-slate-900' : ''}`}
                  style={{ backgroundColor: a.swatch }}
                />
              ))}
            </div>
            <Button size="lg" className="w-full" onClick={() => setStep(2)}>
              Next
            </Button>
          </>
        )}

        {step === 2 && (
          <>
            <h2 className="mb-1 text-xl font-bold">Your accounts</h2>
            <p className="mb-4 text-sm text-slate-500">Add the bank accounts and cards you use. Opening balances make the totals right from day one.</p>
            <ul className="mb-3 space-y-2">
              {accounts.map(a => (
                <li key={a.id} className="flex items-center gap-3 rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
                  <Glyph emoji={accountEmoji(a)} color={a.color} size={34} />
                  <span className="flex-1 text-sm font-medium">
                    {a.name}
                    <span className="block text-xs text-slate-500">{accountTypeLabel(a)}</span>
                  </span>
                  <span className="num text-sm">{fmt(balances.get(a.id) ?? 0, a.currency ?? 'LKR', { compactCents: true })}</span>
                </li>
              ))}
            </ul>
            <Button variant="secondary" icon="plus" className="mb-4 w-full" onClick={() => setAdding(true)}>
              Add account
            </Button>
            <Button size="lg" className="w-full" onClick={finish}>
              Start using HasiKasi
            </Button>
          </>
        )}
        {step > 0 && (
          <button onClick={finish} className="mt-3 w-full text-center text-xs font-medium text-slate-500">
            Skip setup
          </button>
        )}
      </div>
      {adding && <AccountSheet onClose={() => setAdding(false)} />}
    </div>
  )
}
