import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  api,
  ApiError,
  type CreateJobInput,
  type Health,
  type Job,
  type JobState,
  type Policy,
} from '../lib/api';
import {
  formatAmount,
  fromDateTimeLocal,
  jobStateTone,
  parseUnits,
  relativeTime,
  shortKey,
  stateLabel,
  toDateTimeLocal,
} from '../lib/format';
import { useToast } from '../lib/toast';
import { navigate } from '../lib/useHashRoute';
import {
  AddressLink,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorBanner,
  FullPageLoader,
  PageHeader,
  ProgressBar,
  Spinner,
  StatCard,
  TxLink,
} from '../components/ui';

const STATE_FILTERS: Array<{ value: 'all' | JobState; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'Created', label: 'Created' },
  { value: 'Funded', label: 'Funded' },
  { value: 'Delivered', label: 'Delivered' },
  { value: 'Disputed', label: 'Disputed' },
  { value: 'Released', label: 'Released' },
  { value: 'Refunded', label: 'Refunded' },
  { value: 'Resolved', label: 'Resolved' },
  { value: 'Cancelled', label: 'Cancelled' },
];

function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    return `${err.code ? `${err.code}: ` : ''}${err.message}`;
  }
  return err instanceof Error ? err.message : String(err);
}

function isTerminal(state: JobState): boolean {
  return state === 'Released' || state === 'Refunded' || state === 'Resolved' || state === 'Cancelled';
}

function CreateJobModal({
  symbol,
  onClose,
  onCreated,
}: {
  symbol: string;
  onClose: () => void;
  onCreated: (jobId: number) => void;
}) {
  const toast = useToast();
  const [spec, setSpec] = useState('TrustLayer UI demo job');
  const [amount, setAmount] = useState('0.001');
  const [challengeWindow, setChallengeWindow] = useState('300');
  const [deadline, setDeadline] = useState(() => toDateTimeLocal(Math.floor(Date.now() / 1000) + 3600));
  const [buyer, setBuyer] = useState('');
  const [seller, setSeller] = useState('');
  const [arbiter, setArbiter] = useState('');
  const [showRoles, setShowRoles] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    const baseUnits = parseUnits(amount, 7);
    if (!baseUnits || baseUnits === '0') {
      setFormError(`Enter a positive ${symbol} amount with up to 7 decimals.`);
      return;
    }
    const windowSec = Number(challengeWindow);
    if (!Number.isFinite(windowSec) || windowSec < 60) {
      setFormError('Challenge window must be at least 60 seconds.');
      return;
    }
    const deadlineSec = fromDateTimeLocal(deadline, Math.floor(Date.now() / 1000) + 3600);
    if (deadlineSec <= Math.floor(Date.now() / 1000)) {
      setFormError('Deadline must be in the future.');
      return;
    }
    const input: CreateJobInput = {
      amount: baseUnits,
      spec,
      challengeWindow: Math.floor(windowSec),
      deadline: deadlineSec,
    };
    if (buyer.trim()) input.buyer = buyer.trim();
    if (seller.trim()) input.seller = seller.trim();
    if (arbiter.trim()) input.arbiter = arbiter.trim();

    setSubmitting(true);
    try {
      const result = await api.createJob(input);
      toast.success(`Job #${result.jobId} created`, `Create tx ${shortKey(result.txHash, 10, 6)}`);
      onCreated(result.jobId);
    } catch (err) {
      const message = errorMessage(err);
      setFormError(message);
      toast.error('Create job failed', message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-4 backdrop-blur-sm sm:items-center">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-job-title"
        className="tl-card my-6 w-full max-w-xl p-6"
      >
        <div className="mb-5 flex items-start justify-between gap-4">
          <div>
            <h2 id="create-job-title" className="text-lg font-semibold text-white">
              Create escrow job
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Creates the job on Stellar testnet and records it in the backend projection.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="tl-focus rounded-lg p-1.5 text-slate-400 transition hover:bg-white/5 hover:text-slate-100"
            aria-label="Close create job dialog"
          >
            ×
          </button>
        </div>

        <form className="space-y-4" onSubmit={(e) => void submit(e)}>
          <label className="block">
            <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">Spec</span>
            <input
              value={spec}
              onChange={(e) => setSpec(e.target.value)}
              placeholder="What the seller must deliver"
              className="tl-focus w-full rounded-xl border border-slate-700/70 bg-surface-900/70 px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-600"
            />
            <span className="mt-1 block text-[11px] text-slate-500">
              The backend hashes this string into the on-chain spec hash.
            </span>
          </label>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                Amount ({symbol})
              </span>
              <input
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                inputMode="decimal"
                placeholder="0.001"
                className="tl-focus w-full rounded-xl border border-slate-700/70 bg-surface-900/70 px-3 py-2.5 font-mono text-sm text-slate-100 placeholder:text-slate-600"
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                Challenge window (seconds)
              </span>
              <input
                value={challengeWindow}
                onChange={(e) => setChallengeWindow(e.target.value)}
                inputMode="numeric"
                className="tl-focus w-full rounded-xl border border-slate-700/70 bg-surface-900/70 px-3 py-2.5 font-mono text-sm text-slate-100"
              />
            </label>
          </div>

          <label className="block">
            <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">Deadline</span>
            <input
              type="datetime-local"
              value={deadline}
              onChange={(e) => setDeadline(e.target.value)}
              className="tl-focus w-full rounded-xl border border-slate-700/70 bg-surface-900/70 px-3 py-2.5 text-sm text-slate-100"
            />
          </label>

          <div>
            <button
              type="button"
              onClick={() => setShowRoles((v) => !v)}
              className="tl-focus text-xs font-medium text-brand-300 hover:text-brand-200"
            >
              {showRoles ? 'Hide' : 'Show'} role overrides
            </button>
            {showRoles ? (
              <div className="mt-3 space-y-3 rounded-xl border border-slate-800/70 bg-surface-900/40 p-3">
                <p className="text-[11px] leading-relaxed text-slate-500">
                  Leave blank to use the backend's configured demo buyer, seller and arbiter accounts.
                </p>
                {[
                  { label: 'Buyer address', value: buyer, set: setBuyer },
                  { label: 'Seller address', value: seller, set: setSeller },
                  { label: 'Arbiter address', value: arbiter, set: setArbiter },
                ].map((field) => (
                  <label key={field.label} className="block">
                    <span className="mb-1 block text-[11px] uppercase tracking-wider text-slate-500">{field.label}</span>
                    <input
                      value={field.value}
                      onChange={(e) => field.set(e.target.value)}
                      placeholder="G..."
                      className="tl-focus w-full rounded-lg border border-slate-700/70 bg-surface-950/70 px-2.5 py-2 font-mono text-xs text-slate-200 placeholder:text-slate-600"
                    />
                  </label>
                ))}
              </div>
            ) : null}
          </div>

          {formError ? <ErrorBanner message={formError} /> : null}

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={onClose} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={submitting}>
              Create job
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default function Dashboard() {
  const [health, setHealth] = useState<Health | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [policyAgent, setPolicyAgent] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | JobState>('all');
  const [query, setQuery] = useState('');
  const [createOpen, setCreateOpen] = useState(false);

  const load = useCallback(async (silent = false) => {
    if (silent) setRefreshing(true);
    else setLoading(true);
    try {
      const [h, j] = await Promise.all([api.health(), api.listJobs()]);
      setHealth(h);
      setJobs(j);
      setError(null);
      const newest = [...j].sort((a, b) => b.updatedAt - a.updatedAt)[0];
      if (newest) {
        setPolicyAgent(newest.buyer);
        try {
          const p = await api.getPolicy(newest.buyer);
          setPolicy(p);
        } catch (policyErr) {
          if (policyErr instanceof ApiError && policyErr.status === 404) {
            setPolicy(null);
          } else {
            setPolicy(null);
          }
        }
      } else {
        setPolicyAgent(null);
        setPolicy(null);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(true), 6000);
    return () => window.clearInterval(timer);
  }, [load]);

  const symbol = health?.assetMode === 'official' ? 'USDC' : 'TUSD';

  const counts = useMemo(() => {
    const active = jobs.filter((j) => ['Created', 'Funded', 'Delivered', 'Disputed'].includes(j.state)).length;
    const released = jobs.filter((j) => j.state === 'Released').length;
    const refunded = jobs.filter((j) => j.state === 'Refunded' || j.state === 'Resolved').length;
    return { active, released, refunded };
  }, [jobs]);

  const visibleJobs = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...jobs]
      .filter((j) => (filter === 'all' ? true : j.state === filter))
      .filter((j) => {
        if (!q) return true;
        return (
          String(j.id) === q ||
          `#${j.id}` === q ||
          (j.spec ?? '').toLowerCase().includes(q) ||
          j.buyer.toLowerCase().includes(q) ||
          j.seller.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [jobs, filter, query]);

  const filterCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const job of jobs) map.set(job.state, (map.get(job.state) ?? 0) + 1);
    return map;
  }, [jobs]);

  if (loading && !health) return <FullPageLoader label="Loading jobs…" />;

  const dailyCap = policy ? BigInt(policy.dailyCap) : 0n;
  const spentToday = policy ? BigInt(policy.spentToday) : 0n;
  const spentPct = dailyCap > 0n ? Number((spentToday * 10000n) / dailyCap) / 100 : 0;

  return (
    <div>
      <PageHeader
        eyebrow="Escrow jobs"
        title="Jobs"
        description="Create and drive escrow jobs through funding, delivery, approval, disputes and refunds. All transactions settle on Stellar testnet."
        actions={
          <>
            <Button variant="secondary" onClick={() => void load(true)} loading={refreshing}>
              Refresh
            </Button>
            <Button variant="primary" onClick={() => setCreateOpen(true)}>
              + Create job
            </Button>
          </>
        }
      />

      {error ? (
        <div className="mb-6">
          <ErrorBanner message={error} onRetry={() => void load()} />
        </div>
      ) : null}

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Job summary">
        <StatCard label="Total jobs" value={jobs.length} hint={`${counts.active} active`} tone="info" icon={<span className="font-mono text-xs">#</span>} />
        <StatCard label="Active" value={counts.active} hint="Created · Funded · Delivered · Disputed" tone="warning" icon={<span className="font-mono text-xs">…</span>} />
        <StatCard label="Released" value={counts.released} hint="Paid to seller" tone="success" icon={<span className="font-mono text-xs">✓</span>} />
        <StatCard label="Refunded / resolved" value={counts.refunded} hint="Buyer refund or arbiter split" tone="danger" icon={<span className="font-mono text-xs">↩</span>} />
      </section>

      <div className="mt-6 grid gap-6 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-white">Spend guardrail</h2>
              <p className="mt-1 text-xs text-slate-500">
                {policyAgent ? (
                  <>
                    Policy for buyer <AddressLink value={policyAgent} />
                  </>
                ) : (
                  'No buyer policy found yet — seed or create a job first.'
                )}
              </p>
            </div>
            <a href="#/policies" className="tl-focus rounded-lg px-2 py-1 text-xs font-medium text-brand-300 hover:bg-brand-400/10">
              Manage →
            </a>
          </div>
          {policy ? (
            <div className="mt-4 space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={policy.paused ? 'danger' : 'success'}>{policy.paused ? 'Paused' : 'Active'}</Badge>
                <Badge tone={policy.allowlistOnly ? 'info' : 'neutral'}>
                  {policy.allowlistOnly ? 'Allowlist only' : 'Open sellers'}
                </Badge>
                <Badge tone="accent">{policy.totalTxs} txs</Badge>
              </div>
              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs">
                  <span className="text-slate-400">Daily spend</span>
                  <span className="font-mono text-slate-300">
                    {formatAmount(policy.spentToday, symbol)} / {formatAmount(policy.dailyCap, symbol)}
                  </span>
                </div>
                <ProgressBar value={spentPct} max={100} tone={spentPct >= 90 ? 'danger' : spentPct >= 70 ? 'warning' : 'success'} />
              </div>
              <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
                <div>
                  <dt className="text-slate-500">Per-tx cap</dt>
                  <dd className="mt-1 font-mono text-slate-200">{formatAmount(policy.perTxCap, symbol)}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Daily cap</dt>
                  <dd className="mt-1 font-mono text-slate-200">{formatAmount(policy.dailyCap, symbol)}</dd>
                </div>
                <div>
                  <dt className="text-slate-500">Total spent</dt>
                  <dd className="mt-1 font-mono text-slate-200">{formatAmount(policy.totalSpent, symbol)}</dd>
                </div>
              </dl>
            </div>
          ) : (
            <p className="mt-4 text-xs text-slate-500">
              A buyer policy controls caps, allowlists and pause state before funding. Create one in Policies or run{' '}
              <code className="font-mono text-slate-400">npm run seed</code>.
            </p>
          )}
        </Card>

        <Card className="lg:col-span-2">
          <h2 className="text-base font-semibold text-white">Filter jobs</h2>
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by id, spec or address…"
            className="tl-focus mt-3 w-full rounded-xl border border-slate-700/70 bg-surface-900/70 px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-600"
          />
          <div className="mt-4 flex flex-wrap gap-1.5">
            {STATE_FILTERS.map((item) => {
              const count = item.value === 'all' ? jobs.length : (filterCounts.get(item.value) ?? 0);
              const active = filter === item.value;
              return (
                <button
                  key={item.value}
                  type="button"
                  onClick={() => setFilter(item.value)}
                  className={`tl-focus rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
                    active
                      ? 'border-brand-400/40 bg-brand-400/10 text-brand-200'
                      : 'border-slate-700/60 bg-surface-900/40 text-slate-400 hover:border-slate-600 hover:text-slate-200'
                  }`}
                >
                  {item.label} <span className="ml-1 font-mono text-slate-500">{count}</span>
                </button>
              );
            })}
          </div>
        </Card>
      </div>

      <section className="mt-8" aria-label="Jobs list">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-white">
            {filter === 'all' ? 'All jobs' : `${stateLabel(filter)} jobs`}
            <span className="ml-2 font-mono text-xs text-slate-500">{visibleJobs.length}</span>
          </h2>
          {refreshing ? (
            <span className="flex items-center gap-1.5 text-[11px] text-slate-500">
              <Spinner className="h-3 w-3" /> refreshing
            </span>
          ) : null}
        </div>

        {visibleJobs.length === 0 ? (
          <EmptyState
            icon="◌"
            title={jobs.length === 0 ? 'No jobs yet' : 'No jobs match this filter'}
            description={
              jobs.length === 0
                ? 'Create a job to start the escrow flow, or run npm run seed to populate the demo story.'
                : 'Try clearing the search or selecting a different state.'
            }
            action={
              jobs.length === 0 ? (
                <Button variant="primary" onClick={() => setCreateOpen(true)}>
                  + Create job
                </Button>
              ) : (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setFilter('all');
                    setQuery('');
                  }}
                >
                  Clear filters
                </Button>
              )
            }
          />
        ) : (
          <ul className="grid gap-4 md:grid-cols-2">
            {visibleJobs.map((job) => {
              const lastTx =
                job.tx.approve ??
                job.tx.autoRelease ??
                job.tx.resolve ??
                job.tx.deliver ??
                job.tx.fund ??
                job.tx.create;
              return (
                <li key={job.id}>
                  <Card hover className="group h-full">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs text-slate-500">#{job.id}</span>
                          <Badge tone={jobStateTone(job.state)}>{stateLabel(job.state)}</Badge>
                          {isTerminal(job.state) ? null : (
                            <span className="inline-flex h-1.5 w-1.5 rounded-full bg-brand-400" title="Active" />
                          )}
                        </div>
                        <h3 className="mt-2 truncate text-sm font-semibold text-slate-100">
                          <a href={`#/jobs/${job.id}`} className="tl-focus hover:text-brand-200">
                            {job.spec || 'Untitled job'}
                          </a>
                        </h3>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="font-mono text-sm font-semibold text-white">{formatAmount(job.amount, symbol)}</p>
                        <p className="mt-1 text-[11px] text-slate-500">{relativeTime(job.updatedAt)}</p>
                      </div>
                    </div>
                    <dl className="mt-4 grid grid-cols-2 gap-2 text-[11px]">
                      <div>
                        <dt className="text-slate-500">Buyer</dt>
                        <dd className="mt-0.5 font-mono text-slate-300" title={job.buyer}>
                          {shortKey(job.buyer, 5, 4)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">Seller</dt>
                        <dd className="mt-0.5 font-mono text-slate-300" title={job.seller}>
                          {shortKey(job.seller, 5, 4)}
                        </dd>
                      </div>
                    </dl>
                    <div className="mt-4 flex items-center justify-between gap-3 border-t border-slate-800/70 pt-3 text-[11px] text-slate-500">
                      <span className="flex items-center gap-1.5">
                        Latest tx <TxLink hash={lastTx} />
                      </span>
                      <a href={`#/jobs/${job.id}`} className="tl-focus font-medium text-brand-300 hover:text-brand-200">
                        Open job →
                      </a>
                    </div>
                  </Card>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {createOpen ? (
        <CreateJobModal
          symbol={symbol}
          onClose={() => setCreateOpen(false)}
          onCreated={(jobId) => {
            setCreateOpen(false);
            navigate(`/jobs/${jobId}`);
          }}
        />
      ) : null}
    </div>
  );
}
