import type { ButtonHTMLAttributes, ReactNode } from 'react'
import Icon, { type IconName } from './Icon'
import { fmt } from '../lib/money'

/* Shared building blocks. Screens compose these instead of repeating class strings. */

export function Card({ children, className = '', as: As = 'section', ...rest }: { children: ReactNode; className?: string; as?: 'section' | 'div' } & React.HTMLAttributes<HTMLElement>) {
  return (
    <As className={`surface ${className}`} {...rest}>
      {children}
    </As>
  )
}

export function CardHeader({ title, action, sub }: { title: ReactNode; action?: ReactNode; sub?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 px-4 pb-2 pt-4">
      <div className="min-w-0">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h2>
        {sub && <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{sub}</p>}
      </div>
      {action}
    </div>
  )
}

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'
const VARIANT: Record<Variant, string> = {
  primary: 'bg-accent-600 text-white hover:bg-accent-500 active:bg-accent-700 disabled:opacity-50',
  secondary: 'bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 disabled:opacity-50',
  ghost: 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800 disabled:opacity-40',
  danger: 'bg-rose-600 text-white hover:bg-rose-500 disabled:opacity-50'
}

export function Button({
  variant = 'primary',
  size = 'md',
  icon,
  children,
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg'; icon?: IconName }) {
  const sz = size === 'sm' ? 'h-8 px-3 text-xs gap-1.5 rounded-lg' : size === 'lg' ? 'h-12 px-5 text-base gap-2 rounded-2xl' : 'h-10 px-4 text-sm gap-2 rounded-xl'
  return (
    <button className={`inline-flex items-center justify-center font-semibold active:scale-[0.98] ${sz} ${VARIANT[variant]} ${className}`} {...rest}>
      {icon && <Icon name={icon} size={size === 'sm' ? 15 : 18} />}
      {children}
    </button>
  )
}

export function IconButton({ icon, label, badge, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; label: string; badge?: number }) {
  return (
    <button
      aria-label={label}
      title={label}
      className={`relative inline-flex h-10 w-10 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 active:scale-95 dark:text-slate-300 dark:hover:bg-slate-800 ${className}`}
      {...rest}
    >
      <Icon name={icon} />
      {badge != null && badge > 0 && (
        <span className="absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] font-bold text-white">
          {badge > 99 ? '99+' : badge}
        </span>
      )}
    </button>
  )
}

export function Segmented<T extends string>({ value, options, onChange, size = 'md', className = '' }: { value: T; options: { id: T; label: ReactNode }[]; onChange: (v: T) => void; size?: 'sm' | 'md'; className?: string }) {
  return (
    <div role="tablist" className={`flex rounded-xl bg-slate-100 p-1 dark:bg-slate-800/80 ${className}`}>
      {options.map(o => (
        <button
          key={o.id}
          role="tab"
          aria-selected={value === o.id}
          onClick={() => onChange(o.id)}
          className={`flex-1 whitespace-nowrap rounded-lg font-semibold ${size === 'sm' ? 'px-2 py-1 text-xs' : 'px-3 py-1.5 text-sm'} ${
            value === o.id ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-white' : 'text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function Progress({ value, color, className = '', height = 6 }: { value: number; color?: string; className?: string; height?: number }) {
  const pct = Math.max(0, Math.min(100, value * 100))
  const auto = value > 1 ? '#e11d48' : value > 0.85 ? '#d97706' : undefined
  return (
    <div className={`overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800 ${className}`} style={{ height }} role="progressbar" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
      <div className={`h-full rounded-full transition-[width] duration-500 ${!color && !auto ? 'bg-accent-500' : ''}`} style={{ width: `${pct}%`, backgroundColor: auto ?? color }} />
    </div>
  )
}

export function EmptyState({ icon, title, body, action }: { icon: IconName; title: string; body?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center px-6 py-10 text-center">
      <span className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400 dark:bg-slate-800">
        <Icon name={icon} size={22} />
      </span>
      <p className="text-sm font-semibold">{title}</p>
      {body && <p className="mt-1 max-w-xs text-xs text-slate-500 dark:text-slate-400">{body}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function PageHeader({ title, sub, actions }: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-5 flex items-end justify-between gap-3">
      <div className="min-w-0">
        {sub && <p className="text-sm text-slate-500 dark:text-slate-400">{sub}</p>}
        <h1 className="truncate text-2xl font-bold tracking-tight md:text-[28px]">{title}</h1>
      </div>
      {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
    </header>
  )
}

export function Stat({ label, value, sub, tone, className = '' }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'pos' | 'neg' | 'muted'; className?: string }) {
  const color = tone === 'pos' ? 'text-emerald-600 dark:text-emerald-400' : tone === 'neg' ? 'text-rose-600 dark:text-rose-400' : ''
  return (
    <div className={className}>
      <p className="text-xs text-slate-500 dark:text-slate-400">{label}</p>
      <p className={`num mt-0.5 text-lg font-semibold ${color}`}>{value}</p>
      {sub && <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">{sub}</p>}
    </div>
  )
}

export function Badge({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'pos' | 'neg' | 'warn' | 'accent' }) {
  const c = {
    neutral: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
    pos: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400',
    neg: 'bg-rose-500/10 text-rose-700 dark:text-rose-400',
    warn: 'bg-amber-500/15 text-amber-700 dark:text-amber-400',
    accent: 'bg-accent-500/10 text-accent-700 dark:text-accent-300'
  }[tone]
  return <span className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${c}`}>{children}</span>
}

/** Signed money with colour: expenses red, income green, neutral otherwise. */
export function Money({ minor, currency = 'LKR', kind, className = '', cents = false }: { minor: number; currency?: string; kind?: 'expense' | 'income' | 'neutral'; className?: string; cents?: boolean }) {
  const color = kind === 'expense' ? 'text-slate-900 dark:text-slate-100' : kind === 'income' ? 'text-emerald-600 dark:text-emerald-400' : ''
  const sign = kind === 'expense' ? '−' : kind === 'income' ? '+' : ''
  return <span className={`num ${color} ${className}`}>{sign}{fmt(Math.abs(minor), currency, { compactCents: !cents })}</span>
}

/** Category/account glyph: emoji on a soft tinted square. */
export function Glyph({ emoji, color = '#64748b', icon, size = 40 }: { emoji?: string; color?: string; icon?: IconName; size?: number }) {
  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-xl"
      style={{ width: size, height: size, backgroundColor: `${color}1f`, color, fontSize: size * 0.45 }}
    >
      {icon ? <Icon name={icon} size={size * 0.5} /> : emoji}
    </span>
  )
}

export function Label({ children, htmlFor }: { children: ReactNode; htmlFor?: string }) {
  return (
    <label htmlFor={htmlFor} className="mb-1.5 block text-xs font-medium text-slate-500 dark:text-slate-400">
      {children}
    </label>
  )
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${checked ? 'bg-accent-600' : 'bg-slate-300 dark:bg-slate-600'}`}
    >
      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${checked ? 'left-[22px]' : 'left-0.5'}`} />
    </button>
  )
}

export function Row({ children, onClick, className = '' }: { children: ReactNode; onClick?: () => void; className?: string }) {
  const cls = `flex w-full items-center gap-3 px-4 py-3 text-left ${onClick ? 'hover:bg-slate-50 active:bg-slate-100 dark:hover:bg-slate-800/50 dark:active:bg-slate-800' : ''} ${className}`
  return onClick ? (
    <button onClick={onClick} className={cls}>
      {children}
    </button>
  ) : (
    <div className={cls}>{children}</div>
  )
}

export function Divided({ children, className = '' }: { children: ReactNode; className?: string }) {
  return <div className={`divide-y divide-slate-100 dark:divide-slate-800 ${className}`}>{children}</div>
}

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={`skeleton ${className}`} />
}

/** Small "prev · label · next" switcher for periods/months. */
export function Stepper({ label, onPrev, onNext, prevDisabled, nextDisabled, badge }: { label: ReactNode; onPrev: () => void; onNext: () => void; prevDisabled?: boolean; nextDisabled?: boolean; badge?: ReactNode }) {
  return (
    <div className="flex items-center gap-1">
      <button onClick={onPrev} disabled={prevDisabled} aria-label="Previous" className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-slate-800">
        <Icon name="chevronLeft" size={18} />
      </button>
      <span className="flex min-w-0 items-center gap-1.5 text-sm font-medium">
        {label}
        {badge}
      </span>
      <button onClick={onNext} disabled={nextDisabled} aria-label="Next" className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30 dark:hover:bg-slate-800">
        <Icon name="chevronRight" size={18} />
      </button>
    </div>
  )
}
