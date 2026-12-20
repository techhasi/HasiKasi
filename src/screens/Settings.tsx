import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, CURRENCIES, type Account, type Settings } from '../db/db'
import { useFinance } from '../lib/data'
import { exportBackup, getSnapshotInfo, readBackupFile, importBackupData, summarizeBackup, undoLastRestore } from '../lib/backup'
import { autoBackup, normalizeRepo } from '../lib/cloudBackup'
import { lockSupported, enrollLock, verifyLock } from '../lib/appLock'
import { ENV_GCAL_CLIENT_ID, ENV_MARKET_KEY } from '../lib/env'
import { DEFAULT_GEMINI_MODEL, FREE_MODELS, cleanApiKey, looksLikeApiKey, testGemini } from '../lib/ai'
import { ACCENTS } from '../lib/theme'
import { symbolOf } from '../lib/money'
import { txnsToCsv, download } from '../lib/csv'
import { audit, eraseAllData } from '../lib/audit'
import { todayISO } from '../lib/dates'
import { confirmDialog, toast } from '../ui/feedback'
import { Button, Card, PageHeader, Segmented, Toggle } from '../ui/kit'
import Icon from '../ui/Icon'
import Sheet from '../components/Sheet'
import GuideSheet from '../components/GuideSheet'
import CategoriesSheet from '../components/CategoriesSheet'
import CloudRestoreSheet from '../components/CloudRestoreSheet'
import ImportSheet from '../components/ImportSheet'

const LOCK_AFTER = [
  { ms: 0, label: 'Immediately' },
  { ms: 60_000, label: '1 minute' },
  { ms: 5 * 60_000, label: '5 minutes' },
  { ms: 15 * 60_000, label: '15 minutes' }
]

export default function SettingsScreen() {
  const { settings, accounts, txns, catById, accById } = useFinance()
  const importRef = useRef<HTMLInputElement>(null)
  const [guideOpen, setGuideOpen] = useState(false)
  const [categoriesOpen, setCategoriesOpen] = useState(false)
  const [cloudRestoreOpen, setCloudRestoreOpen] = useState(false)
  const [csvOpen, setCsvOpen] = useState(false)
  const [auditOpen, setAuditOpen] = useState(false)
  const [aiTest, setAiTest] = useState<{ busy?: boolean; ok?: boolean; text?: string }>({})
  const [notifPerm, setNotifPerm] = useState(typeof Notification === 'undefined' ? 'unsupported' : Notification.permission)
  const snapshot = useLiveQuery(() => getSnapshotInfo(), [], undefined)

  const update = (patch: Partial<Settings>) => db.settings.update('app', patch)
  const alerts = settings.alerts ?? {}
  const setAlert = (k: keyof NonNullable<Settings['alerts']>, v: boolean) => update({ alerts: { ...alerts, [k]: v } })
  const liveAccounts = accounts.filter(a => !a.archived)

  async function onUndo() {
    if (!(await confirmDialog({ title: 'Undo the last restore?', body: 'Brings back the data you had before it.', confirmLabel: 'Undo restore' }))) return
    try {
      await undoLastRestore()
      toast('Restore undone')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Undo failed', { tone: 'error' })
    }
  }

  async function onImport(file: File) {
    try {
      const backup = await readBackupFile(file)
      const sum = summarizeBackup(backup)
      const now = await db.txns.count()
      const ok = await confirmDialog({
        title: 'Restore this backup?',
        body: `Backup: ${sum.txns} transactions, ${sum.accounts} accounts${sum.exportedAt ? ` (exported ${sum.exportedAt.slice(0, 10)})` : ''}. Current: ${now} transactions. Current data will be replaced; a safety copy is kept so you can undo.`,
        confirmLabel: 'Restore',
        danger: true
      })
      if (!ok) return
      await importBackupData(backup)
      await audit('Restored backup from file')
      toast('Backup restored. You can undo it under Data.')
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Import failed', { tone: 'error' })
    }
  }

  async function toggleLock(on: boolean) {
    if (on) {
      if (!lockSupported()) return toast('Face ID / passkeys are not available on this device', { tone: 'error' })
      try {
        const id = await enrollLock()
        await update({ lockEnabled: true, lockCredentialId: id })
        await audit('App lock enabled')
        toast('App lock enabled')
      } catch (e) {
        toast(e instanceof Error ? e.message : 'Face ID setup failed', { tone: 'error' })
      }
      return
    }
    // Turning the lock off requires passing it first
    try {
      if (settings.lockCredentialId && (await verifyLock(settings.lockCredentialId))) {
        await update({ lockEnabled: false, lockCredentialId: undefined })
        await audit('App lock disabled')
        toast('App lock disabled')
      } else toast('Authentication failed', { tone: 'error' })
    } catch {
      toast('Authentication failed', { tone: 'error' })
    }
  }

  async function erase() {
    const ok = await confirmDialog({
      title: 'Erase everything on this device?',
      body: 'All transactions, accounts, budgets, goals, tasks, keys and settings are deleted from this device. Cloud backups in your GitHub repo are not touched. Export a backup first if you might want this data back.',
      confirmLabel: 'Erase all data',
      danger: true
    })
    if (!ok) return
    if (settings.lockEnabled && settings.lockCredentialId) {
      try {
        if (!(await verifyLock(settings.lockCredentialId))) return toast('Authentication failed', { tone: 'error' })
      } catch {
        return toast('Authentication failed', { tone: 'error' })
      }
    }
    await eraseAllData()
    location.reload()
  }

  return (
    <div>
      <PageHeader title="Settings" />
      <button onClick={() => setGuideOpen(true)} className="mb-5 flex w-full items-center gap-3 rounded-2xl bg-accent-600 p-4 text-left text-white hover:bg-accent-500">
        <Icon name="info" />
        <span className="flex-1 text-sm font-semibold">How HasiKasi works</span>
        <Icon name="chevronRight" />
      </button>

      <div className="grid gap-5 lg:grid-cols-2">
        <div className="space-y-5">
          <Section title="Appearance">
            <Row label="Theme">
              <Segmented size="sm" value={settings.theme} onChange={v => update({ theme: v })} options={[{ id: 'system', label: 'Auto' }, { id: 'light', label: 'Light' }, { id: 'dark', label: 'Dark' }]} />
            </Row>
            <Row label="Accent colour">
              <div className="flex flex-wrap justify-end gap-1.5">
                {ACCENTS.map(a => (
                  <button
                    key={a.id}
                    aria-label={a.label}
                    title={a.label}
                    onClick={() => update({ accent: a.id })}
                    className={`h-7 w-7 rounded-full ${(settings.accent ?? 'indigo') === a.id ? 'ring-2 ring-slate-400 ring-offset-2 dark:ring-offset-slate-900' : ''}`}
                    style={{ backgroundColor: a.swatch }}
                  />
                ))}
              </div>
            </Row>
            <Row label="Home widgets" hint="Reorder or hide them from Home → Customise">
              <span className="text-xs text-slate-500">{(settings.widgets ?? []).length || 'All'} shown</span>
            </Row>
          </Section>

          <Section title="Defaults">
            <Row label="Default currency" hint="Pre-selected when adding transactions">
              <select value={settings.currency} onChange={e => update({ currency: e.target.value })} className="field w-28 py-2">
                {CURRENCIES.map(c => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </Row>
            <Row label="Spending account" hint="Auto-selected for expenses">
              <AccountSelect value={settings.defaultExpenseAccountId} accounts={liveAccounts} onChange={id => update({ defaultExpenseAccountId: id })} />
            </Row>
            <Row label="Income account" hint="Auto-selected for income">
              <AccountSelect value={settings.defaultIncomeAccountId} accounts={liveAccounts} onChange={id => update({ defaultIncomeAccountId: id })} />
            </Row>
            <Row label="Carry over balance" hint="Roll leftover money into the next cycle">
              <Toggle label="Carry over balance" checked={settings.carryOver} onChange={v => update({ carryOver: v })} />
            </Row>
            <Row label="Categories" hint="Add, rename, recolour, merge or archive">
              <Button size="sm" variant="secondary" onClick={() => setCategoriesOpen(true)}>
                Manage
              </Button>
            </Row>
          </Section>

          <Section title="Currencies">
            <div className="px-4 py-3.5">
              <p className="mb-3 text-xs leading-relaxed text-slate-500">
                Totals are reported in LKR. Each transaction keeps its original currency and amount, and stores the rate in force when you saved it, so changing a rate here never rewrites past totals. Rates are entered by you; there's no live FX feed.
              </p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {CURRENCIES.filter(c => c !== 'LKR').map(c => (
                  <RateInput
                    key={c}
                    code={c}
                    value={c === 'USD' ? settings.usdRate : settings.fxRates?.[c]}
                    onSave={n => {
                      if (c === 'USD') return update({ usdRate: n! })
                      const rates = { ...(settings.fxRates ?? {}) }
                      if (n === undefined) delete rates[c]
                      else rates[c] = n
                      return update({ fxRates: rates })
                    }}
                    required={c === 'USD'}
                  />
                ))}
              </div>
            </div>
          </Section>

          <Section title="Alerts">
            {(
              [
                ['bills', 'Bills due soon', 'Within 3 days, or overdue'],
                ['budgets', 'Budgets', 'At 85% and when exceeded'],
                ['unusual', 'Unusual spending', 'Much larger than your usual for that category'],
                ['lowBalance', 'Low balance', 'An account drops below zero'],
                ['goals', 'Savings goals', 'Behind pace or past the date']
              ] as const
            ).map(([k, label, hint]) => (
              <Row key={k} label={label} hint={hint}>
                <Toggle label={label} checked={alerts[k] !== false} onChange={v => setAlert(k, v)} />
              </Row>
            ))}
            <Row label="Device notifications" hint="Shown when you open the app; web apps can't wake themselves without a push server">
              {notifPerm === 'granted' ? (
                <span className="text-xs font-semibold text-emerald-600">On</span>
              ) : notifPerm === 'unsupported' ? (
                <span className="text-xs text-slate-500">Not supported here</span>
              ) : notifPerm === 'denied' ? (
                <span className="text-xs text-slate-500">Blocked in browser settings</span>
              ) : (
                <Button size="sm" variant="secondary" onClick={async () => setNotifPerm(await Notification.requestPermission())}>
                  Allow
                </Button>
              )}
            </Row>
          </Section>

          <Section title="Security & privacy">
            <Row label="App lock" hint="Face ID / passkey when opening">
              <Toggle label="App lock" checked={!!settings.lockEnabled} onChange={toggleLock} />
            </Row>
            {settings.lockEnabled && (
              <Row label="Lock after" hint="Time in the background before locking">
                <select value={settings.lockAfterMs ?? 60_000} onChange={e => update({ lockAfterMs: Number(e.target.value) })} className="field w-36 py-2">
                  {LOCK_AFTER.map(o => (
                    <option key={o.ms} value={o.ms}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </Row>
            )}
            <Row label="AI data sharing" hint={settings.aiConsent ? 'Allowed: summaries go to Gemini when you ask' : 'Not allowed: nothing is sent'}>
              {settings.aiConsent ? (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={async () => {
                    await update({ aiConsent: undefined })
                    await audit('AI consent withdrawn')
                    toast('AI sharing turned off')
                  }}
                >
                  Withdraw
                </Button>
              ) : (
                <span className="text-xs text-slate-500">Off</span>
              )}
            </Row>
            <Row label="Activity log" hint="Deletes, restores and security changes on this device">
              <Button size="sm" variant="secondary" onClick={() => setAuditOpen(true)}>
                View
              </Button>
            </Row>
            <Row label="Erase all data" hint="Wipes this device">
              <Button size="sm" variant="danger" onClick={erase}>
                Erase
              </Button>
            </Row>
          </Section>
        </div>

        <div className="space-y-5">
          <Section title="Data">
            <Row label="Export CSV" hint="All transactions, opens in Excel/Sheets">
              <Button
                size="sm"
                variant="secondary"
                icon="download"
                onClick={() => {
                  download(`hasikasi-all-${todayISO()}.csv`, txnsToCsv(txns, catById, accById))
                  toast(`Exported ${txns.length} transactions`)
                }}
              >
                CSV
              </Button>
            </Row>
            <Row label="Import CSV" hint="Bank statements or other apps, with preview">
              <Button size="sm" variant="secondary" icon="upload" onClick={() => setCsvOpen(true)}>
                Import
              </Button>
            </Row>
            <Row label="Full backup" hint="Everything as a JSON file">
              <Button size="sm" variant="secondary" icon="download" onClick={() => exportBackup()}>
                Export
              </Button>
            </Row>
            <Row label="Restore backup" hint="Replaces all current data">
              <input ref={importRef} type="file" accept="application/json" hidden onChange={e => e.target.files?.[0] && onImport(e.target.files[0])} />
              <Button size="sm" variant="secondary" onClick={() => importRef.current?.click()}>
                Restore
              </Button>
            </Row>
            {snapshot && (
              <Row label="Undo last restore" hint={`Safety copy from ${new Date(snapshot.createdAt).toLocaleString()}`}>
                <Button size="sm" onClick={onUndo}>
                  Undo
                </Button>
              </Row>
            )}
          </Section>

          <Section title="Cloud backup">
            <div className="px-4 py-3.5">
              <p className="mb-3 text-xs leading-relaxed text-slate-500">
                Backs up to a <b>private</b> GitHub repo you own: one daily backup kept up to date, plus a snapshot each budget cycle. Runs automatically when you open the app.
              </p>
              <SyncedInput placeholder="Repo (e.g. you/hasikasi-backups)" value={settings.backupRepo ?? ''} onCommit={v => update({ backupRepo: normalizeRepo(v) || undefined })} className="field mb-2" />
              <SyncedInput type="password" placeholder="Fine-grained token (Contents: read/write)" value={settings.backupToken ?? ''} onCommit={v => update({ backupToken: v.trim() || undefined })} className="field mb-2" />
              <div className="flex items-center justify-between gap-3">
                <p className="text-xs text-slate-500">{settings.lastBackupDay ? `Last backup: ${settings.lastBackupDay}` : 'Not backed up yet'}</p>
                <div className="flex shrink-0 gap-2">
                  <Button size="sm" variant="secondary" onClick={() => setCloudRestoreOpen(true)}>
                    Restore
                  </Button>
                  <Button
                    size="sm"
                    icon="cloud"
                    onClick={async () => {
                      toast('Backing up…', { tone: 'info' })
                      try {
                        toast((await autoBackup(true)) ?? 'Nothing to back up')
                      } catch (e) {
                        toast(e instanceof Error ? e.message : 'Backup failed', { tone: 'error' })
                      }
                    }}
                  >
                    Back up now
                  </Button>
                </div>
              </div>
              <Guide title="One-time setup guide">
                <li>On GitHub create a <b>private</b> repo, e.g. <b>hasikasi-backups</b> (initialise with a README)</li>
                <li>
                  GitHub → Settings → Developer settings → <b>Fine-grained tokens</b> → Generate: repository access = <b>only that repo</b>, permission <b>Contents: Read and write</b>
                </li>
                <li>
                  Paste repo and token above, then tap <b>Back up now</b> to test
                </li>
                <p className="mt-1.5 text-xs text-slate-400">The token is stored only on this device and is never included in backup files.</p>
              </Guide>
            </div>
          </Section>

          <Section title="AI insights (Gemini)">
            <div className="px-4 py-3.5">
              <p className="mb-3 text-xs leading-relaxed text-slate-500">
                Create a free key at <b>aistudio.google.com/apikey</b> (no billing needed). A Gemini/AI Plus subscription doesn't include API access; the free API tier is enough. The key stays on this device and is never included in backups. Nothing is sent until you
                allow it the first time you run an analysis.
              </p>
              <SyncedInput type="password" placeholder="Gemini API key" value={settings.geminiApiKey ?? ''} onCommit={v => update({ geminiApiKey: cleanApiKey(v) || undefined })} className="field mb-2" />
              {settings.geminiApiKey && (
                <p className={`-mt-1 mb-2 text-xs ${looksLikeApiKey(cleanApiKey(settings.geminiApiKey)) ? 'text-emerald-600' : 'text-amber-600'}`}>
                  {looksLikeApiKey(cleanApiKey(settings.geminiApiKey)) ? `Key looks right (AIza…${cleanApiKey(settings.geminiApiKey).slice(-4)})` : "This doesn't look like an AI Studio key: it should start with AIza and be about 39 characters."}
                </p>
              )}
              <SyncedInput placeholder={`Model (empty = auto, ${DEFAULT_GEMINI_MODEL}…)`} value={settings.geminiModel ?? ''} onCommit={v => update({ geminiModel: v.trim() || undefined })} className="field" />
              <p className="mt-1.5 text-xs text-slate-400">Auto tries {FREE_MODELS.slice(0, 3).join(', ')}… until one works on your free quota.</p>
              <div className="mt-3 flex items-center gap-3">
                <Button
                  size="sm"
                  disabled={!settings.geminiApiKey || aiTest.busy}
                  onClick={async () => {
                    setAiTest({ busy: true })
                    try {
                      setAiTest({ ok: true, text: `Working: answered by ${await testGemini(settings.geminiApiKey!, settings.geminiModel)}` })
                    } catch (e) {
                      setAiTest({ ok: false, text: e instanceof Error ? e.message : 'Failed' })
                    }
                  }}
                >
                  {aiTest.busy ? 'Testing…' : 'Test connection'}
                </Button>
                {aiTest.text && <p className={`min-w-0 text-xs ${aiTest.ok ? 'text-emerald-600' : 'text-rose-500'}`}>{aiTest.text}</p>}
              </div>
            </div>
          </Section>

          <Section title="Market data">
            <div className="px-4 py-3.5">
              <p className="mb-3 text-xs leading-relaxed text-slate-500">
                Live prices for <b>gold</b> and <b>stocks</b> come from Twelve Data (free tier). Crypto prices (CoinGecko) work without a key. Without a key, investments show the value you entered.
              </p>
              <SyncedInput type="password" placeholder={ENV_MARKET_KEY ? 'Using deploy-time key (override here)' : 'Twelve Data API key'} value={settings.marketApiKey ?? ''} onCommit={v => update({ marketApiKey: v.trim() || undefined })} className="field mb-2" />
              {ENV_MARKET_KEY && !settings.marketApiKey && <p className="mb-2 text-xs text-emerald-600">A key is set from the deploy; leave blank to use it.</p>}
              <Guide title="Where to get a free key">
                <li>
                  Go to <b>twelvedata.com</b> → sign up (free)
                </li>
                <li>
                  Copy the <b>API key</b> from your dashboard and paste it above (~800 lookups/day free)
                </li>
                <p className="mt-1.5 text-xs text-slate-400">Gold is priced as XAU/USD per troy ounce; grams and sovereigns are converted. The key stays on this device.</p>
              </Guide>
            </div>
          </Section>

          <Section title="Google Calendar">
            <div className="px-4 py-3.5">
              <p className="mb-3 text-xs leading-relaxed text-slate-500">Overlay your Google Calendar events on Tasks → Calendar. Sign-in lasts about an hour, so you tap Connect once per session.</p>
              <SyncedInput placeholder={ENV_GCAL_CLIENT_ID ? 'Using deploy-time client id (override here)' : 'Google OAuth client id'} value={settings.gcalClientId ?? ''} onCommit={v => update({ gcalClientId: v.trim() || undefined })} className="field mb-2" />
              {ENV_GCAL_CLIENT_ID && !settings.gcalClientId && <p className="mb-2 text-xs text-emerald-600">A client id is set from the deploy; leave blank to use it.</p>}
              <Guide title="One-time setup guide">
                <li>
                  Go to <b>console.cloud.google.com</b> → create a project
                </li>
                <li>
                  <b>APIs &amp; Services → Library</b> → enable <b>Google Calendar API</b>
                </li>
                <li>
                  <b>OAuth consent screen</b> → External → add yourself as a <b>Test user</b>, add the scopes <b>calendar.readonly</b> and <b>calendar.events</b>
                </li>
                <li>
                  <b>Credentials → OAuth client ID → Web application</b>; under <b>Authorised JavaScript origins</b> add this site's origin (<b>{location.origin}</b>)
                </li>
                <li>Copy the Client ID above, then open Tasks → Calendar → Connect</li>
              </Guide>
            </div>
          </Section>

          <Section title="Reminders">
            <div className="px-4 py-3.5">
              <Guide title="Daily notification on iPhone (Shortcuts)">
                <li>
                  Open <b>Shortcuts</b> → <b>Automation</b> → <b>+</b> → <b>Time of Day</b>, e.g. 9:00 PM daily
                </li>
                <li>
                  <b>New Blank Automation</b> → <b>Show Notification</b> “Time to log today's spending”
                </li>
                <li>
                  Choose <b>Run Immediately</b>
                </li>
              </Guide>
              <Guide title="Email reminders (salary week + card due)">
                <p className="text-xs text-slate-500">A GitHub Action emails a salary-week heads-up on the 25th and a card reminder on the 28th.</p>
                <li>
                  Google account → <b>Security → 2-Step Verification → App passwords</b> → create one for “HasiKasi”
                </li>
                <li>
                  GitHub repo → <b>Settings → Secrets and variables → Actions</b> → add <b>MAIL_USERNAME</b>, <b>MAIL_PASSWORD</b>, <b>MAIL_TO</b>
                </li>
                <li>
                  Test: <b>Actions → Email reminders → Run workflow</b>
                </li>
              </Guide>
              <p className="mt-3 text-xs text-amber-600 dark:text-amber-400">Always open the app from your home-screen icon. Safari keeps separate storage, so entries made in a Safari tab won't appear here.</p>
            </div>
          </Section>
        </div>
      </div>

      <p className="py-6 text-center text-xs text-slate-400">HasiKasi · local-first · your data stays on this device unless you back it up or share it</p>

      {categoriesOpen && <CategoriesSheet onClose={() => setCategoriesOpen(false)} />}
      {guideOpen && <GuideSheet onClose={() => setGuideOpen(false)} />}
      {cloudRestoreOpen && <CloudRestoreSheet onClose={() => setCloudRestoreOpen(false)} />}
      {csvOpen && <ImportSheet onClose={() => setCsvOpen(false)} />}
      {auditOpen && <AuditSheet onClose={() => setAuditOpen(false)} />}
    </div>
  )
}

function AuditSheet({ onClose }: { onClose: () => void }) {
  const rows = useLiveQuery(() => db.audit.orderBy('at').reverse().limit(200).toArray(), [], [])
  return (
    <Sheet title="Activity log" onClose={onClose}>
      <p className="mb-3 text-xs text-slate-500">Kept only on this device, never includes amounts or notes. Last 500 entries.</p>
      {rows.length === 0 ? (
        <p className="text-sm text-slate-500">Nothing logged yet.</p>
      ) : (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {rows.map(r => (
            <li key={r.id} className="py-2 text-sm">
              <p className="font-medium">{r.action}</p>
              <p className="text-xs text-slate-500">
                {new Date(r.at).toLocaleString()}
                {r.detail && ` · ${r.detail}`}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="eyebrow mb-2 px-1">{title}</h2>
      <Card className="divide-y divide-slate-100 overflow-hidden dark:divide-slate-800">{children}</Card>
    </section>
  )
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3">
      <div className="min-w-0">
        <p className="text-sm font-medium">{label}</p>
        {hint && <p className="text-xs text-slate-500">{hint}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  )
}

function Guide({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="mt-3">
      <summary className="cursor-pointer text-xs font-semibold text-slate-500">{title}</summary>
      <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-xs leading-relaxed text-slate-500">{children}</ol>
    </details>
  )
}

/** Controlled text input that stays in sync with async-loaded settings and saves live. */
function SyncedInput({ value, onCommit, ...rest }: { value: string; onCommit: (v: string) => void } & React.InputHTMLAttributes<HTMLInputElement>) {
  const [text, setText] = useState(value)
  const focused = useRef(false)
  useEffect(() => {
    if (!focused.current) setText(value)
  }, [value])
  return (
    <input
      {...rest}
      value={text}
      onFocus={() => (focused.current = true)}
      onChange={e => {
        setText(e.target.value)
        onCommit(e.target.value)
      }}
      onBlur={() => (focused.current = false)}
    />
  )
}

function AccountSelect({ value, accounts, onChange }: { value?: string; accounts: Account[]; onChange: (id: string | undefined) => void }) {
  return (
    <select value={value && accounts.some(a => a.id === value) ? value : ''} onChange={e => onChange(e.target.value || undefined)} className="field w-40 truncate py-2">
      <option value="">First account</option>
      {accounts.map(a => (
        <option key={a.id} value={a.id}>
          {a.name}
        </option>
      ))}
    </select>
  )
}

/** LKR per 1 unit of a currency. Empty clears it (except USD, which is required). */
function RateInput({ code, value, onSave, required }: { code: string; value?: number; onSave: (n: number | undefined) => void; required?: boolean }) {
  const [text, setText] = useState(value != null ? String(value) : '')
  const focused = useRef(false)
  useEffect(() => {
    if (!focused.current) setText(value != null ? String(value) : '')
  }, [value])
  const valid = (s: string) => /^\d+(\.\d{1,6})?$/.test(s.trim()) && Number(s) > 0
  return (
    <label className="block rounded-xl border border-slate-200 p-2 dark:border-slate-700">
      <span className="block text-[11px] font-semibold text-slate-500">
        1 {code} ({symbolOf(code)}) =
      </span>
      <span className="flex items-center gap-1">
        <span className="text-xs text-slate-400">Rs</span>
        <input
          inputMode="decimal"
          placeholder={required ? '' : 'not set'}
          value={text}
          onFocus={() => (focused.current = true)}
          onChange={e => {
            setText(e.target.value)
            if (valid(e.target.value)) onSave(Number(e.target.value))
            else if (!e.target.value.trim() && !required) onSave(undefined)
          }}
          onBlur={() => {
            focused.current = false
            if (text.trim() && !valid(text)) setText(value != null ? String(value) : '')
          }}
          className="num w-full bg-transparent text-sm font-semibold outline-none"
        />
      </span>
    </label>
  )
}
