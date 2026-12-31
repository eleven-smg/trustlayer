import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  api,
  ApiError,
  type AllowlistEntry,
  type Health,
  type Policy,
  type SimulateResult,
} from '../lib/api';
import {
  formatAmount,
  formatBps,
  formatTimestamp,
  formatUnits,
  parseUnits,
  relativeTime,
  shortKey,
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
  ProgressBar,
  Spinner,
  TxLink,
} from '../components/ui';

function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return `${err.code ? `${err.code}: ` : ''}${err.message}`;
  return err instanceof Error ? err.message : String(err);
}

function pct(spent: string, cap: string): number {
  try {
    const s = BigInt(spent);
    const c = BigInt(cap);
    if (c <= 0n) return 0;
    return Number((s * 10000n) / c) / 100;
  } catch {
    return 0;
  }
}

export default function Policies() {
  const toast = useToast();
  const [health, setHealth] = useState<Health | null>(null);
  const [agent, setAgent] = useState('');
  const [agentInput, setAgentInput] = useState('');
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [allowlist, setAllowlist] = useState<AllowlistEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [lastTx, setLastTx] = useState<string | null>(null);

  const [perTxInput, setPerTxInput] = useState('');
  const [dailyInput, setDailyInput] = useState('');
  const [allowlistOnly, setAllowlistOnly] = useState(false);

  const [sellerInput, setSellerInput] = useState('');
  const [simSeller, setSimSeller] = useState('');
  const [simAmount, setSimAmount] = useState('0.001');
  const [simResult, setSimResult] = useState<SimulateResult | null>(null);
  const [simBusy, setSimBusy] = useState(false);
  const [simError, setSimError] = useState<string | null>(null);

  const loadPolicy = useCallback(
    async (target: string, silent = false) => {
      if (!target) return;
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const [p, list] = await Promise.all([
          api.getPolicy(target).catch((err) => {
            if (err instanceof ApiError && err.status === 404) return null;
            throw err;
          }),
          api.getAllowlist(target).catch(() => [] as AllowlistEntry[]),
        ]);
        setPolicy(p);
        setAllowlist(list);
        setError(null);
        if (p) {
          setPerTxInput(formatUnits(p.perTxCap, 7));
          setDailyInput(formatUnits(p.dailyCap, 7));
          setAllowlistOnly(p.allowlistOnly);
        }
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const h = await api.health();
        if (cancelled) return;
        setHealth(h);
        setAgent(h.roles.buyer);
        setAgentInput(h.roles.buyer);
        setSellerInput(h.roles.seller);
        setSimSeller(h.roles.seller);
      } catch (err) {
        if (!cancelled) {
          setError(errorMessage(err));
          setLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (agent) void loadPolicy(agent);
  }, [agent, loadPolicy]);

  const symbol = health?.assetMode === 'official' ? 'USDC' : 'TUSD';
  const roles = health?.roles;

  const roleCards = useMemo(() => {
    if (!roles) return [];
    return [
      { label: 'Buyer agent', value: roles.buyer },
      { label: 'Seller', value: roles.seller },
      { label: 'Arbiter', value: roles.arbiter },
      { label: 'Policy owner', value: roles.owner },
    ];
  }, [roles]);

  const runMutation = async (label: string, fn: () => Promise<{ hash: string }>) => {
    setBusy(label);
    setNotice(null);
    try {
      const result = await fn();
      setLastTx(result.hash);
      setNotice(`${label} confirmed on testnet (tx ${shortKey(result.hash, 10, 6)}).`);
      toast.success(`${label} confirmed`, `tx ${shortKey(result.hash, 10, 6)}`);
      await loadPolicy(agent, true);
    } catch (err) {
      const message = errorMessage(err);
      setError(message);
      toast.error(`${label} failed`, message);
    } finally {
      setBusy(null);
    }
  };

  const inspect = (event: FormEvent) => {
    event.preventDefault();
    const next = agentInput.trim();
    if (!next) return;
    if (next === agent) void loadPolicy(next, true);
    else setAgent(next);
  };

  const saveCaps = (event: FormEvent) => {
    event.preventDefault();
    const perTxCap = parseUnits(perTxInput, 7);
    const dailyCap = parseUnits(dailyInput, 7);
    if (perTxCap === null || dailyCap === null) {
      toast.error('Invalid caps', 'Enter positive amounts with up to 7 decimals.');
      return;
    }
    void runMutation('Policy update', () =>
      api.putPolicy(agent, { perTxCap, dailyCap, allowlistOnly }),
    );
  };

  const togglePause = () => {
    if (!policy) return;
    void runMutation(policy.paused ? 'Unpause policy' : 'Pause policy', () =>
      api.setPolicyPaused(agent, !policy.paused),
    );
  };

  const addSeller = (event: FormEvent) => {
    event.preventDefault();
    const seller = sellerInput.trim();
    if (!seller) return;
    void runMutation('Allowlist add', async () => {
      const res = await api.setAllowlist(agent, seller, true);
      setSellerInput('');
      return res;
    });
  };

  const simulate = (event: FormEvent) => {
    event.preventDefault();
    setSimError(null);
    const amount = parseUnits(simAmount, 7);
    if (amount === null) {
      setSimError('Enter a positive amount with up to 7 decimals.');
      return;
    }
    setSimBusy(true);
    api
      .simulateSpend(agent, simSeller.trim(), amount)
      .then((result) => setSimResult(result))
      .catch((err) => {
        setSimResult(null);
        setSimError(errorMessage(err));
      })
      .finally(() => setSimBusy(false));
  };

  if (loading && !health) {
    return <FullPageLoader label="Loading policy guardrails…" />;
  }

  const spentPct = policy ? pct(policy.spentToday, policy.dailyCap) : 0;
  const projectedPct = simResult ? pct(simResult.projectedSpentToday, simResult.dailyCap) : 0;

  return (
    <div>
      <PageHeader
        eyebrow="Spend guardrails"
        title="Policies"
        description="On-chain spend rules for buyer agents: per-transaction caps, rolling daily limits, seller allowlists and a pause switch that blocks funding before any transaction is submitted."
        actions={
          <>
            <Button variant="secondary" onClick={() => void loadPolicy(agent, true)} loading={refreshing} disabled={!agent}>
              Refresh
            </Button>
          </>
        }
      />

      {error ? (
        <div className="mb-6">
          <ErrorBanner
            message={error}
            onRetry={() => {
              setError(null);
              void loadPolicy(agent);
            }}
          />
        </div>
      ) : null}

      {notice ? (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-brand-400/30 bg-brand-500/10 px-4 py-3 text-sm text-brand-200">
          <span>{notice}</span>
          {lastTx ? <TxLink hash={lastTx} /> : null}
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-white">Buyer policy</h2>
                <p className="mt-1 text-xs text-slate-500">
                  Live policy card read from the policy contract on Stellar testnet.
                </p>
              </div>
              {policy ? (
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={policy.paused ? 'danger' : 'success'}>{policy.paused ? 'Paused' : 'Active'}</Badge>
                  <Badge tone={policy.allowlistOnly ? 'info' : 'neutral'}>
                    {policy.allowlistOnly ? 'Allowlist only' : 'Open sellers'}
                  </Badge>
                </div>
              ) : null}
            </div>

            <form className="mt-5 flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={inspect}>
              <label className="min-w-0 flex-1">
                <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                  Agent address
                </span>
                <input
                  value={agentInput}
                  onChange={(e) => setAgentInput(e.target.value)}
                  placeholder="G…"
                  className="tl-focus w-full rounded-xl border border-slate-700/70 bg-surface-900/70 px-3 py-2.5 font-mono text-xs text-slate-100 placeholder:text-slate-600"
                />
              </label>
              <Button type="submit" variant="secondary" disabled={!agentInput.trim()}>
                Inspect policy
              </Button>
            </form>

            {loading ? (
              <div className="mt-6 flex items-center gap-2 text-xs text-slate-400">
                <Spinner className="h-4 w-4" /> Reading on-chain policy…
              </div>
            ) : policy ? (
              <div className="mt-6 space-y-5">
                <div className="grid gap-4 sm:grid-cols-3">
                  <div className="rounded-xl border border-slate-800/70 bg-surface-900/40 p-3">
                    <p className="text-[11px] uppercase tracking-wider text-slate-500">Per-tx cap</p>
                    <p className="mt-1 font-mono text-sm font-semibold text-white">
                      {formatAmount(policy.perTxCap, symbol)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-800/70 bg-surface-900/40 p-3">
                    <p className="text-[11px] uppercase tracking-wider text-slate-500">Daily cap</p>
                    <p className="mt-1 font-mono text-sm font-semibold text-white">
                      {formatAmount(policy.dailyCap, symbol)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-slate-800/70 bg-surface-900/40 p-3">
                    <p className="text-[11px] uppercase tracking-wider text-slate-500">Total txs</p>
                    <p className="mt-1 font-mono text-sm font-semibold text-white">{policy.totalTxs}</p>
                  </div>
                </div>

                <div>
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-slate-400">Rolling daily spend</span>
                    <span className="font-mono text-slate-300">
                      {formatAmount(policy.spentToday, symbol)} / {formatAmount(policy.dailyCap, symbol)}
                    </span>
                  </div>
                  <ProgressBar value={spentPct} max={100} tone={spentPct >= 90 ? 'danger' : spentPct >= 70 ? 'warning' : 'success'} />
                  <p className="mt-1.5 text-[11px] text-slate-500">
                    Day window started {formatTimestamp(policy.dayStart)} · total spent {formatAmount(policy.totalSpent, symbol)}
                  </p>
                </div>

                <dl className="grid gap-4 border-t border-slate-800/70 pt-4 sm:grid-cols-2">
                  <KeyValue label="Agent">
                    <AddressLink value={policy.agent} />
                  </KeyValue>
                  <KeyValue label="Owner">
                    <AddressLink value={policy.owner} />
                  </KeyValue>
                  <KeyValue label="Token">
                    <AddressLink value={policy.token} contract />
                  </KeyValue>
                  <KeyValue label="Updated">
                    <span className="text-xs text-slate-300">{relativeTime(policy.updatedAt)}</span>
                  </KeyValue>
                </dl>
              </div>
            ) : (
              <div className="mt-6">
                <EmptyState
                  icon="◇"
                  title="No policy for this agent"
                  description="Set caps below to create a policy on-chain for this buyer agent. Seed also creates the demo buyer policy."
                />
              </div>
            )}
          </Card>

          <Card>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-white">Edit caps &amp; pause</h2>
                <p className="mt-1 text-xs text-slate-500">
                  Updates are signed by the policy owner and submitted to the policy contract. Original values are restored
                  when the page reloads.
                </p>
              </div>
              {lastTx ? (
                <span className="flex items-center gap-1.5 text-[11px] text-slate-500">
                  last tx <TxLink hash={lastTx} />
                </span>
              ) : null}
            </div>

            <form className="mt-5 space-y-4" onSubmit={saveCaps}>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                    Per-transaction cap ({symbol})
                  </span>
                  <input
                    value={perTxInput}
                    onChange={(e) => setPerTxInput(e.target.value)}
                    inputMode="decimal"
                    placeholder="0.01"
                    className="tl-focus w-full rounded-xl border border-slate-700/70 bg-surface-900/70 px-3 py-2.5 font-mono text-sm text-slate-100 placeholder:text-slate-600"
                  />
                  <span className="mt-1 block text-[11px] text-slate-500">0 disables the per-tx cap.</span>
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                    Daily cap ({symbol})
                  </span>
                  <input
                    value={dailyInput}
                    onChange={(e) => setDailyInput(e.target.value)}
                    inputMode="decimal"
                    placeholder="0.05"
                    className="tl-focus w-full rounded-xl border border-slate-700/70 bg-surface-900/70 px-3 py-2.5 font-mono text-sm text-slate-100 placeholder:text-slate-600"
                  />
                  <span className="mt-1 block text-[11px] text-slate-500">0 disables the rolling daily cap.</span>
                </label>
              </div>

              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-800/70 bg-surface-900/40 p-3">
                <input
                  type="checkbox"
                  checked={allowlistOnly}
                  onChange={(e) => setAllowlistOnly(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-emerald-400"
                />
                <span>
                  <span className="block text-sm font-medium text-slate-200">Allowlist only</span>
                  <span className="mt-0.5 block text-[11px] text-slate-500">
                    When enabled, funding is rejected unless the seller is explicitly allowlisted.
                  </span>
                </span>
              </label>

              <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" variant="primary" loading={busy === 'Policy update'} disabled={busy !== null || !agent}>
                  Save policy on-chain
                </Button>
                {policy ? (
                  <Button
                    variant={policy.paused ? 'success' : 'danger'}
                    loading={busy === 'Pause policy' || busy === 'Unpause policy'}
                    disabled={busy !== null}
                    onClick={togglePause}
                  >
                    {policy.paused ? 'Unpause policy' : 'Pause policy'}
                  </Button>
                ) : null}
              </div>
              {policy ? (
                <p className="text-[11px] leading-relaxed text-slate-500">
                  While paused, the fund preflight rejects with <code className="font-mono text-slate-400">POLICY_REJECTED</code>{' '}
                  and no transaction is submitted. Unpause to fund jobs again.
                </p>
              ) : null}
            </form>
          </Card>

          <Card>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-white">Dry-run simulator</h2>
                <p className="mt-1 text-xs text-slate-500">
                  Calls <code className="font-mono text-slate-400">POST /api/policies/simulate</code>, which runs the contract&apos;s
                  dry-run <code className="font-mono text-slate-400">check_spend</code> and decodes the result.
                </p>
              </div>
            </div>

            <form className="mt-5 space-y-4" onSubmit={simulate}>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                    Seller address
                  </span>
                  <input
                    value={simSeller}
                    onChange={(e) => setSimSeller(e.target.value)}
                    placeholder="G…"
                    className="tl-focus w-full rounded-xl border border-slate-700/70 bg-surface-900/70 px-3 py-2.5 font-mono text-xs text-slate-100 placeholder:text-slate-600"
                  />
                </label>
                <label className="block">
                  <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                    Amount ({symbol})
                  </span>
                  <input
                    value={simAmount}
                    onChange={(e) => setSimAmount(e.target.value)}
                    inputMode="decimal"
                    placeholder="0.001"
                    className="tl-focus w-full rounded-xl border border-slate-700/70 bg-surface-900/70 px-3 py-2.5 font-mono text-sm text-slate-100 placeholder:text-slate-600"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] uppercase tracking-wider text-slate-500">Seller presets</span>
                {roles ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setSimSeller(roles.seller)}
                      className="tl-focus rounded-lg border border-slate-700/60 px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-brand-400/40 hover:text-brand-200"
                    >
                      Allowlisted seller
                    </button>
                    <button
                      type="button"
                      onClick={() => setSimSeller(roles.owner)}
                      className="tl-focus rounded-lg border border-slate-700/60 px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-brand-400/40 hover:text-brand-200"
                    >
                      Non-allowlisted owner
                    </button>
                    <button
                      type="button"
                      onClick={() => setSimSeller(roles.arbiter)}
                      className="tl-focus rounded-lg border border-slate-700/60 px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-brand-400/40 hover:text-brand-200"
                    >
                      Arbiter
                    </button>
                  </>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] uppercase tracking-wider text-slate-500">Amount presets</span>
                {['0.001', '0.01', '0.02', '0.1'].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setSimAmount(preset)}
                    className="tl-focus rounded-lg border border-slate-700/60 px-2.5 py-1 font-mono text-[11px] text-slate-300 transition hover:border-brand-400/40 hover:text-brand-200"
                  >
                    {preset} {symbol}
                  </button>
                ))}
                {policy ? (
                  <button
                    type="button"
                    onClick={() => {
                      const cap = BigInt(policy.perTxCap);
                      setSimAmount(formatUnits(((cap * 3n) / 2n).toString(), 7));
                    }}
                    className="tl-focus rounded-lg border border-slate-700/60 px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-brand-400/40 hover:text-brand-200"
                  >
                    1.5× per-tx cap
                  </button>
                ) : null}
              </div>

              <Button type="submit" variant="primary" loading={simBusy} disabled={!agent || !simSeller.trim()}>
                Run dry-run simulation
              </Button>
              {simError ? <ErrorBanner message={simError} /> : null}
            </form>

            {simResult ? (
              <div className="mt-5 rounded-2xl border border-slate-800/70 bg-surface-900/40 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge tone={simResult.allowed ? 'success' : 'danger'}>
                      {simResult.allowed ? 'Allowed' : 'Rejected'}
                    </Badge>
                    <span className="font-mono text-xs text-slate-300">code {simResult.code}</span>
                    <span className="font-mono text-xs text-brand-300">{simResult.name}</span>
                  </div>
                  <span className="font-mono text-[11px] text-slate-500">ledger {simResult.ledger}</span>
                </div>
                <p className="mt-3 text-sm text-slate-200">{simResult.reason}</p>

                <div className="mt-4">
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-slate-400">Projected daily usage</span>
                    <span className="font-mono text-slate-300">
                      {formatAmount(simResult.projectedSpentToday, symbol)} / {formatAmount(simResult.dailyCap, symbol)}
                    </span>
                  </div>
                  <ProgressBar
                    value={projectedPct}
                    max={100}
                    tone={simResult.allowed ? (projectedPct >= 90 ? 'danger' : projectedPct >= 70 ? 'warning' : 'success') : 'danger'}
                  />
                </div>

                <dl className="mt-4 grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <dt className="text-slate-500">Effective spent today</dt>
                    <dd className="mt-1 font-mono text-slate-200">{formatAmount(simResult.spentToday, symbol)}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Remaining daily</dt>
                    <dd className="mt-1 font-mono text-slate-200">
                      {simResult.remainingDaily === null ? 'No cap' : formatAmount(simResult.remainingDaily, symbol)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Projected remaining</dt>
                    <dd className="mt-1 font-mono text-slate-200">
                      {simResult.projectedRemainingDaily === null
                        ? 'No cap'
                        : formatAmount(simResult.projectedRemainingDaily, symbol)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Flags</dt>
                    <dd className="mt-1 flex flex-wrap gap-1.5">
                      <Badge tone={simResult.allowlisted ? 'success' : 'warning'}>
                        {simResult.allowlisted ? 'allowlisted' : 'not allowlisted'}
                      </Badge>
                      <Badge tone={simResult.paused ? 'danger' : 'success'}>{simResult.paused ? 'paused' : 'active'}</Badge>
                    </dd>
                  </div>
                </dl>
                {simResult.wouldResetDailyWindow ? (
                  <p className="mt-3 text-[11px] text-warn-300">
                    The rolling 24h window has elapsed; the projection uses a fresh daily window.
                  </p>
                ) : null}
                {simResult.policy ? (
                  <p className="mt-3 text-[11px] text-slate-500">
                    Simulated against per-tx cap {formatAmount(simResult.perTxCap, symbol)} and daily cap{' '}
                    {formatAmount(simResult.dailyCap, symbol)} (current usage{' '}
                    {formatBps(Math.round(pct(simResult.spentToday, simResult.dailyCap) * 100))}).
                  </p>
                ) : null}
              </div>
            ) : null}
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <h2 className="text-base font-semibold text-white">Allowlist editor</h2>
            <p className="mt-1 text-xs text-slate-500">
              Add or revoke sellers for buyer <AddressLink value={agent} />. Changes settle on-chain.
            </p>
            <form className="mt-4 space-y-3" onSubmit={addSeller}>
              <label className="block">
                <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                  Seller address
                </span>
                <input
                  value={sellerInput}
                  onChange={(e) => setSellerInput(e.target.value)}
                  placeholder="G…"
                  className="tl-focus w-full rounded-xl border border-slate-700/70 bg-surface-900/70 px-3 py-2.5 font-mono text-xs text-slate-100 placeholder:text-slate-600"
                />
              </label>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" variant="primary" size="sm" loading={busy === 'Allowlist add'} disabled={busy !== null || !sellerInput.trim()}>
                  Allow seller
                </Button>
                {roles ? (
                  <Button type="button" variant="secondary" size="sm" onClick={() => setSellerInput(roles.seller)}>
                    Use demo seller
                  </Button>
                ) : null}
              </div>
            </form>

            <div className="mt-5">
              <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Recorded entries ({allowlist.length})
              </p>
              {allowlist.length === 0 ? (
                <p className="rounded-xl border border-dashed border-slate-700/70 p-3 text-xs text-slate-500">
                  No allowlist changes recorded in this local projection yet. The on-chain allowlist may still contain
                  entries from earlier sessions; the simulator checks the live contract.
                </p>
              ) : (
                <ul className="space-y-2">
                  {allowlist.map((entry) => (
                    <li key={entry.seller} className="rounded-xl border border-slate-800/70 bg-surface-900/40 p-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate font-mono text-[11px] text-slate-300" title={entry.seller}>
                            {shortKey(entry.seller, 8, 6)}
                          </p>
                          <p className="mt-1 text-[10px] text-slate-500">
                            {entry.allowed ? 'Allowed' : 'Revoked'} · {relativeTime(entry.updatedAt)}
                          </p>
                        </div>
                        <CopyButton value={entry.seller} />
                      </div>
                      <div className="mt-2">
                        {entry.allowed ? (
                          <Button
                            size="sm"
                            variant="danger"
                            loading={busy === `Allowlist remove ${entry.seller}`}
                            disabled={busy !== null}
                            onClick={() =>
                              void runMutation(`Allowlist remove ${entry.seller}`, () =>
                                api.setAllowlist(agent, entry.seller, false),
                              )
                            }
                          >
                            Revoke
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="success"
                            loading={busy === `Allowlist add ${entry.seller}`}
                            disabled={busy !== null}
                            onClick={() =>
                              void runMutation(`Allowlist add ${entry.seller}`, () =>
                                api.setAllowlist(agent, entry.seller, true),
                              )
                            }
                          >
                            Allow again
                          </Button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Card>

          <Card>
            <h2 className="text-base font-semibold text-white">Demo accounts</h2>
            <p className="mt-1 text-xs text-slate-500">Configured testnet roles for this backend.</p>
            <ul className="mt-4 space-y-3">
              {roleCards.map((role) => (
                <li key={role.label} className="rounded-xl border border-slate-800/70 bg-surface-900/40 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{role.label}</span>
                    {role.value === agent ? <Badge tone="info">inspected</Badge> : null}
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2">
                    <AddressLink value={role.value} />
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setAgentInput(role.value);
                        if (role.value === agent) void loadPolicy(role.value, true);
                        else setAgent(role.value);
                      }}
                    >
                      Inspect
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </Card>

          <Card>
            <h2 className="text-base font-semibold text-white">How funding checks work</h2>
            <ol className="mt-3 space-y-2 text-xs leading-relaxed text-slate-400">
              <li>
                <span className="font-semibold text-slate-200">1.</span> The backend runs a read-only dry-run of{' '}
                <code className="font-mono text-slate-300">check_spend</code> before submitting anything.
              </li>
              <li>
                <span className="font-semibold text-slate-200">2.</span> A rejection (code 2 paused, 3 invalid amount,
                4 per-tx cap, 5 seller not allowlisted, 6 daily cap) returns HTTP 422 <code className="font-mono text-slate-300">POLICY_REJECTED</code>{' '}
                with no transaction.
              </li>
              <li>
                <span className="font-semibold text-slate-200">3.</span> Allowed spends submit the real fund transaction; the
                policy is enforced by this preflight against the live on-chain policy before funding.
              </li>
            </ol>
          </Card>
        </div>
      </div>
    </div>
  );
}
