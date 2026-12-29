import { useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import {
  copyText,
  explorerAccountUrl,
  explorerContractUrl,
  explorerTxUrl,
  shortKey,
  type Tone,
} from '../lib/format';

export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(' ');
}

const TONE_BADGE: Record<Tone, string> = {
  neutral: 'border-slate-500/30 bg-slate-500/10 text-slate-300',
  success: 'border-brand-400/35 bg-brand-400/10 text-brand-300',
  warning: 'border-warn-400/35 bg-warn-400/10 text-warn-300',
  danger: 'border-danger-400/35 bg-danger-400/10 text-danger-300',
  info: 'border-sky-400/35 bg-sky-400/10 text-sky-300',
  accent: 'border-accent-400/35 bg-accent-400/10 text-accent-300',
};

export function Badge({
  children,
  tone = 'neutral',
  className,
}: {
  children: ReactNode;
  tone?: Tone;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-wide',
        TONE_BADGE[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

export function Card({
  children,
  className,
  hover = false,
}: {
  children: ReactNode;
  className?: string;
  hover?: boolean;
}) {
  return <div className={cn('tl-card p-5', hover && 'tl-card-hover', className)}>{children}</div>;
}

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';
type ButtonSize = 'sm' | 'md' | 'lg';

const BUTTON_VARIANT: Record<ButtonVariant, string> = {
  primary:
    'border-brand-400/40 bg-brand-500/90 text-surface-950 shadow-lg shadow-brand-500/15 hover:bg-brand-400 disabled:bg-brand-500/40',
  secondary:
    'border-slate-600/50 bg-surface-800/80 text-slate-200 hover:border-slate-500 hover:bg-surface-700/80',
  ghost: 'border-transparent bg-transparent text-slate-300 hover:bg-white/5 hover:text-slate-100',
  danger:
    'border-danger-400/40 bg-danger-500/85 text-white shadow-lg shadow-danger-500/15 hover:bg-danger-400 disabled:bg-danger-500/35',
  success:
    'border-brand-400/40 bg-brand-500/85 text-surface-950 shadow-lg shadow-brand-500/15 hover:bg-brand-400 disabled:bg-brand-500/35',
};

const BUTTON_SIZE: Record<ButtonSize, string> = {
  sm: 'h-8 rounded-lg px-3 text-xs',
  md: 'h-10 rounded-xl px-4 text-sm',
  lg: 'h-11 rounded-xl px-5 text-sm',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: ReactNode;
}

export function Button({
  variant = 'secondary',
  size = 'md',
  loading = false,
  icon,
  children,
  className,
  disabled,
  type = 'button',
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={cn(
        'tl-focus inline-flex items-center justify-center gap-2 border font-semibold transition disabled:cursor-not-allowed disabled:opacity-60',
        BUTTON_VARIANT[variant],
        BUTTON_SIZE[size],
        className,
      )}
      {...props}
    >
      {loading ? <Spinner className="h-4 w-4" /> : icon}
      {children}
    </button>
  );
}

export function Spinner({ className }: { className?: string }) {
  return (
    <svg className={cn('animate-spin', className ?? 'h-4 w-4')} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-7 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow ? (
          <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.18em] text-brand-300">{eyebrow}</p>
        ) : null}
        <h1 className="text-2xl font-bold tracking-tight text-white sm:text-[28px]">{title}</h1>
        {description ? <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-400">{description}</p> : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function StatCard({
  label,
  value,
  hint,
  tone = 'neutral',
  icon,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  tone?: Tone;
  icon?: ReactNode;
}) {
  return (
    <Card hover className="relative overflow-hidden">
      <div className="flex items-start justify-between gap-3">
        <p className="text-xs font-medium uppercase tracking-wider text-slate-500">{label}</p>
        {icon ? <span className={cn('rounded-lg border p-1.5 text-sm', TONE_BADGE[tone])}>{icon}</span> : null}
      </div>
      <p className="mt-3 truncate text-2xl font-bold tracking-tight text-white">{value}</p>
      {hint ? <p className="mt-1.5 text-xs text-slate-500">{hint}</p> : null}
    </Card>
  );
}

export function EmptyState({
  icon = '◇',
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-700/70 bg-surface-900/40 px-6 py-14 text-center">
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-slate-700/70 bg-surface-850 text-xl text-brand-300">
        {icon}
      </div>
      <h3 className="text-base font-semibold text-slate-100">{title}</h3>
      {description ? <p className="mt-2 max-w-md text-sm leading-relaxed text-slate-400">{description}</p> : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

export function FullPageLoader({ label = 'Loading TrustLayer…' }: { label?: string }) {
  return (
    <div className="flex min-h-[320px] flex-col items-center justify-center gap-3 text-slate-400">
      <Spinner className="h-6 w-6 text-brand-400" />
      <p className="text-sm">{label}</p>
    </div>
  );
}

export function ErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-danger-400/35 bg-danger-500/10 px-4 py-3 text-sm text-danger-200 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-danger-400/20 text-[11px] font-bold text-danger-300">
          !
        </span>
        <span className="break-words leading-relaxed">{message}</span>
      </div>
      {onRetry ? (
        <Button size="sm" variant="secondary" onClick={onRetry}>
          Retry
        </Button>
      ) : null}
    </div>
  );
}

export function CopyButton({ value, label = 'Copy' }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        const ok = await copyText(value);
        if (ok) {
          setCopied(true);
          window.setTimeout(() => setCopied(false), 1600);
        }
      }}
      className="tl-focus rounded-md border border-slate-700/70 bg-surface-800/70 px-1.5 py-0.5 font-mono text-[11px] text-slate-400 transition hover:border-slate-500 hover:text-slate-100"
      title={`Copy ${value}`}
    >
      {copied ? 'Copied' : label}
    </button>
  );
}

export function KeyValue({
  label,
  children,
  mono = false,
  className,
}: {
  label: string;
  children: ReactNode;
  mono?: boolean;
  className?: string;
}) {
  return (
    <div className={cn('min-w-0', className)}>
      <dt className="text-[11px] font-medium uppercase tracking-wider text-slate-500">{label}</dt>
      <dd className={cn('mt-1 break-words text-sm text-slate-200', mono && 'font-mono text-xs')}>{children}</dd>
    </div>
  );
}

export function TxLink({ hash, label }: { hash: string | null | undefined; label?: string }) {
  if (!hash) return <span className="text-slate-500">—</span>;
  return (
    <a
      href={explorerTxUrl(hash)}
      target="_blank"
      rel="noreferrer"
      className="tl-focus inline-flex items-center gap-1 font-mono text-xs text-brand-300 underline-offset-2 transition hover:text-brand-200 hover:underline"
      title={hash}
    >
      {label ?? shortKey(hash, 8, 6)}
      <span aria-hidden="true">↗</span>
    </a>
  );
}

export function AddressLink({
  value,
  contract = false,
  label,
}: {
  value: string | null | undefined;
  contract?: boolean;
  label?: string;
}) {
  if (!value) return <span className="text-slate-500">—</span>;
  const href = contract ? explorerContractUrl(value) : explorerAccountUrl(value);
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="tl-focus inline-flex items-center gap-1 font-mono text-xs text-slate-300 underline-offset-2 transition hover:text-brand-300 hover:underline"
      title={value}
    >
      {label ?? shortKey(value, contract ? 6 : 5, 5)}
      <span aria-hidden="true">↗</span>
    </a>
  );
}

export function ProgressBar({
  value,
  max,
  tone = 'success',
}: {
  value: number;
  max: number;
  tone?: 'success' | 'warning' | 'danger';
}) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  const color =
    tone === 'danger' ? 'bg-danger-400' : tone === 'warning' ? 'bg-warn-400' : 'bg-brand-400';
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-surface-700/80">
      <div className={cn('h-full rounded-full transition-all duration-500', color)} style={{ width: `${pct}%` }} />
    </div>
  );
}
