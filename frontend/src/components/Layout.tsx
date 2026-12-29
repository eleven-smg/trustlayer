import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { api, type Health } from '../lib/api';
import { Badge, Button, Spinner } from './ui';

interface NavItem {
  href: string;
  label: string;
  match: (path: string) => boolean;
  icon: ReactNode;
}

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="h-[18px] w-[18px]">
      <path d={d} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const NAV: NavItem[] = [
  {
    href: '#/',
    label: 'Dashboard',
    match: (path) => path === '/',
    icon: <Icon d="M4 13h6V4H4v9Zm0 7h6v-5H4v5Zm10 0h6v-9h-6v9Zm0-16v5h6V4h-6Z" />,
  },
  {
    href: '#/jobs',
    label: 'Jobs',
    match: (path) => path === '/jobs' || path.startsWith('/jobs/'),
    icon: <Icon d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m-11 0h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Zm-2 5h16" />,
  },
  {
    href: '#/policies',
    label: 'Policies',
    match: (path) => path.startsWith('/policies'),
    icon: <Icon d="M12 3 4 6.5v5.2c0 4.5 3.4 8.4 8 9.3 4.6-.9 8-4.8 8-9.3V6.5L12 3Zm-2.5 9 1.8 1.8 3.6-3.8" />,
  },
  {
    href: '#/receipts',
    label: 'Receipts',
    match: (path) => path.startsWith('/receipts'),
    icon: <Icon d="M6 3h12a1 1 0 0 1 1 1v17l-3-2-2 2-2-2-2 2-2-2-3 2V4a1 1 0 0 1 1-1Zm3 5h6M9 12h6M9 16h4" />,
  },
  {
    href: '#/verify',
    label: 'Verify',
    match: (path) => path.startsWith('/verify'),
    icon: <Icon d="M12 3a9 9 0 1 0 9 9 9 9 0 0 0-9-9Zm3.5 7.5-4 4-2.5-2.5" />,
  },
];

function Brand() {
  return (
    <a href="#/" className="tl-focus group flex items-center gap-3 rounded-xl">
      <span className="relative flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-brand-300 via-brand-500 to-accent-500 font-mono text-sm font-bold text-surface-950 shadow-lg shadow-brand-500/20">
        TL
        <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-surface-900 bg-brand-300" />
      </span>
      <span>
        <span className="block text-sm font-bold tracking-tight text-white group-hover:text-brand-200">TrustLayer</span>
        <span className="block text-[10px] font-medium uppercase tracking-[0.16em] text-slate-500">
          Escrow · Receipts
        </span>
      </span>
    </a>
  );
}

function HealthPill({ health, loading }: { health: Health | null; loading: boolean }) {
  if (loading && !health) {
    return (
      <div className="flex items-center gap-2 text-xs text-slate-500">
        <Spinner className="h-3.5 w-3.5" /> Checking API…
      </div>
    );
  }
  if (!health) {
    return (
      <div className="rounded-xl border border-danger-400/25 bg-danger-500/5 p-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-danger-300">API offline</div>
        <p className="mt-1 text-[11px] leading-relaxed text-slate-500">Start the backend with npm run dev:api</p>
      </div>
    );
  }
  return (
    <div className="rounded-xl border border-slate-700/60 bg-surface-900/60 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Network</span>
        <Badge tone={health.hasLiveDeployment ? 'success' : 'warning'}>
          {health.hasLiveDeployment ? 'Live' : 'Scaffold'}
        </Badge>
      </div>
      <div className="mt-2 flex items-center justify-between text-xs">
        <span className="capitalize text-slate-300">{health.network}</span>
        <span className="font-mono text-slate-500">{health.assetMode === 'demo' ? 'TUSD' : 'USDC'}</span>
      </div>
      {health.ephemeralRoles.length > 0 ? (
        <p className="mt-2 text-[11px] leading-snug text-warn-300">
          Ephemeral keys: {health.ephemeralRoles.join(', ')}
        </p>
      ) : null}
      {health.indexerCursor ? (
        <p className="mt-1.5 truncate font-mono text-[10px] text-slate-600" title={health.indexerCursor}>
          cursor {health.indexerCursor}
        </p>
      ) : null}
    </div>
  );
}

export function Layout({ path, children }: { path: string; children: ReactNode }) {
  const [health, setHealth] = useState<Health | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadHealth = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.health();
      setHealth(data);
      setError(null);
    } catch (err) {
      setHealth(null);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHealth();
    const timer = window.setInterval(() => void loadHealth(), 30_000);
    return () => window.clearInterval(timer);
  }, [loadHealth]);

  const showDemoBanner = health !== null && (health.assetMode === 'demo' || !health.hasLiveDeployment);

  return (
    <div className="min-h-screen lg:pl-64">
      {/* Mobile top bar */}
      <header className="sticky top-0 z-30 border-b border-slate-800/70 bg-surface-950/85 px-4 py-3 backdrop-blur-xl lg:hidden">
        <div className="flex items-center justify-between gap-3">
          <Brand />
          <Badge tone={health?.hasLiveDeployment ? 'success' : 'warning'}>{health?.network ?? 'offline'}</Badge>
        </div>
        <nav className="mt-3 flex gap-1 overflow-x-auto pb-1" aria-label="Primary">
          {NAV.map((item) => {
            const active = item.match(path);
            return (
              <a
                key={item.href}
                href={item.href}
                className={`tl-focus flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                  active ? 'bg-brand-400/15 text-brand-200' : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
                }`}
              >
                {item.icon}
                {item.label}
              </a>
            );
          })}
        </nav>
      </header>

      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-slate-800/70 bg-surface-950/80 px-5 py-6 backdrop-blur-xl lg:flex">
        <Brand />

        <nav className="mt-9 flex flex-1 flex-col gap-1" aria-label="Primary">
          <p className="mb-2 px-3 text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-600">Workspace</p>
          {NAV.map((item) => {
            const active = item.match(path);
            return (
              <a
                key={item.href}
                href={item.href}
                className={`tl-focus flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                  active
                    ? 'border border-brand-400/25 bg-brand-400/10 text-brand-200 shadow-inner shadow-brand-500/5'
                    : 'border border-transparent text-slate-400 hover:bg-white/5 hover:text-slate-100'
                }`}
              >
                <span className={active ? 'text-brand-300' : 'text-slate-500'}>{item.icon}</span>
                {item.label}
                {active ? <span className="ml-auto h-1.5 w-1.5 rounded-full bg-brand-400" /> : null}
              </a>
            );
          })}
        </nav>

        <div className="mt-6 space-y-3">
          <HealthPill health={health} loading={loading} />
          {error && !health ? (
            <Button size="sm" variant="secondary" className="w-full" onClick={() => void loadHealth()}>
              Retry connection
            </Button>
          ) : null}
          <p className="px-1 text-[10px] leading-relaxed text-slate-600">
            Stellar testnet · escrowed payments · seller-signed delivery receipts
          </p>
        </div>
      </aside>

      <div className="relative">
        <div className="tl-grid-bg pointer-events-none absolute inset-x-0 top-0 h-64 opacity-60" aria-hidden="true" />
        {showDemoBanner ? (
          <div className="relative z-10 border-b border-warn-400/20 bg-warn-500/[0.07] px-4 py-2.5 text-center text-xs text-warn-200 sm:px-8">
            <span className="font-semibold uppercase tracking-wider text-warn-300">Demo mode</span>
            <span className="mx-2 text-warn-400/50">·</span>
            Testnet TUSD and demo keys only — not real money.
            {health && !health.hasLiveDeployment ? (
              <span className="ml-2 text-warn-300">Backend contracts are not configured.</span>
            ) : null}
          </div>
        ) : null}
        <main className="relative mx-auto w-full max-w-6xl px-4 py-7 sm:px-6 lg:px-10 lg:py-9">{children}</main>
        <footer className="relative mx-auto flex w-full max-w-6xl flex-col gap-2 border-t border-slate-800/60 px-4 py-6 text-[11px] text-slate-600 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-10">
          <span>TrustLayer · verified delivery for AI-agent commerce on Stellar</span>
          <span className="font-mono">
            {health?.escrowId ? `escrow ${health.escrowId.slice(0, 8)}…` : 'no escrow configured'}
            {health?.policyId ? ` · policy ${health.policyId.slice(0, 8)}…` : ''}
          </span>
        </footer>
      </div>
    </div>
  );
}
