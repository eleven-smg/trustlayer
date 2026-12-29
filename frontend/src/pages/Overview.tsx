import { useCallback, useEffect, useState } from 'react';
import { api, type Health, type Job } from '../lib/api';
import { formatAmount, relativeTime, shortKey } from '../lib/format';
import { Badge, Button, Card, EmptyState, ErrorBanner, FullPageLoader, PageHeader, StatCard, TxLink } from '../components/ui';

const MODULES = [
  {
    title: 'Escrow jobs',
    description: 'Create, fund, deliver and settle verified work with buyer, seller and arbiter roles.',
    href: '#/jobs',
    badge: 'P3-T3',
    tone: 'info' as const,
  },
  {
    title: 'Spend guardrails',
    description: 'Per-transaction caps, rolling daily caps, seller allowlists and pause switches.',
    href: '#/policies',
    badge: 'P3-T4',
    tone: 'success' as const,
  },
  {
    title: 'Receipts ledger',
    description: 'Seller-signed delivery receipts, x402 payment proofs and RFC 4180 CSV export.',
    href: '#/receipts',
    badge: 'P3-T3 / P3-T5',
    tone: 'accent' as const,
  },
  {
    title: 'Delivery verifier',
    description: 'Check payload hash, signature, on-chain delivery hash and receipt binding.',
    href: '#/verify',
    badge: 'P4-T4',
    tone: 'warning' as const,
  },
];

const JUDGE_STEPS = [
  {
    n: 1,
    title: 'Set a spend guardrail',
    detail: 'Pause, cap or allowlist the buyer agent, then dry-run a spend on-chain.',
    href: '#/policies',
  },
  {
    n: 2,
    title: 'Create and fund escrow',
    detail: 'Open Jobs, create a job, then click Fund — the policy contract checks the spend.',
    href: '#/jobs',
  },
  {
    n: 3,
    title: 'Deliver with a signed receipt',
    detail: 'Click Deliver on a funded job; the seller signs a portable receipt.',
    href: '#/jobs',
  },
  {
    n: 4,
    title: 'Release or dispute',
    detail: 'Approve to pay the seller, or dispute and let the arbiter split the escrow.',
    href: '#/jobs',
  },
  {
    n: 5,
    title: 'Verify the receipt',
    detail: 'Auto-load a delivered job or paste any payload to re-check hash, signature and chain state.',
    href: '#/verify',
  },
  {
    n: 6,
    title: 'Pay an x402 call',
    detail: 'Request a 402 challenge, let the demo buyer pay it, then watch a replay get rejected.',
    href: '#/verify',
  },
  {
    n: 7,
    title: 'Export the ledger',
    detail: 'Filter escrow and x402 receipts and download the RFC 4180 CSV.',
    href: '#/receipts',
  },
];

export default function Overview() {
  const [health, setHealth] = useState<Health | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [h, j] = await Promise.all([api.health(), api.listJobs()]);
      setHealth(h);
      setJobs(j);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading && !health) return <FullPageLoader label="Loading deployment status…" />;

  const released = jobs.filter((j) => j.state === 'Released').length;
  const active = jobs.filter((j) => ['Created', 'Funded', 'Delivered', 'Disputed'].includes(j.state)).length;
  const recent = [...jobs].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 5);

  return (
    <div>
      <PageHeader
        eyebrow="Judge Mode · Stellar testnet"
        title="TrustLayer control room"
        description="Verified delivery, escrowed payments, spend guardrails and portable receipts for AI-agent commerce."
        actions={
          <Button variant="secondary" onClick={() => void load()} loading={loading}>
            Refresh
          </Button>
        }
      />

      {error ? (
        <div className="mb-6">
          <ErrorBanner message={error} onRetry={() => void load()} />
        </div>
      ) : null}

      <section aria-label="Judge checklist">
      <Card className="mb-6 border-brand-400/25 bg-brand-500/[0.04]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-brand-300">Guided judge checklist</p>
            <h2 className="mt-1 text-base font-semibold text-white">Seven clicks from empty database to verified settlement</h2>
          </div>
          <Badge tone="success">~3 minutes on testnet</Badge>
        </div>
        <ol className="mt-4 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {JUDGE_STEPS.map((s) => (
            <li key={s.n}>
              <a
                href={s.href}
                className="tl-focus group flex h-full gap-3 rounded-xl border border-slate-800/70 bg-surface-900/40 p-3 transition hover:border-brand-400/40 hover:bg-surface-900/80"
              >
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-brand-400/15 font-mono text-[11px] font-semibold text-brand-300">
                  {s.n}
                </span>
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-slate-100 group-hover:text-brand-200">{s.title}</span>
                  <span className="mt-0.5 block text-[11px] leading-relaxed text-slate-400">{s.detail}</span>
                </span>
              </a>
            </li>
          ))}
        </ol>
      </Card>
      </section>

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Deployment summary">
        <StatCard
          label="Network"
          value={health?.network ?? '—'}
          hint={health?.hasLiveDeployment ? 'Contracts live on testnet' : 'Deployment not configured'}
          tone="success"
          icon={<span className="font-mono text-xs">◈</span>}
        />
        <StatCard
          label="Jobs indexed"
          value={jobs.length}
          hint={`${active} active · ${released} released`}
          tone="info"
          icon={<span className="font-mono text-xs">#</span>}
        />
        <StatCard
          label="Escrow contract"
          value={<span className="font-mono text-base">{shortKey(health?.escrowId, 6, 4)}</span>}
          hint={health?.escrowId ? 'Soroban testnet' : 'Not deployed'}
          tone="accent"
          icon={<span className="font-mono text-xs">C</span>}
        />
        <StatCard
          label="Asset"
          value={health?.assetMode === 'official' ? 'USDC' : 'TUSD'}
          hint={health?.token ?? 'Test USDC (TUSD)'}
          tone="warning"
          icon={<span className="font-mono text-xs">$</span>}
        />
      </section>

      <div className="mt-8 grid gap-6 lg:grid-cols-5">
        <Card className="min-w-0 lg:col-span-3">
          <div className="mb-4 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-white">Recent jobs</h2>
              <p className="mt-1 text-xs text-slate-500">Latest activity from the backend projection.</p>
            </div>
            <a
              href="#/jobs"
              className="tl-focus rounded-lg px-2 py-1 text-xs font-medium text-brand-300 hover:bg-brand-400/10"
            >
              View all →
            </a>
          </div>
          {recent.length === 0 ? (
            <EmptyState
              icon="◌"
              title="No jobs yet"
              description="Run npm run seed or create a job to populate the demo story."
              action={
                <a
                  href="#/jobs"
                  className="tl-focus inline-flex h-9 items-center rounded-lg border border-brand-400/40 bg-brand-500/90 px-3.5 text-xs font-semibold text-surface-950 transition hover:bg-brand-400"
                >
                  Open jobs
                </a>
              }
            />
          ) : (
            <ul className="divide-y divide-slate-800/70">
              {recent.map((job) => (
                <li key={job.id} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                  <div className="min-w-0">
                    <a href={`#/jobs/${job.id}`} className="tl-focus group flex items-center gap-2">
                      <span className="font-mono text-xs text-slate-500">#{job.id}</span>
                      <span className="truncate text-sm font-medium text-slate-200 group-hover:text-brand-200">
                        {job.spec || 'Untitled job'}
                      </span>
                    </a>
                    <p className="mt-1 flex items-center gap-2 text-[11px] text-slate-500">
                      <span>{formatAmount(job.amount)}</span>
                      <span>·</span>
                      <span>{relativeTime(job.updatedAt)}</span>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
                    <TxLink hash={job.tx.create} />
                    <Badge tone={job.state === 'Released' ? 'success' : job.state === 'Refunded' ? 'danger' : 'neutral'}>
                      {job.state}
                    </Badge>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="min-w-0 lg:col-span-2">
          <h2 className="text-base font-semibold text-white">Deployment</h2>
          <dl className="mt-4 space-y-3 text-xs">
            <div className="flex items-center justify-between gap-3">
              <dt className="shrink-0 text-slate-500">Escrow</dt>
              <dd className="min-w-0 truncate text-right font-mono text-slate-300">{shortKey(health?.escrowId, 6, 5)}</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="shrink-0 text-slate-500">Policy</dt>
              <dd className="min-w-0 truncate text-right font-mono text-slate-300">{shortKey(health?.policyId, 6, 5)}</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="shrink-0 text-slate-500">Indexer cursor</dt>
              <dd className="min-w-0 max-w-[180px] truncate text-right font-mono text-slate-300" title={health?.indexerCursor ?? ''}>
                {health?.indexerCursor ?? 'not started'}
              </dd>
            </div>
          </dl>
          <div className="mt-5 rounded-xl border border-slate-800/70 bg-surface-900/50 p-3">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Design system</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Badge tone="success">Released</Badge>
              <Badge tone="info">Funded</Badge>
              <Badge tone="warning">Disputed</Badge>
              <Badge tone="danger">Refunded</Badge>
              <Badge tone="accent">x402</Badge>
            </div>
          </div>
        </Card>
      </div>

      <section className="mt-8 grid gap-4 sm:grid-cols-2" aria-label="Modules">
        {MODULES.map((m) => (
          <a key={m.title} href={m.href} className="tl-focus group block rounded-2xl">
            <Card hover className="h-full">
              <div className="flex items-start justify-between gap-3">
                <h3 className="text-sm font-semibold text-white group-hover:text-brand-200">{m.title}</h3>
                <Badge tone={m.tone}>{m.badge}</Badge>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-slate-400">{m.description}</p>
              <p className="mt-4 text-xs font-medium text-brand-300">Open module →</p>
            </Card>
          </a>
        ))}
      </section>
    </div>
  );
}
