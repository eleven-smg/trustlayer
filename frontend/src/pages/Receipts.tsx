import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError, type Health, type Receipt } from '../lib/api';
import {
  formatAmount,
  formatTimestamp,
  formatUnits,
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
  StatCard,
  TxLink,
} from '../components/ui';

type Filter = 'all' | 'escrow' | 'x402';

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

function sumBaseUnits(receipts: Receipt[]): string {
  let total = 0n;
  for (const receipt of receipts) {
    try {
      total += BigInt(receipt.amount);
    } catch {
      // ignore malformed legacy amounts; receipts are still listed
    }
  }
  return total.toString();
}

function prettyJson(receipt: Receipt): string {
  if (!receipt.receiptJson) return receipt.canonical ?? 'No stored receipt JSON for this row.';
  try {
    return JSON.stringify(JSON.parse(receipt.receiptJson), null, 2);
  } catch {
    return receipt.receiptJson;
  }
}

export default function Receipts() {
  const toast = useToast();
  const [health, setHealth] = useState<Health | null>(null);
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Receipt | null>(null);
  const [exporting, setExporting] = useState(false);

  const load = useCallback(
    async (nextFilter: Filter, silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const kind = nextFilter === 'all' ? undefined : nextFilter;
        const [h, rows] = await Promise.all([api.health().catch(() => null), api.listReceipts(kind)]);
        setHealth(h);
        setReceipts(rows);
        setError(null);
        setSelected((current) => (current && !rows.some((r) => r.id === current.id) ? null : current));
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
    void load(filter);
  }, [filter, load]);

  const symbol = health?.assetMode === 'official' ? 'USDC' : 'TUSD';

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return receipts;
    return receipts.filter((r) => {
      const haystack = [
        r.id,
        r.kind,
        r.jobId !== null ? `job ${r.jobId}` : '',
        r.resource ?? '',
        r.payer,
        r.payee,
        r.txHash ?? '',
        r.receiptHash,
        r.payloadHash ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [receipts, search]);

  const summary = useMemo(() => {
    const escrow = filtered.filter((r) => r.kind === 'escrow');
    const x402 = filtered.filter((r) => r.kind === 'x402');
    return {
      total: filtered.length,
      verified: filtered.filter((r) => r.verified).length,
      escrowCount: escrow.length,
      x402Count: x402.length,
      escrowVolume: sumBaseUnits(escrow),
      x402Volume: sumBaseUnits(x402),
    };
  }, [filtered]);

  const download = async () => {
    setExporting(true);
    try {
      const kind = filter === 'all' ? undefined : filter;
      const csv = await api.getReceiptsCsv(kind);
      const filename = `trustlayer-receipts${kind ? `-${kind}` : ''}.csv`;
      downloadCsv(filename, csv);
      toast.success('CSV downloaded', filename);
    } catch (err) {
      toast.error('CSV download failed', errorMessage(err));
    } finally {
      setExporting(false);
    }
  };

  if (loading && receipts.length === 0 && !health) return <FullPageLoader label="Loading receipts ledger…" />;

  return (
    <div>
      <PageHeader
        eyebrow="Accounting"
        title="Receipts ledger"
        description="Every escrow delivery receipt and x402 payment proof with signatures, hashes, tx links and RFC 4180 CSV export."
        actions={
          <>
            <Button variant="secondary" onClick={() => void load(filter, true)} loading={refreshing}>
              Refresh
            </Button>
            <Button variant="primary" onClick={() => void download()} loading={exporting}>
              Download CSV
            </Button>
          </>
        }
      />

      {error ? (
        <div className="mb-6">
          <ErrorBanner message={error} onRetry={() => void load(filter)} />
        </div>
      ) : null}

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Receipts summary">
        <StatCard
          label="Receipts shown"
          value={summary.total}
          hint={`${summary.verified} verified · ${summary.total - summary.verified} unverified`}
          tone={summary.total > 0 && summary.verified === summary.total ? 'success' : 'info'}
          icon={<span className="font-mono text-xs">R</span>}
        />
        <StatCard
          label="Escrow receipts"
          value={summary.escrowCount}
          hint={`${formatAmount(summary.escrowVolume, symbol)} settled volume`}
          tone="info"
          icon={<span className="font-mono text-xs">E</span>}
        />
        <StatCard
          label="x402 payments"
          value={summary.x402Count}
          hint={`${formatAmount(summary.x402Volume, symbol)} paid calls`}
          tone="accent"
          icon={<span className="font-mono text-xs">x</span>}
        />
        <StatCard
          label="Asset"
          value={symbol}
          hint={health?.assetMode === 'official' ? 'Official USDC mode' : 'Demo test token (TUSD)'}
          tone="warning"
          icon={<span className="font-mono text-xs">$</span>}
        />
      </section>

      <Card className="mt-8">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Receipt kind filter">
            {(['all', 'escrow', 'x402'] as const).map((item) => (
              <button
                key={item}
                type="button"
                role="tab"
                aria-selected={filter === item}
                onClick={() => setFilter(item)}
                className={`tl-focus rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                  filter === item
                    ? 'border-brand-400/40 bg-brand-400/10 text-brand-200'
                    : 'border-slate-700/60 text-slate-400 hover:text-slate-200'
                }`}
              >
                {item === 'all' ? 'All receipts' : item === 'escrow' ? 'Escrow' : 'x402'}
              </button>
            ))}
          </div>
          <label className="min-w-0 flex-1 lg:max-w-sm">
            <span className="sr-only">Search receipts</span>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search id, job, payer, tx, hash…"
              className="tl-focus w-full rounded-xl border border-slate-700/70 bg-surface-900/70 px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-600"
            />
          </label>
        </div>

        <div className="mt-5">
          {filtered.length === 0 ? (
            <EmptyState
              icon="◇"
              title={receipts.length === 0 ? 'No receipts yet' : 'No receipts match this filter'}
              description={
                receipts.length === 0
                  ? 'Deliver an escrow job or complete an x402 paid call to create signed receipts.'
                  : 'Clear the search text or switch the kind filter to see other ledger rows.'
              }
              action={
                receipts.length > 0 ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setSearch('');
                      setFilter('all');
                    }}
                  >
                    Reset filters
                  </Button>
                ) : (
                  <a
                    href="#/jobs"
                    className="tl-focus inline-flex h-9 items-center rounded-lg border border-brand-400/40 bg-brand-500/90 px-3.5 text-xs font-semibold text-surface-950 transition hover:bg-brand-400"
                  >
                    Open jobs
                  </a>
                )
              }
            />
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-800/70">
              <table className="min-w-full text-left text-xs">
                <thead className="bg-surface-900/60 text-[11px] uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-3 py-2.5 font-medium">Kind</th>
                    <th className="px-3 py-2.5 font-medium">Receipt</th>
                    <th className="px-3 py-2.5 font-medium">Job / resource</th>
                    <th className="px-3 py-2.5 font-medium">Payer → payee</th>
                    <th className="px-3 py-2.5 text-right font-medium">Amount</th>
                    <th className="px-3 py-2.5 font-medium">Status</th>
                    <th className="px-3 py-2.5 font-medium">Tx</th>
                    <th className="px-3 py-2.5 font-medium">When</th>
                    <th className="px-3 py-2.5 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {filtered.map((receipt) => (
                    <tr key={receipt.id} className="align-top hover:bg-surface-900/30">
                      <td className="px-3 py-3">
                        <Badge tone={receipt.kind === 'x402' ? 'accent' : 'info'}>{receipt.kind}</Badge>
                      </td>
                      <td className="px-3 py-3">
                        <p className="max-w-[180px] truncate font-mono text-[11px] text-slate-200" title={receipt.id}>
                          {receipt.id}
                        </p>
                        <p className="mt-1 max-w-[180px] truncate font-mono text-[10px] text-slate-500" title={receipt.receiptHash}>
                          hash {shortKey(receipt.receiptHash, 8, 6)}
                        </p>
                      </td>
                      <td className="px-3 py-3">
                        {receipt.jobId !== null ? (
                          <a
                            href={`#/jobs/${receipt.jobId}`}
                            className="tl-focus font-mono text-[11px] font-medium text-brand-300 hover:text-brand-200"
                          >
                            job #{receipt.jobId}
                          </a>
                        ) : (
                          <span className="block max-w-[180px] truncate font-mono text-[11px] text-slate-300" title={receipt.resource ?? ''}>
                            {receipt.resource ?? '—'}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex flex-col gap-0.5 font-mono text-[10px] text-slate-400">
                          <span title={receipt.payer}>{shortKey(receipt.payer, 5, 4)}</span>
                          <span className="text-slate-600">↓</span>
                          <span title={receipt.payee}>{shortKey(receipt.payee, 5, 4)}</span>
                        </div>
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-[11px] text-slate-200">
                        {formatAmount(receipt.amount, symbol)}
                      </td>
                      <td className="px-3 py-3">
                        <Badge tone={receipt.verified ? 'success' : 'warning'}>
                          {receipt.verified ? 'verified' : 'unverified'}
                        </Badge>
                      </td>
                      <td className="px-3 py-3">
                        <TxLink hash={receipt.txHash} />
                      </td>
                      <td className="px-3 py-3 text-[11px] text-slate-500" title={formatTimestamp(receipt.createdAt)}>
                        {relativeTime(receipt.createdAt)}
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex justify-end gap-1.5">
                          <Button size="sm" variant="secondary" onClick={() => setSelected(receipt)}>
                            View
                          </Button>
                          {receipt.kind === 'escrow' && receipt.jobId !== null ? (
                            <a
                              href={`#/verify/job/${receipt.jobId}`}
                              className="tl-focus inline-flex h-8 items-center rounded-lg border border-slate-700/70 px-2.5 text-[11px] font-medium text-slate-300 transition hover:border-brand-400/40 hover:text-brand-200"
                            >
                              Verify
                            </a>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Card>

      {selected ? (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-surface-950/80 p-4 backdrop-blur-sm sm:p-8"
          role="dialog"
          aria-modal="true"
          aria-label={`Receipt ${selected.id}`}
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelected(null);
          }}
        >
          <Card className="w-full max-w-3xl">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={selected.kind === 'x402' ? 'accent' : 'info'}>{selected.kind}</Badge>
                  <Badge tone={selected.verified ? 'success' : 'warning'}>
                    {selected.verified ? 'verified' : 'unverified'}
                  </Badge>
                </div>
                <h2 className="mt-2 break-all font-mono text-sm font-semibold text-white">{selected.id}</h2>
                <p className="mt-1 text-[11px] text-slate-500">Created {formatTimestamp(selected.createdAt)}</p>
              </div>
              <Button variant="secondary" size="sm" onClick={() => setSelected(null)}>
                Close
              </Button>
            </div>

            <dl className="mt-5 grid gap-4 sm:grid-cols-2">
              <KeyValue label="Amount" mono>
                {formatAmount(selected.amount, symbol)}{' '}
                <span className="text-[10px] text-slate-500">({formatUnits(selected.amount, 7)} base)</span>
              </KeyValue>
              <KeyValue label="Kind / reference" mono>
                {selected.kind}
                {selected.jobId !== null ? ` · job #${selected.jobId}` : selected.resource ? ` · ${selected.resource}` : ''}
              </KeyValue>
              <KeyValue label="Payer">
                <AddressLink value={selected.payer} />
              </KeyValue>
              <KeyValue label="Payee">
                <AddressLink value={selected.payee} />
              </KeyValue>
              <KeyValue label="Token">
                <AddressLink value={selected.token} contract />
              </KeyValue>
              <KeyValue label="Signer">
                {selected.signer ? <AddressLink value={selected.signer} /> : <span className="text-slate-500">—</span>}
              </KeyValue>
              <KeyValue label="Receipt hash">
                <span className="flex flex-wrap items-center gap-1.5 break-all font-mono text-[11px]">
                  {selected.receiptHash} <CopyButton value={selected.receiptHash} />
                </span>
              </KeyValue>
              <KeyValue label="Payload hash">
                {selected.payloadHash ? (
                  <span className="flex flex-wrap items-center gap-1.5 break-all font-mono text-[11px]">
                    {selected.payloadHash} <CopyButton value={selected.payloadHash} />
                  </span>
                ) : (
                  <span className="text-slate-500">—</span>
                )}
              </KeyValue>
              <KeyValue label="Transaction">
                {selected.txHash ? <TxLink hash={selected.txHash} /> : <span className="text-slate-500">—</span>}
              </KeyValue>
              <KeyValue label="Signature">
                {selected.signature ? (
                  <span className="flex flex-wrap items-center gap-1.5 break-all font-mono text-[10px]">
                    {selected.signature} <CopyButton value={selected.signature} />
                  </span>
                ) : (
                  <span className="text-slate-500">—</span>
                )}
              </KeyValue>
            </dl>

            <div className="mt-5">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">Stored receipt JSON</h3>
                <CopyButton value={prettyJson(selected)} label="Copy JSON" />
              </div>
              <pre className="max-h-80 overflow-auto rounded-xl border border-slate-800/70 bg-surface-950/70 p-3 font-mono text-[11px] leading-relaxed text-slate-300">
                {prettyJson(selected)}
              </pre>
            </div>

            {selected.kind === 'escrow' && selected.jobId !== null ? (
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand-400/25 bg-brand-500/5 p-3">
                <p className="text-xs text-slate-400">
                  Check signature, payload hash and on-chain binding for job #{selected.jobId}.
                </p>
                <a
                  href={`#/verify/job/${selected.jobId}`}
                  onClick={() => setSelected(null)}
                  className="tl-focus inline-flex h-9 items-center rounded-lg border border-brand-400/40 bg-brand-500/90 px-3.5 text-xs font-semibold text-surface-950 transition hover:bg-brand-400"
                >
                  Verify delivery →
                </a>
              </div>
            ) : null}
          </Card>
        </div>
      ) : null}
    </div>
  );
}
