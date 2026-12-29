import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  api,
  ApiError,
  type Health,
  type Job,
  type Receipt,
  type TimelineEntry,
} from '../lib/api';
import {
  formatAmount,
  formatBps,
  formatTimestamp,
  formatUnits,
  jobStateTone,
  relativeTime,
  shortKey,
  splitRefund,
  stateLabel,
} from '../lib/format';
import { useToast } from '../lib/toast';
import {
  AddressLink,
  Badge,
  Button,
  Card,
  CopyButton,
  EmptyState,
  ErrorBanner,
  FullPageLoader,
  KeyValue,
  PageHeader,
  Spinner,
  TxLink,
} from '../components/ui';

function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return `${err.code ? `${err.code}: ` : ''}${err.message}`;
  return err instanceof Error ? err.message : String(err);
}

function downloadCsv(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

interface Step {
  label: string;
  reached: boolean;
  at: number | null;
  tx: string | null | undefined;
  hint?: string;
}

function buildSteps(job: Job): Step[] {
  const terminal = job.state === 'Released' || job.state === 'Refunded' || job.state === 'Resolved' || job.state === 'Cancelled';
  const finalTx =
    job.tx.approve ?? job.tx.autoRelease ?? job.tx.resolve ?? job.tx.cancel ?? job.tx.expire ?? null;
  const steps: Step[] = [
    { label: 'Created', reached: true, at: job.createdAt, tx: job.tx.create },
    {
      label: 'Funded',
      reached: job.fundedAt > 0 || Boolean(job.tx.fund),
      at: job.fundedAt > 0 ? job.fundedAt : null,
      tx: job.tx.fund,
    },
    {
      label: 'Delivered',
      reached: job.deliveredAt > 0 || Boolean(job.tx.deliver),
      at: job.deliveredAt > 0 ? job.deliveredAt : null,
      tx: job.tx.deliver,
    },
  ];
  const disputedPath = Boolean(job.tx.dispute) || job.state === 'Disputed' || (job.state === 'Refunded' && Boolean(job.tx.resolve));
  if (disputedPath) {
    steps.push({
      label: 'Disputed',
      reached: Boolean(job.tx.dispute) || job.state === 'Disputed',
      at: null,
      tx: job.tx.dispute,
    });
  }
  steps.push({
    label: terminal ? stateLabel(job.state) : disputedPath ? 'Resolution' : 'Settlement',
    reached: terminal,
    at: job.resolvedAt > 0 ? job.resolvedAt : null,
    tx: finalTx,
    hint: terminal ? undefined : disputedPath ? 'Awaiting arbiter resolution' : 'Pending release or refund',
  });
  return steps;
}

export default function JobDetail({ jobId }: { jobId: number }) {
  const toast = useToast();
  const [job, setJob] = useState<Job | null>(null);
  const [timeline, setTimeline] = useState<TimelineEntry[]>([]);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [health, setHealth] = useState<Health | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [payload, setPayload] = useState('');
  const [disputeReason, setDisputeReason] = useState('Delivered payload does not match the agreed spec');
  const [bps, setBps] = useState(5000);
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));

  const load = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const [detail, tl, rc, h] = await Promise.all([
          api.getJob(jobId),
          api.getJobTimeline(jobId).catch(() => ({ success: true as const, jobId, events: [], timeline: [] })),
          api.getJobReceipts(jobId).catch(() => [] as Receipt[]),
          api.health().catch(() => null),
        ]);
        setJob(detail);
        setTimeline(tl.timeline ?? []);
        setReceipts(rc);
        setHealth(h);
        setError(null);
        setPayload((current) => current || `TrustLayer delivery job ${detail.id}`);
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [jobId],
  );

  useEffect(() => {
    void load();
    const poll = window.setInterval(() => void load(true), 5000);
    const tick = window.setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => {
      window.clearInterval(poll);
      window.clearInterval(tick);
    };
  }, [load]);

  const symbol = health?.assetMode === 'official' ? 'USDC' : 'TUSD';

  const runAction = async (label: string, fn: () => Promise<{ txHash?: string; hash?: string; state?: string }>, successTitle: string) => {
    setBusy(label);
    try {
      const result = await fn();
      const tx = result.txHash ?? result.hash;
      toast.success(successTitle, tx ? `tx ${shortKey(tx, 10, 6)}` : undefined);
      await load(true);
    } catch (err) {
      toast.error(`${label} failed`, errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  const steps = useMemo(() => (job ? buildSteps(job) : []), [job]);
  const sortedTimeline = useMemo(
    () =>
      [...timeline].sort((a, b) => {
        const la = a.ledger ?? 0;
        const lb = b.ledger ?? 0;
        if (la !== lb) return la - lb;
        return (a.at ?? 0) - (b.at ?? 0);
      }),
    [timeline],
  );

  if (loading && !job) {
    return (
      <div>
        <a href="#/jobs" className="tl-focus text-xs font-medium text-brand-300 hover:text-brand-200">
          ← Back to jobs
        </a>
        <FullPageLoader label={`Loading job #${jobId}…`} />
      </div>
    );
  }

  if (!job) {
    return (
      <div>
        <a href="#/jobs" className="tl-focus text-xs font-medium text-brand-300 hover:text-brand-200">
          ← Back to jobs
        </a>
        <div className="mt-6">
          <EmptyState
            icon="!"
            title={`Job #${jobId} not found`}
            description={error ?? 'The backend has no job with that id.'}
            action={
              <Button variant="secondary" onClick={() => void load()}>
                Retry
              </Button>
            }
          />
        </div>
      </div>
    );
  }

  const autoReleaseAt = job.deliveredAt > 0 ? job.deliveredAt + job.challengeWindow : 0;
  const autoReleaseRemaining = Math.max(0, autoReleaseAt - now);
  const autoReleaseReady = job.state === 'Delivered' && autoReleaseAt > 0 && autoReleaseRemaining === 0;
  const deadlinePassed = job.deadline > 0 && now > job.deadline;
  const terminal = ['Released', 'Refunded', 'Resolved', 'Cancelled'].includes(job.state);
  const split = splitRefund(job.amount, bps);

  return (
    <div>
      <div className="mb-4 flex items-center justify-between gap-3">
        <a href="#/jobs" className="tl-focus text-xs font-medium text-brand-300 hover:text-brand-200">
          ← Back to jobs
        </a>
        {refreshing ? (
          <span className="flex items-center gap-1.5 text-[11px] text-slate-500">
            <Spinner className="h-3 w-3" /> refreshing
          </span>
        ) : null}
      </div>

      <PageHeader
        eyebrow={`Escrow job #${job.id}`}
        title={job.spec || `Job #${job.id}`}
        description="Follow the on-chain lifecycle, inspect indexed events and receipts, and drive the next action for the current role."
        actions={
          <>
            <Badge tone={jobStateTone(job.state)} className="px-3 py-1 text-xs">
              {stateLabel(job.state)}
            </Badge>
            <Button variant="secondary" onClick={() => void load(true)} loading={refreshing}>
              Refresh
            </Button>
          </>
        }
      />

      {error ? (
        <div className="mb-6">
          <ErrorBanner message={error} onRetry={() => void load()} />
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <h2 className="text-base font-semibold text-white">Lifecycle</h2>
            <ol className="mt-5 space-y-0">
              {steps.map((step, index) => {
                const isLast = index === steps.length - 1;
                return (
                  <li key={`${step.label}-${index}`} className="relative flex gap-3 pb-5 last:pb-0">
                    {!isLast ? (
                      <span
                        className={`absolute left-[11px] top-6 h-[calc(100%-16px)] w-px ${
                          step.reached ? 'bg-brand-400/40' : 'bg-slate-700/70'
                        }`}
                        aria-hidden="true"
                      />
                    ) : null}
                    <span
                      className={`relative z-10 mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[11px] font-bold ${
                        step.reached
                          ? 'border-brand-400/50 bg-brand-400/15 text-brand-300'
                          : 'border-slate-700 bg-surface-900 text-slate-600'
                      }`}
                    >
                      {step.reached ? '✓' : index + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className={`text-sm font-semibold ${step.reached ? 'text-slate-100' : 'text-slate-500'}`}>
                          {step.label}
                        </p>
                        {step.at ? <span className="text-[11px] text-slate-500">{formatTimestamp(step.at)}</span> : null}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                        {step.tx ? (
                          <>
                            <span>tx</span>
                            <TxLink hash={step.tx} />
                          </>
                        ) : step.hint ? (
                          <span>{step.hint}</span>
                        ) : (
                          <span>—</span>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
          </Card>

          <Card>
            <div className="mb-4 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-white">Actions</h2>
                <p className="mt-1 text-xs text-slate-500">
                  Actions are signed by the backend's configured demo role keys and settle on testnet.
                </p>
              </div>
            </div>

            {job.state === 'Created' ? (
              <div className="space-y-3">
                <p className="text-xs leading-relaxed text-slate-400">
                  The job is created but unfunded. Funding runs the buyer's on-chain policy preflight first; a paused or
                  over-cap policy rejects with a decoded error and submits no transaction.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="success"
                    loading={busy === 'Fund'}
                    disabled={busy !== null}
                    onClick={() => void runAction('Fund', () => api.fundJob(job.id), `Job #${job.id} funded`)}
                  >
                    Fund escrow
                  </Button>
                  <Button
                    variant="danger"
                    loading={busy === 'Cancel'}
                    disabled={busy !== null}
                    onClick={() => {
                      if (!window.confirm(`Cancel unfunded job #${job.id}?`)) return;
                      void runAction('Cancel', () => api.cancelJob(job.id), `Job #${job.id} cancelled`);
                    }}
                  >
                    Cancel job
                  </Button>
                  {deadlinePassed ? (
                    <Button
                      variant="secondary"
                      loading={busy === 'Expire'}
                      disabled={busy !== null}
                      onClick={() => void runAction('Expire', () => api.expireJob(job.id), `Job #${job.id} expired`)}
                    >
                      Expire
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : null}

            {job.state === 'Funded' ? (
              <div className="space-y-4">
                <div>
                  <label className="block">
                    <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                      Delivery payload
                    </span>
                    <textarea
                      value={payload}
                      onChange={(e) => setPayload(e.target.value)}
                      rows={3}
                      className="tl-focus w-full rounded-xl border border-slate-700/70 bg-surface-900/70 px-3 py-2.5 font-mono text-xs text-slate-100"
                    />
                  </label>
                  <p className="mt-1 text-[11px] text-slate-500">
                    The backend hashes this payload into the delivery hash and stores a seller-signed receipt on-chain.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="success"
                    loading={busy === 'Deliver'}
                    disabled={busy !== null || payload.trim().length === 0}
                    onClick={() =>
                      void runAction('Deliver', () => api.deliverJob(job.id, payload), `Job #${job.id} delivered`)
                    }
                  >
                    Deliver with signed receipt
                  </Button>
                  <Button
                    variant="danger"
                    loading={busy === 'Cancel'}
                    disabled={busy !== null}
                    onClick={() => {
                      if (!window.confirm(`Cancel funded job #${job.id}? This refunds the buyer on-chain.`)) return;
                      void runAction('Cancel', () => api.cancelJob(job.id), `Job #${job.id} cancelled`);
                    }}
                  >
                    Cancel job
                  </Button>
                  {deadlinePassed ? (
                    <Button
                      variant="secondary"
                      loading={busy === 'Expire'}
                      disabled={busy !== null}
                      onClick={() => void runAction('Expire', () => api.expireJob(job.id), `Job #${job.id} expired`)}
                    >
                      Expire
                    </Button>
                  ) : null}
                </div>
              </div>
            ) : null}

            {job.state === 'Delivered' ? (
              <div className="space-y-5">
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="success"
                    loading={busy === 'Approve'}
                    disabled={busy !== null}
                    onClick={() => void runAction('Approve', () => api.approveJob(job.id), `Job #${job.id} released`)}
                  >
                    Approve &amp; release
                  </Button>
                  <Button
                    variant="secondary"
                    loading={busy === 'Auto-release'}
                    disabled={busy !== null || !autoReleaseReady}
                    title={
                      autoReleaseReady
                        ? 'Challenge window elapsed — release to seller'
                        : `Challenge window ends in ${autoReleaseRemaining}s`
                    }
                    onClick={() =>
                      void runAction('Auto-release', () => api.autoReleaseJob(job.id), `Job #${job.id} auto-released`)
                    }
                  >
                    Auto-release
                  </Button>
                  <span className="text-[11px] text-slate-500">
                    {autoReleaseReady
                      ? 'Challenge window elapsed — auto-release is available.'
                      : `Auto-release unlocks in ${autoReleaseRemaining}s.`}
                  </span>
                </div>

                <div className="rounded-xl border border-danger-400/20 bg-danger-500/[0.04] p-4">
                  <label className="block">
                    <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-danger-300">
                      Dispute reason
                    </span>
                    <textarea
                      value={disputeReason}
                      onChange={(e) => setDisputeReason(e.target.value)}
                      rows={2}
                      className="tl-focus w-full rounded-xl border border-slate-700/70 bg-surface-900/70 px-3 py-2.5 text-xs text-slate-100"
                    />
                  </label>
                  <div className="mt-3">
                    <Button
                      variant="danger"
                      loading={busy === 'Dispute'}
                      disabled={busy !== null || disputeReason.trim().length === 0}
                      onClick={() =>
                        void runAction('Dispute', () => api.disputeJob(job.id, disputeReason), `Job #${job.id} disputed`)
                      }
                    >
                      Dispute delivery
                    </Button>
                  </div>
                </div>
              </div>
            ) : null}

            {job.state === 'Disputed' ? (
              <div className="space-y-4">
                <p className="text-xs leading-relaxed text-slate-400">
                  Arbiter resolves the dispute by splitting the escrowed amount. Move the slider to choose how much is
                  refunded to the buyer; the rest is paid to the seller.
                </p>
                <div>
                  <div className="mb-2 flex items-center justify-between text-xs">
                    <span className="text-slate-400">Buyer refund</span>
                    <span className="font-mono font-semibold text-white">{formatBps(bps)}</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={10000}
                    step={100}
                    value={bps}
                    onChange={(e) => setBps(Number(e.target.value))}
                    className="w-full accent-emerald-400"
                    aria-label="Buyer refund basis points"
                  />
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    {[0, 2500, 5000, 7500, 10000].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setBps(preset)}
                        className={`tl-focus rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                          bps === preset
                            ? 'border-brand-400/40 bg-brand-400/10 text-brand-200'
                            : 'border-slate-700/60 text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {formatBps(preset)}
                      </button>
                    ))}
                    <input
                      type="number"
                      min={0}
                      max={10000}
                      step={1}
                      value={bps}
                      onChange={(e) => setBps(Math.max(0, Math.min(10000, Math.round(Number(e.target.value) || 0))))}
                      className="tl-focus ml-auto w-24 rounded-lg border border-slate-700/70 bg-surface-900/70 px-2 py-1 font-mono text-xs text-slate-100"
                      aria-label="Buyer refund bps"
                    />
                  </div>
                </div>
                <dl className="grid grid-cols-2 gap-3 rounded-xl border border-slate-800/70 bg-surface-900/40 p-3 text-xs">
                  <div>
                    <dt className="text-slate-500">Buyer receives</dt>
                    <dd className="mt-1 font-mono text-sm font-semibold text-brand-300">
                      {formatAmount(split.buyerRefund, symbol)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Seller receives</dt>
                    <dd className="mt-1 font-mono text-sm font-semibold text-slate-200">
                      {formatAmount(split.sellerPayout, symbol)}
                    </dd>
                  </div>
                </dl>
                <Button
                  variant="success"
                  loading={busy === 'Resolve'}
                  disabled={busy !== null}
                  onClick={() =>
                    void runAction('Resolve', () => api.resolveJob(job.id, bps), `Job #${job.id} resolved`)
                  }
                >
                  Resolve dispute ({formatBps(bps)} refund)
                </Button>
              </div>
            ) : null}

            {terminal ? (
              <div className="space-y-3">
                <p className="text-sm text-slate-300">
                  Job #{job.id} is final: <span className="font-semibold text-white">{stateLabel(job.state)}</span>.
                </p>
                <dl className="grid gap-3 sm:grid-cols-3">
                  <KeyValue label="Seller payout" mono>
                    {job.sellerPayout !== null ? formatAmount(job.sellerPayout, symbol) : '—'}
                  </KeyValue>
                  <KeyValue label="Buyer refund" mono>
                    {job.buyerRefund !== null ? formatAmount(job.buyerRefund, symbol) : '—'}
                  </KeyValue>
                  <KeyValue label="Refund split" mono>
                    {job.buyerRefundBps > 0 ? formatBps(job.buyerRefundBps) : '—'}
                  </KeyValue>
                </dl>
                {job.disputeReason ? (
                  <p className="rounded-xl border border-slate-800/70 bg-surface-900/40 p-3 text-xs text-slate-400">
                    <span className="font-semibold text-slate-300">Dispute reason:</span> {job.disputeReason}
                  </p>
                ) : null}
              </div>
            ) : null}
          </Card>

          <Card>
            <div className="mb-4 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-white">On-chain event log</h2>
                <p className="mt-1 text-xs text-slate-500">Indexed events from the escrow contract (polled every 5s).</p>
              </div>
              <span className="font-mono text-xs text-slate-500">{sortedTimeline.length} events</span>
            </div>
            {sortedTimeline.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-700/70 p-4 text-xs text-slate-500">
                No indexed events yet. The indexer polls Soroban RPC every 5 seconds after transactions land.
              </p>
            ) : (
              <ul className="divide-y divide-slate-800/70">
                {sortedTimeline.map((event, index) => (
                  <li key={`${event.txHash ?? 'event'}-${event.kind}-${index}`} className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs text-brand-300">{event.kind}</span>
                        {event.ledger ? (
                          <span className="font-mono text-[11px] text-slate-500">ledger {event.ledger}</span>
                        ) : null}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                        <TxLink hash={event.txHash} />
                        {event.at ? <span>{formatTimestamp(event.at)}</span> : null}
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <h2 className="text-base font-semibold text-white">Job details</h2>
            <dl className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-1">
              <KeyValue label="Amount" mono>
                {formatAmount(job.amount, symbol)}
                <span className="ml-2 text-[10px] text-slate-500">({formatUnits(job.amount, 7)} base)</span>
              </KeyValue>
              <KeyValue label="Buyer">
                <AddressLink value={job.buyer} />
              </KeyValue>
              <KeyValue label="Seller">
                <AddressLink value={job.seller} />
              </KeyValue>
              <KeyValue label="Arbiter">
                <AddressLink value={job.arbiter} />
              </KeyValue>
              <KeyValue label="Token">
                <AddressLink value={job.token} contract />
              </KeyValue>
              <KeyValue label="Deadline" mono>
                {formatTimestamp(job.deadline)}
                {deadlinePassed ? <Badge tone="danger" className="ml-2">passed</Badge> : null}
              </KeyValue>
              <KeyValue label="Challenge window" mono>
                {job.challengeWindow}s
              </KeyValue>
              <KeyValue label="Spec hash">
                <span className="flex flex-wrap items-center gap-1.5 font-mono text-xs">
                  {shortKey(job.specHash, 10, 6)} <CopyButton value={job.specHash} />
                </span>
              </KeyValue>
              {job.deliveryHash ? (
                <KeyValue label="Delivery hash">
                  <span className="flex flex-wrap items-center gap-1.5 font-mono text-xs">
                    {shortKey(job.deliveryHash, 10, 6)} <CopyButton value={job.deliveryHash} />
                  </span>
                </KeyValue>
              ) : null}
              {job.receiptHash ? (
                <KeyValue label="Receipt hash">
                  <span className="flex flex-wrap items-center gap-1.5 font-mono text-xs">
                    {shortKey(job.receiptHash, 10, 6)} <CopyButton value={job.receiptHash} />
                  </span>
                </KeyValue>
              ) : null}
            </dl>
            <div className="mt-4 space-y-1.5 border-t border-slate-800/70 pt-4 text-[11px] text-slate-500">
              <p>Created {relativeTime(job.createdAt)}</p>
              {job.fundedAt ? <p>Funded {relativeTime(job.fundedAt)}</p> : null}
              {job.deliveredAt ? <p>Delivered {relativeTime(job.deliveredAt)}</p> : null}
              {job.resolvedAt ? <p>Settled {relativeTime(job.resolvedAt)}</p> : null}
            </div>
          </Card>

          <Card>
            <div className="mb-4 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-white">Receipts</h2>
                <p className="mt-1 text-xs text-slate-500">Ledger rows for this job.</p>
              </div>
              <Button
                size="sm"
                variant="secondary"
                onClick={async () => {
                  try {
                    const csv = await api.getJobReceiptsCsv(job.id);
                    downloadCsv(`job-${job.id}-receipts.csv`, csv);
                    toast.success('CSV downloaded', `job-${job.id}-receipts.csv`);
                  } catch (err) {
                    toast.error('CSV download failed', errorMessage(err));
                  }
                }}
              >
                CSV
              </Button>
            </div>
            {receipts.length === 0 ? (
              <p className="text-xs text-slate-500">No receipts recorded yet.</p>
            ) : (
              <ul className="space-y-2">
                {receipts.map((receipt) => (
                  <li key={receipt.id} className="rounded-xl border border-slate-800/70 bg-surface-900/40 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-mono text-[11px] text-slate-300" title={receipt.id}>
                        {receipt.id}
                      </span>
                      <Badge tone={receipt.verified ? 'success' : 'warning'}>
                        {receipt.verified ? 'verified' : 'unverified'}
                      </Badge>
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                      <TxLink hash={receipt.txHash} />
                      {receipt.signer ? (
                        <span className="font-mono" title={receipt.signer}>
                          signer {shortKey(receipt.signer, 5, 4)}
                        </span>
                      ) : null}
                    </div>
                    {receipt.payloadHash ? (
                      <p className="mt-1.5 truncate font-mono text-[10px] text-slate-500" title={receipt.payloadHash}>
                        payload {receipt.payloadHash}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
