/**
 * Typed TrustLayer API client.
 *
 * In dev, Vite proxies `/api` to the backend (default http://127.0.0.1:8787).
 * Set VITE_API_BASE to point at a different backend.
 */

const RAW_BASE = (import.meta.env.VITE_API_BASE as string | undefined) ?? '/api';
export const API_BASE = RAW_BASE.replace(/\/+$/, '');

export type JobState =
  | 'Created'
  | 'Funded'
  | 'Delivered'
  | 'Released'
  | 'Refunded'
  | 'Disputed'
  | 'Resolved'
  | 'Cancelled';

export interface JobTxHashes {
  create?: string;
  fund?: string;
  deliver?: string;
  approve?: string;
  autoRelease?: string;
  dispute?: string;
  resolve?: string;
  cancel?: string;
  expire?: string;
}

export interface Job {
  id: number;
  buyer: string;
  seller: string;
  token: string;
  amount: string;
  deadline: number;
  challengeWindow: number;
  arbiter: string;
  specHash: string;
  spec: string | null;
  state: JobState;
  createdAt: number;
  fundedAt: number;
  deliveredAt: number;
  resolvedAt: number;
  deliveryHash: string | null;
  receiptHash: string | null;
  disputeReasonHash: string | null;
  disputeReason: string | null;
  buyerRefundBps: number;
  buyerRefund: string | null;
  sellerPayout: string | null;
  tx: JobTxHashes;
  label: string | null;
  seeded: boolean;
  updatedAt: number;
}

export interface Receipt {
  id: string;
  kind: 'escrow' | 'x402';
  jobId: number | null;
  resource: string | null;
  payer: string;
  payee: string;
  amount: string;
  token: string;
  payloadHash: string | null;
  receiptHash: string;
  signature: string | null;
  signer: string | null;
  canonical: string | null;
  receiptJson: string | null;
  txHash: string | null;
  verified: boolean;
  createdAt: number;
}

export interface JobEvent {
  id: number;
  jobId: number | null;
  contractId: string | null;
  kind: string;
  ledger: number | null;
  txHash: string | null;
  at: number | null;
  data: Record<string, unknown>;
}

export interface TimelineEntry {
  kind: string;
  contractId: string | null;
  ledger: number | null;
  txHash: string | null;
  at: number | null;
  data: Record<string, unknown>;
}

export interface Roles {
  owner: string;
  buyer: string;
  seller: string;
  arbiter: string;
}

export interface Health {
  status: string;
  network: string;
  assetMode: 'demo' | 'official';
  escrowId: string;
  policyId: string;
  token: string | null;
  hasLiveDeployment: boolean;
  ephemeralRoles: string[];
  indexerCursor: string | null;
  roles: Roles;
}

export interface AllowlistEntry {
  seller: string;
  allowed: boolean;
  updatedAt: number;
}

export interface PolicyMutationResult {
  success: true;
  hash: string;
  ledger: number;
  result: unknown;
}

export interface Policy {
  owner: string;
  agent: string;
  token: string;
  perTxCap: string;
  dailyCap: string;
  allowlistOnly: boolean;
  paused: boolean;
  spentToday: string;
  dayStart: number;
  totalSpent: string;
  totalTxs: number;
  updatedAt: number;
}

export interface SimulateResult {
  success: true;
  allowed: boolean;
  code: number;
  name: string;
  reason: string;
  policy: Policy | null;
  amount: string;
  allowlisted: boolean;
  paused: boolean;
  perTxCap: string;
  dailyCap: string;
  spentToday: string;
  projectedSpentToday: string;
  remainingDaily: string | null;
  projectedRemainingDaily: string | null;
  wouldResetDailyWindow: boolean;
  dayStart: number;
  ledger: number;
  evaluatedAt: number;
}

export interface X402Challenge {
  x402Version: 1;
  scheme: 'exact';
  network: string;
  asset: string;
  assetCode: string;
  assetDecimals: number;
  amount: string;
  payTo: string;
  resource: string;
  description: string;
  nonce: string;
  expiresAt: number;
  maxTimeoutSeconds: number;
}

export interface X402Payment {
  scheme: 'exact';
  network: string;
  txHash: string;
  from: string;
  nonce: string;
}

export interface X402DemoData {
  resource: string;
  symbol: string;
  pair: string;
  signal: 'BUY' | 'HOLD' | 'SELL';
  confidence: number;
  price: string;
  amount: string;
  assetCode: string;
  assetDecimals: number;
  asOf: number;
  ledger: number;
  txHash: string;
  nonce: string;
  demo: true;
  disclaimer: string;
}

export interface X402Receipt {
  v: 1;
  network: string;
  kind: 'x402';
  resource: string;
  payer: string;
  payee: string;
  amount: string;
  token: string;
  nonce: string;
  tx_hash: string;
  delivered_at: number;
  payload_hash: string;
  signature: string;
  signer: string;
}

export interface SignedReceipt {
  v: 1;
  network: string;
  job_id: number;
  buyer: string;
  seller: string;
  amount: string;
  token: string;
  spec_hash: string;
  delivery_hash: string;
  delivered_at: number;
  nonce: string;
  signature: string;
  signer: string;
}

export interface Deliverable {
  jobId: number;
  payload: string;
  payloadFormat: 'text' | 'json';
  deliveryHash: string;
  receipt: Record<string, unknown>;
  verifiedPayloadHash: boolean;
  createdAt: number;
}

export interface OnChainJob {
  id: number;
  buyer: string;
  seller: string;
  token: string;
  amount: string;
  deadline: number;
  challengeWindow: number;
  arbiter: string;
  specHash: string;
  state: JobState;
  createdAt: number;
  fundedAt: number;
  deliveredAt: number;
  resolvedAt: number;
  deliveryHash: string | null;
  receiptHash: string | null;
  disputeReasonHash: string | null;
  buyerRefundBps: number;
}

export interface VerifyChecks {
  structureValid: boolean;
  signerIsSeller: boolean;
  signatureValid: boolean;
  computedReceiptHash: string;
  payloadHashMatch: boolean | null;
  onChainDeliveryHashMatch: boolean | null;
  onChainReceiptHashMatch: boolean | null;
  jobBindingMatch: boolean | null;
  deliveredAtPlausible: boolean | null;
  providedDeliveryHashMatch: boolean | null;
  onChainJobFound: boolean | null;
}

export interface VerifyResponse {
  success: true;
  valid: boolean;
  jobId: number | null;
  checks: VerifyChecks;
  errors: string[];
  canonical: string | null;
  computedPayloadHash: string | null;
  computedReceiptHash: string | null;
  receipt: SignedReceipt | null;
  onChain: OnChainJob | null;
  onChainError: string | null;
  onChainChecked: boolean;
}

export interface VerifyInput {
  payload?: string;
  deliveryHash?: string;
  receipt?: unknown;
  receiptJson?: string;
  jobId?: number;
}

export interface X402DemoPayResult {
  success: true;
  payment: X402Payment;
  txHash: string;
  ledger: number | null;
  from: string;
  nonce: string;
  explorerUrl: string;
}

export interface CreateJobInput {
  buyer?: string;
  seller?: string;
  arbiter?: string;
  token?: string;
  amount: string;
  deadline?: number;
  challengeWindow?: number;
  spec?: string;
  specHash?: string;
}

export interface PutPolicyInput {
  token?: string;
  perTxCap: string;
  dailyCap: string;
  allowlistOnly?: boolean;
}

export interface ApiErrorPayload {
  success?: false;
  error?: string;
  code?: string;
  details?: Record<string, unknown>;
}

export class ApiError extends Error {
  readonly status: number;
  readonly code: string | undefined;
  readonly details: Record<string, unknown> | undefined;

  constructor(status: number, message: string, code?: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function parseError(res: Response): Promise<ApiError> {
  let payload: ApiErrorPayload | null = null;
  try {
    payload = (await res.json()) as ApiErrorPayload;
  } catch {
    // Non-JSON error body; fall back to status text.
  }
  const message = payload?.error ?? `${res.status} ${res.statusText || 'Request failed'}`;
  return new ApiError(res.status, message, payload?.code, payload?.details);
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const url = `${API_BASE}${path}`;
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers: {
        Accept: 'application/json',
        ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...init.headers,
      },
    });
  } catch (err) {
    throw new ApiError(0, `Cannot reach the TrustLayer API at ${API_BASE}. Is the backend running?`, 'NETWORK_ERROR', {
      cause: err instanceof Error ? err.message : String(err),
    });
  }
  if (!res.ok) throw await parseError(res);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

function jsonBody(value: unknown): string {
  return JSON.stringify(value);
}

export const api = {
  baseUrl: API_BASE,

  health: () => request<Health>('/health'),

  listJobs: async (): Promise<Job[]> => {
    const data = await request<{ success: true; jobs: Job[] }>('/jobs');
    return data.jobs;
  },

  getJob: async (id: number): Promise<Job> => {
    const data = await request<{ success: true; job: Job }>(`/jobs/${id}`);
    return data.job;
  },

  createJob: (input: CreateJobInput) =>
    request<{ success: true; jobId: number; id: number; hash: string; txHash: string; ledger: number; job: Job }>(
      '/jobs',
      { method: 'POST', body: jsonBody(input) },
    ),

  fundJob: (id: number) =>
    request<{ success: true; jobId: number; hash: string; txHash: string; ledger: number; state: JobState }>(
      `/jobs/${id}/fund`,
      { method: 'POST' },
    ),

  deliverJob: (id: number, payload: string) =>
    request<{
      success: true;
      jobId: number;
      hash: string;
      txHash: string;
      ledger: number;
      state: JobState;
      deliveryHash: string;
      receiptHash: string;
      receipt: SignedReceipt | null;
    }>(`/jobs/${id}/deliver`, { method: 'POST', body: jsonBody({ payload }) }),

  approveJob: (id: number) =>
    request<{ success: true; jobId: number; hash: string; txHash: string; ledger: number; state: JobState }>(
      `/jobs/${id}/approve`,
      { method: 'POST' },
    ),

  autoReleaseJob: (id: number) =>
    request<{ success: true; jobId: number; hash: string; txHash: string; ledger: number; state: JobState }>(
      `/jobs/${id}/auto-release`,
      { method: 'POST' },
    ),

  disputeJob: (id: number, reason: string) =>
    request<{
      success: true;
      jobId: number;
      hash: string;
      txHash: string;
      ledger: number;
      state: JobState;
      disputeReasonHash: string;
    }>(`/jobs/${id}/dispute`, { method: 'POST', body: jsonBody({ reason }) }),

  resolveJob: (id: number, buyerRefundBps: number) =>
    request<{
      success: true;
      jobId: number;
      hash: string;
      txHash: string;
      ledger: number;
      state: JobState;
      buyerRefundBps: number;
      buyerRefund: string;
      sellerPayout: string;
    }>(`/jobs/${id}/resolve`, { method: 'POST', body: jsonBody({ buyerRefundBps }) }),

  cancelJob: (id: number) =>
    request<{ success: true; jobId: number; hash: string; txHash: string; ledger: number; state: JobState }>(
      `/jobs/${id}/cancel`,
      { method: 'POST' },
    ),

  expireJob: (id: number) =>
    request<{ success: true; jobId: number; hash: string; txHash: string; ledger: number; state: JobState }>(
      `/jobs/${id}/expire`,
      { method: 'POST' },
    ),

  getJobTimeline: (id: number) =>
    request<{ success: true; jobId: number; events: JobEvent[]; timeline: TimelineEntry[] }>(`/jobs/${id}/timeline`),

  getJobDeliverable: (id: number) =>
    request<{ success: true; jobId: number; deliverable: Deliverable }>(`/jobs/${id}/deliverable`),

  getJobOnchain: (id: number) =>
    request<{ success: true; jobId: number; onChain: OnChainJob | null }>(`/jobs/${id}/onchain`),

  verifyDelivery: (input: VerifyInput) =>
    request<VerifyResponse>('/verify', {
      method: 'POST',
      body: jsonBody(input),
    }),

  getJobReceipts: async (id: number): Promise<Receipt[]> => {
    const data = await request<{ success: true; jobId: number; receipts: Receipt[] }>(`/jobs/${id}/receipts`);
    return data.receipts;
  },

  listReceipts: async (kind?: 'escrow' | 'x402'): Promise<Receipt[]> => {
    const query = kind ? `?kind=${encodeURIComponent(kind)}` : '';
    const data = await request<{ success: true; receipts: Receipt[] }>(`/receipts${query}`);
    return data.receipts;
  },

  getReceiptsCsv: async (kind?: 'escrow' | 'x402'): Promise<string> => {
    const query = kind ? `?kind=${encodeURIComponent(kind)}` : '';
    const res = await fetch(`${API_BASE}/receipts.csv${query}`);
    if (!res.ok) throw await parseError(res);
    return res.text();
  },

  getJobReceiptsCsv: async (id: number): Promise<string> => {
    const res = await fetch(`${API_BASE}/jobs/${id}/receipts.csv`);
    if (!res.ok) throw await parseError(res);
    return res.text();
  },

  getPolicy: async (agent: string): Promise<Policy> => {
    const data = await request<{ success: true; policy: Policy }>(`/policies/${encodeURIComponent(agent)}`);
    return data.policy;
  },

  putPolicy: (agent: string, input: PutPolicyInput) =>
    request<PolicyMutationResult>(`/policies/${encodeURIComponent(agent)}`, {
      method: 'PUT',
      body: jsonBody(input),
    }),

  setPolicyPaused: (agent: string, paused: boolean) =>
    request<PolicyMutationResult>(`/policies/${encodeURIComponent(agent)}/pause`, {
      method: 'POST',
      body: jsonBody({ paused }),
    }),

  getAllowlist: async (agent: string): Promise<AllowlistEntry[]> => {
    const data = await request<{ success: true; agent: string; sellers: AllowlistEntry[] }>(
      `/policies/${encodeURIComponent(agent)}/allowlist`,
    );
    return data.sellers;
  },

  setAllowlist: (agent: string, seller: string, allowed: boolean) =>
    request<PolicyMutationResult>(`/policies/${encodeURIComponent(agent)}/allowlist`, {
      method: 'POST',
      body: jsonBody({ seller, allowed }),
    }),

  simulateSpend: (agent: string, seller: string, amount: string) =>
    request<SimulateResult>('/policies/simulate', {
      method: 'POST',
      body: jsonBody({ agent, seller, amount }),
    }),

  /**
   * Request the x402 premium resource. Without a payment header the backend
   * returns 402 with a challenge in both the JSON body and PAYMENT-REQUIRED header.
   */
  requestX402: async (symbol = 'TUSD'): Promise<{ challenge: X402Challenge; rawHeader: string | null }> => {
    const res = await fetch(`${API_BASE}/x402/data?symbol=${encodeURIComponent(symbol)}`);
    if (res.status !== 402) {
      if (!res.ok) throw await parseError(res);
      throw new ApiError(res.status, 'Expected HTTP 402 challenge from x402 endpoint.', 'UNEXPECTED_STATUS');
    }
    const body = (await res.json()) as { challenge?: X402Challenge; error?: string; code?: string };
    if (!body.challenge) {
      throw new ApiError(402, body.error ?? '402 response did not include a challenge.', body.code);
    }
    return { challenge: body.challenge, rawHeader: res.headers.get('PAYMENT-REQUIRED') };
  },

  /** Demo-mode helper: backend sends the buyer's testnet transfer and returns the X-PAYMENT payload. */
  demoPayX402: (nonce: string) =>
    request<X402DemoPayResult>('/x402/demo-pay', {
      method: 'POST',
      body: jsonBody({ nonce }),
    }),

  payX402: async (payment: X402Payment, symbol = 'TUSD') => {
    const header = btoa(JSON.stringify(payment));
    const res = await fetch(`${API_BASE}/x402/data?symbol=${encodeURIComponent(symbol)}`, {
      headers: { 'X-PAYMENT': header },
    });
    if (!res.ok) throw await parseError(res);
    const data = (await res.json()) as {
      success: true;
      data: X402DemoData;
      receipt: X402Receipt;
      txHash: string;
      ledger: number;
      explorerUrl: string;
      receiptHash: string;
    };
    return { ...data, paymentResponse: res.headers.get('X-PAYMENT-RESPONSE') };
  },
};

export default api;
