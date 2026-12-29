import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  api,
  ApiError,
  type Health,
  type VerifyResponse,
  type X402Challenge,
  type X402Payment,
} from '../lib/api';
import { formatAmount, formatTimestamp, shortKey, type Tone } from '../lib/format';
import { useToast } from '../lib/toast';
import {
  AddressLink,
  Badge,
  Button,
  Card,
  CopyButton,
  ErrorBanner,
  KeyValue,
  PageHeader,
  TxLink,
} from '../components/ui';

function errorMessage(err: unknown): string {
  if (err instanceof ApiError) return `${err.code ? `${err.code}: ` : ''}${err.message}`;
  return err instanceof Error ? err.message : String(err);
}

function pretty(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

type PayResult = Awaited<ReturnType<typeof api.payX402>>;

function CheckRow({ label, value, detail }: { label: string; value: boolean | null; detail?: string }) {
  const tone: Tone = value === null ? 'neutral' : value ? 'success' : 'danger';
  const labelText = value === null ? 'Not checked' : value ? 'Pass' : 'Fail';
  return (
    <li className="flex items-start justify-between gap-3 rounded-xl border border-slate-800/70 bg-surface-900/40 px-3 py-2.5">
      <div className="min-w-0">
        <p className="text-xs font-medium text-slate-200">{label}</p>
        {detail ? <p className="mt-0.5 break-all font-mono text-[10px] text-slate-500">{detail}</p> : null}
      </div>
      <Badge tone={tone}>{labelText}</Badge>
    </li>
  );
}

export default function Verify({ initialJobId }: { initialJobId?: number }) {
  const toast = useToast();
  const [health, setHealth] = useState<Health | null>(null);

  // Delivery verifier state
  const [jobInput, setJobInput] = useState(initialJobId ? String(initialJobId) : '');
  const [payload, setPayload] = useState('');
  const [deliveryHash, setDeliveryHash] = useState('');
  const [receiptJson, setReceiptJson] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [loadingDeliverable, setLoadingDeliverable] = useState(false);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [deliverableError, setDeliverableError] = useState<string | null>(null);
  const [result, setResult] = useState<VerifyResponse | null>(null);
  const [loadedJobId, setLoadedJobId] = useState<number | null>(null);

  // x402 playground state
  const [symbol, setSymbol] = useState('BTC');
  const [challenge, setChallenge] = useState<X402Challenge | null>(null);
  const [rawHeader, setRawHeader] = useState<string | null>(null);
  const [challengeSymbol, setChallengeSymbol] = useState('BTC');
  const [x402Busy, setX402Busy] = useState<string | null>(null);
  const [x402Error, setX402Error] = useState<string | null>(null);
  const [payment, setPayment] = useState<X402Payment | null>(null);
  const [transferTx, setTransferTx] = useState<string | null>(null);
  const [payResult, setPayResult] = useState<PayResult | null>(null);
  const [replayResult, setReplayResult] = useState<string | null>(null);

  useEffect(() => {
    api
      .health()
      .then(setHealth)
      .catch(() => setHealth(null));
  }, []);

  const runVerify = useCallback(
    async (input: { jobId?: number; payload?: string; deliveryHash?: string; receiptJson?: string }) => {
      setVerifying(true);
      setVerifyError(null);
      try {
        const parsedJob = input.jobId ?? (/^\d+$/.test(jobInput.trim()) ? Number(jobInput.trim()) : undefined);
        const response = await api.verifyDelivery({
          ...(parsedJob && parsedJob > 0 ? { jobId: parsedJob } : {}),
          ...(input.payload !== undefined && input.payload !== '' ? { payload: input.payload } : {}),
          ...(input.deliveryHash !== undefined && input.deliveryHash.trim() !== ''
            ? { deliveryHash: input.deliveryHash.trim() }
            : {}),
          ...(input.receiptJson !== undefined && input.receiptJson.trim() !== ''
            ? { receiptJson: input.receiptJson }
            : {}),
        });
        setResult(response);
      } catch (err) {
        setResult(null);
        setVerifyError(errorMessage(err));
      } finally {
        setVerifying(false);
      }
    },
    [jobInput],
  );

  const loadDeliverable = useCallback(
    async (id: number, autoVerify = true) => {
      setLoadingDeliverable(true);
      setDeliverableError(null);
      try {
        const response = await api.getJobDeliverable(id);
        const d = response.deliverable;
        const json = pretty(d.receipt);
        setLoadedJobId(id);
        setPayload(d.payload);
        setDeliveryHash(d.deliveryHash);
        setReceiptJson(json);
        if (autoVerify) await runVerify({ jobId: id, payload: d.payload, deliveryHash: d.deliveryHash, receiptJson: json });
      } catch (err) {
        setDeliverableError(errorMessage(err));
      } finally {
        setLoadingDeliverable(false);
      }
    },
    [runVerify],
  );

  useEffect(() => {
    if (initialJobId && initialJobId > 0) {
      setJobInput(String(initialJobId));
      void loadDeliverable(initialJobId, true);
    }
    // Only auto-load once for the route-provided job id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialJobId]);

  const onLoadClick = (event: FormEvent) => {
    event.preventDefault();
    const id = Number(jobInput.trim());
    if (!Number.isInteger(id) || id <= 0) {
      setDeliverableError('Enter a positive job number.');
      return;
    }
    void loadDeliverable(id, true);
  };

  const onSubmitVerify = (event: FormEvent) => {
    event.preventDefault();
    if (!receiptJson.trim()) {
      setVerifyError('Paste a receipt JSON document or load a job deliverable first.');
      return;
    }
    void runVerify({ payload: payload || undefined, deliveryHash: deliveryHash || undefined, receiptJson });
  };

  const clearVerify = () => {
    setPayload('');
    setDeliveryHash('');
    setReceiptJson('');
    setResult(null);
    setVerifyError(null);
    setDeliverableError(null);
    setLoadedJobId(null);
  };

  const requestChallenge = async () => {
    setX402Busy('challenge');
    setX402Error(null);
    setReplayResult(null);
    setPayResult(null);
    setPayment(null);
    setTransferTx(null);
    try {
      const { challenge: fresh, rawHeader: header } = await api.requestX402(symbol.trim() || 'BTC');
      setChallenge(fresh);
      setRawHeader(header);
      setChallengeSymbol(symbol.trim() || 'BTC');
      toast.success('402 challenge received', `nonce ${shortKey(fresh.nonce, 8, 6)}`);
    } catch (err) {
      setChallenge(null);
      setRawHeader(null);
      setX402Error(errorMessage(err));
    } finally {
      setX402Busy(null);
    }
  };

  const payChallenge = async () => {
    if (!challenge) return;
    setX402Busy('pay');
    setX402Error(null);
    setReplayResult(null);
    try {
      const demo = await api.demoPayX402(challenge.nonce);
      setPayment(demo.payment);
      setTransferTx(demo.txHash);
      const paid = await api.payX402(demo.payment, challengeSymbol);
      setPayResult(paid);
      toast.success('x402 payment accepted', `tx ${shortKey(demo.txHash, 10, 6)}`);
    } catch (err) {
      setX402Error(errorMessage(err));
    } finally {
      setX402Busy(null);
    }
  };

  const replayPayment = async () => {
    if (!payment) return;
    setX402Busy('replay');
    setX402Error(null);
    setReplayResult(null);
    try {
      await api.payX402(payment, challengeSymbol);
      setReplayResult('Unexpected: replay was accepted instead of returning 409.');
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setReplayResult(`Rejected with HTTP 409 ${err.code ?? ''}: ${err.message}`);
        toast.success('Replay guard held', `HTTP 409 ${err.code ?? ''}`);
      } else {
        setReplayResult(`Replay request failed: ${errorMessage(err)}`);
      }
    } finally {
      setX402Busy(null);
    }
  };

  const symbolLabel = health?.assetMode === 'official' ? 'USDC' : 'TUSD';
  const demoMode = health?.assetMode === 'demo';

  return (
    <div>
      <PageHeader
        eyebrow="Proofs & playground"
        title="Verify delivery"
        description="Independently check a seller-signed delivery receipt against its payload and the live on-chain escrow job, then run the x402 challenge → pay → data → replay flow."
      />

      <div className="grid gap-6 xl:grid-cols-2">
        <div className="space-y-6">
          <Card>
            <h2 className="text-base font-semibold text-white">Load a delivered job</h2>
            <p className="mt-1 text-xs text-slate-500">
              Fetches the stored payload, delivery hash and seller-signed receipt for a job, then runs the verifier.
            </p>
            <form className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-end" onSubmit={onLoadClick}>
              <label className="min-w-0 flex-1">
                <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">Job number</span>
                <input
                  value={jobInput}
                  onChange={(e) => setJobInput(e.target.value)}
                  inputMode="numeric"
                  placeholder="e.g. 13"
                  aria-label="Job number"
                  className="tl-focus w-full rounded-xl border border-slate-700/70 bg-surface-900/70 px-3 py-2.5 font-mono text-sm text-slate-100 placeholder:text-slate-600"
                />
              </label>
              <Button type="submit" variant="primary" loading={loadingDeliverable} disabled={!jobInput.trim()}>
                Load deliverable &amp; verify
              </Button>
            </form>
            {deliverableError ? (
              <div className="mt-4">
                <ErrorBanner message={deliverableError} />
              </div>
            ) : null}
            {loadedJobId ? (
              <p className="mt-3 text-[11px] text-slate-500">
                Loaded job #{loadedJobId}. You can edit the fields below to test tampering before verifying again.
              </p>
            ) : null}
          </Card>

          <Card>
            <h2 className="text-base font-semibold text-white">Paste a payload &amp; receipt</h2>
            <p className="mt-1 text-xs text-slate-500">
              The verifier checks structure, signer identity, the ed25519 signature, the payload hash and on-chain binding
              (delivery hash, receipt hash, parties, amount, spec and delivery time).
            </p>
            <form className="mt-5 space-y-4" onSubmit={onSubmitVerify}>
              <label className="block">
                <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">Payload (optional)</span>
                <textarea
                  value={payload}
                  onChange={(e) => setPayload(e.target.value)}
                  rows={3}
                  aria-label="Payload"
                  placeholder="Raw delivered payload; sha256(payload) must equal receipt.delivery_hash"
                  className="tl-focus w-full rounded-xl border border-slate-700/70 bg-surface-900/70 px-3 py-2.5 font-mono text-xs text-slate-100 placeholder:text-slate-600"
                />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">
                  Delivery hash (optional)
                </span>
                <input
                  value={deliveryHash}
                  onChange={(e) => setDeliveryHash(e.target.value)}
                  aria-label="Delivery hash"
                  placeholder="64 hex characters"
                  className="tl-focus w-full rounded-xl border border-slate-700/70 bg-surface-900/70 px-3 py-2.5 font-mono text-xs text-slate-100 placeholder:text-slate-600"
                />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">Receipt JSON</span>
                <textarea
                  value={receiptJson}
                  onChange={(e) => setReceiptJson(e.target.value)}
                  rows={9}
                  aria-label="Receipt JSON"
                  placeholder='{"v":1,"network":"testnet","job_id":13,...,"signature":"...","signer":"G..."}'
                  className="tl-focus w-full rounded-xl border border-slate-700/70 bg-surface-900/70 px-3 py-2.5 font-mono text-[11px] text-slate-100 placeholder:text-slate-600"
                />
              </label>
              <div className="flex flex-wrap gap-2">
                <Button type="submit" variant="primary" loading={verifying} disabled={verifying || !receiptJson.trim()}>
                  Verify receipt
                </Button>
                <Button type="button" variant="secondary" onClick={clearVerify} disabled={verifying}>
                  Clear
                </Button>
              </div>
            </form>
            {verifyError ? (
              <div className="mt-4">
                <ErrorBanner message={verifyError} />
              </div>
            ) : null}
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-white">Verification result</h2>
                <p className="mt-1 text-xs text-slate-500">
                  Granular checks returned by <code className="font-mono text-slate-400">POST /api/verify</code>.
                </p>
              </div>
              {result ? <Badge tone={result.valid ? 'success' : 'danger'}>{result.valid ? 'Valid receipt' : 'Invalid receipt'}</Badge> : null}
            </div>

            {!result && !verifying ? (
              <p className="mt-5 rounded-xl border border-dashed border-slate-700/70 p-4 text-xs text-slate-500">
                No verification yet. Load a delivered job or paste a receipt and payload, then click Verify receipt.
              </p>
            ) : null}

            {verifying ? (
              <p className="mt-5 flex items-center gap-2 text-xs text-slate-400">
                <span className="h-3 w-3 animate-spin rounded-full border-2 border-brand-400/40 border-t-brand-300" />
                Checking hashes, signature and on-chain job binding…
              </p>
            ) : null}

            {result ? (
              <div className="mt-5 space-y-5">
                <ul className="grid gap-2 sm:grid-cols-2">
                  <CheckRow label="Receipt structure" value={result.checks.structureValid} />
                  <CheckRow label="Signer matches seller" value={result.checks.signerIsSeller} />
                  <CheckRow label="Ed25519 signature" value={result.checks.signatureValid} />
                  <CheckRow
                    label="Payload hash matches receipt"
                    value={result.checks.payloadHashMatch}
                    detail={
                      result.checks.payloadHashMatch === null
                        ? 'No payload supplied'
                        : result.computedPayloadHash ?? undefined
                    }
                  />
                  <CheckRow label="On-chain job found" value={result.checks.onChainJobFound} />
                  <CheckRow label="Delivery hash matches on-chain" value={result.checks.onChainDeliveryHashMatch} />
                  <CheckRow label="Receipt hash matches on-chain" value={result.checks.onChainReceiptHashMatch} />
                  <CheckRow label="Parties / amount / spec match job" value={result.checks.jobBindingMatch} />
                  <CheckRow label="Delivered-at plausible" value={result.checks.deliveredAtPlausible} />
                  <CheckRow label="Provided delivery hash matches" value={result.checks.providedDeliveryHashMatch} />
                </ul>

                {result.errors.length > 0 ? (
                  <div className="rounded-2xl border border-danger-400/30 bg-danger-500/10 p-3">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-danger-300">Errors</p>
                    <ul className="mt-2 space-y-1 text-xs text-danger-200">
                      {result.errors.map((item, index) => (
                        <li key={`${item}-${index}`}>• {item}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                <dl className="grid gap-3 sm:grid-cols-2">
                  <KeyValue label="Job id" mono>
                    {result.jobId ?? '—'}
                  </KeyValue>
                  <KeyValue label="Computed payload hash" mono>
                    <span className="flex flex-wrap items-center gap-1.5 break-all text-[11px]">
                      {result.computedPayloadHash ?? '—'}
                      {result.computedPayloadHash ? <CopyButton value={result.computedPayloadHash} /> : null}
                    </span>
                  </KeyValue>
                  <KeyValue label="Computed receipt hash" mono>
                    <span className="flex flex-wrap items-center gap-1.5 break-all text-[11px]">
                      {result.computedReceiptHash ?? '—'}
                      {result.computedReceiptHash ? <CopyButton value={result.computedReceiptHash} /> : null}
                    </span>
                  </KeyValue>
                  <KeyValue label="Receipt signer">
                    {result.receipt?.signer ? <AddressLink value={result.receipt.signer} /> : '—'}
                  </KeyValue>
                </dl>

                {result.onChain ? (
                  <div className="rounded-2xl border border-slate-800/70 bg-surface-900/40 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">On-chain job snapshot</h3>
                      {result.jobId ? (
                        <a
                          href={`#/jobs/${result.jobId}`}
                          className="tl-focus text-xs font-medium text-brand-300 hover:text-brand-200"
                        >
                          Open job #{result.jobId} →
                        </a>
                      ) : null}
                    </div>
                    <dl className="mt-3 grid gap-3 sm:grid-cols-2">
                      <KeyValue label="State" mono>
                        {result.onChain.state}
                      </KeyValue>
                      <KeyValue label="Amount" mono>
                        {formatAmount(result.onChain.amount, symbolLabel)}
                      </KeyValue>
                      <KeyValue label="Buyer">
                        <AddressLink value={result.onChain.buyer} />
                      </KeyValue>
                      <KeyValue label="Seller">
                        <AddressLink value={result.onChain.seller} />
                      </KeyValue>
                      <KeyValue label="On-chain delivery hash" mono>
                        <span className="break-all text-[10px]">{result.onChain.deliveryHash ?? '—'}</span>
                      </KeyValue>
                      <KeyValue label="On-chain receipt hash" mono>
                        <span className="break-all text-[10px]">{result.onChain.receiptHash ?? '—'}</span>
                      </KeyValue>
                    </dl>
                  </div>
                ) : result.onChainError ? (
                  <ErrorBanner message={result.onChainError} />
                ) : null}

                {result.canonical ? (
                  <div>
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">Canonical signed body</h3>
                      <CopyButton value={result.canonical} label="Copy canonical" />
                    </div>
                    <pre className="max-h-48 overflow-auto rounded-xl border border-slate-800/70 bg-surface-950/70 p-3 font-mono text-[10px] leading-relaxed text-slate-300">
                      {result.canonical}
                    </pre>
                  </div>
                ) : null}
              </div>
            ) : null}
          </Card>
        </div>
      </div>

      <div className="mt-8">
        <Card>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-white">x402 playground</h2>
              <p className="mt-1 max-w-3xl text-xs leading-relaxed text-slate-500">
                Run a real paid API call on Stellar testnet: request a 402 challenge, let the configured demo buyer send the
                SEP-41 transfer, retry with <code className="font-mono text-slate-400">X-PAYMENT</code> to get data plus a
                seller-signed receipt, then replay the same payment to prove the 409 replay guard.
              </p>
            </div>
            <Badge tone={demoMode ? 'info' : 'warning'}>{demoMode ? 'Demo asset mode' : 'Official asset mode'}</Badge>
          </div>

          <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:items-end">
            <label className="block sm:w-48">
              <span className="mb-1.5 block text-xs font-medium uppercase tracking-wider text-slate-400">Symbol</span>
              <input
                value={symbol}
                onChange={(e) => setSymbol(e.target.value)}
                aria-label="x402 symbol"
                placeholder="BTC"
                className="tl-focus w-full rounded-xl border border-slate-700/70 bg-surface-900/70 px-3 py-2.5 font-mono text-sm text-slate-100 placeholder:text-slate-600"
              />
            </label>
            <div className="flex flex-wrap gap-1.5">
              {['BTC', 'ETH', 'SOL'].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setSymbol(preset)}
                  className="tl-focus rounded-lg border border-slate-700/60 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 transition hover:border-brand-400/40 hover:text-brand-200"
                >
                  {preset}
                </button>
              ))}
            </div>
            <Button
              variant="primary"
              loading={x402Busy === 'challenge'}
              disabled={x402Busy !== null}
              onClick={() => void requestChallenge()}
            >
              Request 402 challenge
            </Button>
            <Button
              variant="success"
              loading={x402Busy === 'pay'}
              disabled={!challenge || x402Busy !== null || Boolean(payResult) || !demoMode}
              title={
                !demoMode
                  ? 'Demo pay helper only works in demo asset mode'
                  : payResult
                    ? 'Challenge already consumed'
                    : undefined
              }
              onClick={() => void payChallenge()}
            >
              Pay with demo buyer &amp; fetch data
            </Button>
            <Button
              variant="secondary"
              loading={x402Busy === 'replay'}
              disabled={!payment || x402Busy !== null}
              onClick={() => void replayPayment()}
            >
              Replay payment (expect 409)
            </Button>
          </div>

          {!demoMode && health ? (
            <p className="mt-3 text-[11px] text-warn-300">
              The one-click demo buyer transfer is disabled because this backend is running in official asset mode. Use the
              agent CLI with a funded wallet to pay the challenge.
            </p>
          ) : null}

          {x402Error ? (
            <div className="mt-4">
              <ErrorBanner message={x402Error} />
            </div>
          ) : null}

          <div className="mt-6 grid gap-5 lg:grid-cols-3">
            <div className="rounded-2xl border border-slate-800/70 bg-surface-900/40 p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">1 · Challenge</h3>
                {challenge ? (
                  <Badge tone="info">HTTP 402</Badge>
                ) : (
                  <Badge tone="neutral">Idle</Badge>
                )}
              </div>
              {challenge ? (
                <dl className="mt-3 space-y-2.5">
                  <KeyValue label="Resource" mono>
                    {challenge.resource}
                  </KeyValue>
                  <KeyValue label="Network / scheme" mono>
                    {challenge.network} · {challenge.scheme}
                  </KeyValue>
                  <KeyValue label="Price" mono>
                    {formatAmount(challenge.amount, challenge.assetCode || symbolLabel, challenge.assetDecimals)}
                  </KeyValue>
                  <KeyValue label="Pay to">
                    <AddressLink value={challenge.payTo} />
                  </KeyValue>
                  <KeyValue label="Asset" mono>
                    <span className="break-all text-[10px]">{challenge.asset}</span>
                  </KeyValue>
                  <KeyValue label="Nonce" mono>
                    <span className="flex flex-wrap items-center gap-1.5 break-all text-[11px]">
                      {challenge.nonce} <CopyButton value={challenge.nonce} />
                    </span>
                  </KeyValue>
                  <KeyValue label="Expires" mono>
                    {formatTimestamp(challenge.expiresAt)}
                  </KeyValue>
                  {rawHeader ? (
                    <div className="pt-1">
                      <p className="mb-1 text-[11px] text-slate-500">PAYMENT-REQUIRED header (base64)</p>
                      <p className="max-h-16 overflow-auto break-all rounded-lg border border-slate-800/70 bg-surface-950/60 p-2 font-mono text-[10px] text-slate-400">
                        {rawHeader}
                      </p>
                    </div>
                  ) : null}
                </dl>
              ) : (
                <p className="mt-3 text-xs text-slate-500">
                  Click “Request 402 challenge” to get a PAYMENT-REQUIRED challenge for the premium data endpoint.
                </p>
              )}
            </div>

            <div className="rounded-2xl border border-slate-800/70 bg-surface-900/40 p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">2 · Payment &amp; receipt</h3>
                {payResult ? (
                  <Badge tone="success">HTTP 200</Badge>
                ) : transferTx ? (
                  <Badge tone="warning">Transfer sent</Badge>
                ) : (
                  <Badge tone="neutral">Idle</Badge>
                )}
              </div>
              {transferTx ? (
                <dl className="mt-3 space-y-2.5">
                  <KeyValue label="SEP-41 transfer tx">
                    <TxLink hash={transferTx} />
                  </KeyValue>
                  <KeyValue label="Transfer ledger" mono>
                    {payResult?.ledger ?? 'confirming…'}
                  </KeyValue>
                  <KeyValue label="Payer (buyer)">
                    {payment ? <AddressLink value={payment.from} /> : '—'}
                  </KeyValue>
                </dl>
              ) : (
                <p className="mt-3 text-xs text-slate-500">
                  After a challenge, click Pay to send a real {symbolLabel} transfer from the demo buyer and redeem the
                  payment for data.
                </p>
              )}
              {payResult ? (
                <div className="mt-4">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Signed x402 receipt</p>
                    <CopyButton value={pretty(payResult.receipt)} label="Copy receipt" />
                  </div>
                  <pre className="max-h-64 overflow-auto rounded-xl border border-slate-800/70 bg-surface-950/70 p-3 font-mono text-[10px] leading-relaxed text-slate-300">
                    {pretty(payResult.receipt)}
                  </pre>
                  <p className="mt-2 break-all text-[10px] text-slate-500">
                    receiptHash {payResult.receiptHash}
                  </p>
                </div>
              ) : null}
            </div>

            <div className="rounded-2xl border border-slate-800/70 bg-surface-900/40 p-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">3 · Data &amp; replay guard</h3>
                {replayResult?.startsWith('Rejected') ? (
                  <Badge tone="success">409 replay blocked</Badge>
                ) : replayResult ? (
                  <Badge tone="danger">Unexpected</Badge>
                ) : payResult ? (
                  <Badge tone="info">Data unlocked</Badge>
                ) : (
                  <Badge tone="neutral">Idle</Badge>
                )}
              </div>
              {payResult ? (
                <div className="mt-3 space-y-3">
                  <dl className="grid grid-cols-2 gap-3">
                    <KeyValue label="Pair" mono>
                      {payResult.data.pair}
                    </KeyValue>
                    <KeyValue label="Signal" mono>
                      <Badge
                        tone={
                          payResult.data.signal === 'BUY'
                            ? 'success'
                            : payResult.data.signal === 'SELL'
                              ? 'danger'
                              : 'warning'
                        }
                      >
                        {payResult.data.signal}
                      </Badge>
                    </KeyValue>
                    <KeyValue label="Price" mono>
                      ${payResult.data.price}
                    </KeyValue>
                    <KeyValue label="Confidence" mono>
                      {(payResult.data.confidence * 100).toFixed(0)}%
                    </KeyValue>
                  </dl>
                  <p className="rounded-xl border border-slate-800/70 bg-surface-950/50 p-2.5 text-[11px] text-slate-400">
                    {payResult.data.disclaimer}
                  </p>
                  <KeyValue label="Data tx">
                    <TxLink hash={payResult.txHash} />
                  </KeyValue>
                  <KeyValue label="Receipt hash" mono>
                    <span className="break-all text-[10px]">{payResult.receiptHash}</span>
                  </KeyValue>
                </div>
              ) : (
                <p className="mt-3 text-xs text-slate-500">
                  Paid data, the receipt hash and the replay check appear here.
                </p>
              )}
              {replayResult ? (
                <p
                  className={`mt-3 rounded-xl border p-3 text-xs ${
                    replayResult.startsWith('Rejected')
                      ? 'border-brand-400/30 bg-brand-500/10 text-brand-200'
                      : 'border-danger-400/30 bg-danger-500/10 text-danger-200'
                  }`}
                >
                  {replayResult}
                </p>
              ) : null}
              {payment ? (
                <div className="mt-3">
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">X-PAYMENT payload</p>
                    <CopyButton
                      value={typeof btoa === 'function' ? btoa(JSON.stringify(payment)) : pretty(payment)}
                      label="Copy X-PAYMENT"
                    />
                  </div>
                  <pre className="max-h-32 overflow-auto rounded-xl border border-slate-800/70 bg-surface-950/70 p-2.5 font-mono text-[10px] text-slate-400">
                    {pretty(payment)}
                  </pre>
                </div>
              ) : null}
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}
