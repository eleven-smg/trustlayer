/**
 * Shared domain constants, amount math and byte/hex helpers.
 * Amounts are always handled as base-unit `bigint` on-chain and as decimal strings
 * across the HTTP/JSON boundary (never floats).
 */

export const JOB_STATES = [
  'Created',
  'Funded',
  'Delivered',
  'Released',
  'Refunded',
  'Disputed',
  'Resolved',
  'Cancelled',
] as const;
export type JobState = (typeof JOB_STATES)[number];
export type JobStateCode = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

export const TERMINAL_STATES: ReadonlySet<JobState> = new Set([
  'Released',
  'Refunded',
  'Resolved',
  'Cancelled',
]);

export function stateFromCode(code: number | string): JobState {
  if (typeof code === 'string' && (JOB_STATES as readonly string[]).includes(code)) {
    return code as JobState;
  }
  const n = Number(code);
  if (Number.isInteger(n) && n >= 0 && n < JOB_STATES.length) return JOB_STATES[n];
  throw new Error(`Unknown job state: ${String(code)}`);
}

export function stateToCode(state: JobState): JobStateCode {
  const idx = JOB_STATES.indexOf(state);
  if (idx < 0) throw new Error(`Unknown job state: ${state}`);
  return idx as JobStateCode;
}

export const MIN_CHALLENGE_WINDOW_SEC = 60;
export const MAX_CHALLENGE_WINDOW_SEC = 30 * 24 * 60 * 60;

/** Escrow contract error codes (mirror of `EscrowError` in contracts/escrow). */
export const ESCROW_ERRORS: Record<number, string> = {
  1: 'AlreadyInitialized',
  2: 'InvalidAmount',
  3: 'InvalidDeadline',
  4: 'InvalidWindow',
  5: 'InvalidParties',
  6: 'InvalidBps',
  7: 'InvalidState',
  8: 'DeadlinePassed',
  9: 'DeadlineNotPassed',
  10: 'ChallengeWindowActive',
  11: 'ChallengeWindowElapsed',
  12: 'PolicyRejected',
  13: 'TransferFailed',
  14: 'JobNotFound',
  15: 'NotInitialized',
};

/** Policy contract error / reason codes (mirror of `PolicyError` in contracts/policy). */
export const POLICY_CODES: Record<number, { name: string; reason: string }> = {
  0: { name: 'OK', reason: 'Spend is allowed by the on-chain policy.' },
  1: { name: 'NoPolicy', reason: 'No spend policy exists for this agent.' },
  2: { name: 'Paused', reason: 'The owner has paused this agent policy.' },
  3: { name: 'InvalidAmount', reason: 'Amount must be greater than zero.' },
  4: { name: 'PerTxCapExceeded', reason: 'Amount exceeds the per-transaction cap.' },
  5: { name: 'SellerNotAllowed', reason: 'Seller is not on the allowlist.' },
  6: { name: 'DailyCapExceeded', reason: 'Payment would exceed the rolling 24h spend cap.' },
  7: { name: 'NotOwner', reason: 'Only the policy owner may change these rules.' },
  8: { name: 'InvalidCaps', reason: 'Caps cannot be negative.' },
  9: { name: 'AlreadyInitialized', reason: 'Policy contract already initialized.' },
  10: { name: 'NotInitialized', reason: 'Policy contract is not initialized.' },
};

export function policyReason(code: number): { name: string; reason: string } {
  return POLICY_CODES[code] ?? { name: `Unknown(${code})`, reason: `Unknown policy code ${code}.` };
}

/** Format base units to a human decimal string without floating point error. */
export function formatUnits(value: bigint | string, decimals: number): string {
  const v = typeof value === 'string' ? BigInt(value) : value;
  const negative = v < 0n;
  const abs = negative ? -v : v;
  const s = abs.toString().padStart(decimals + 1, '0');
  const whole = s.slice(0, s.length - decimals);
  let frac = s.slice(s.length - decimals).replace(/0+$/, '');
  const out = frac.length > 0 ? `${whole}.${frac}` : whole;
  return negative ? `-${out}` : out;
}

/** Parse a human decimal string (e.g. "1.5") into base units. Throws on garbage/precision loss. */
export function parseUnits(value: string, decimals: number): bigint {
  const trimmed = value.trim();
  const m = /^(-)?(\d+)(?:\.(\d+))?$/.exec(trimmed);
  if (!m) throw new Error(`Invalid decimal amount: "${value}"`);
  const [, sign, whole, frac = ''] = m;
  if (frac.length > decimals) {
    throw new Error(`Amount "${value}" has more than ${decimals} decimal places`);
  }
  const padded = frac.padEnd(decimals, '0');
  const result = BigInt(whole) * 10n ** BigInt(decimals) + (decimals > 0 ? BigInt(padded || '0') : 0n);
  return sign ? -result : result;
}

/** Basis points applied to an amount with floor rounding (same math as the contract). */
export function applyBps(amount: bigint, bps: number): bigint {
  return (amount * BigInt(bps)) / 10_000n;
}

export function bytesToHex(bytes: Uint8Array | number[]): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.startsWith('0x') ? hex.slice(2) : hex;
  if (clean.length % 2 !== 0 || /[^0-9a-fA-F]/.test(clean)) {
    throw new Error('Invalid hex string');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function isHex32(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-fA-F]{64}$/.test(value);
}

/** Normalize any shape the SDK decodes bytes into (Uint8Array, Buffer, array, hex, base64) to lowercase hex. */
export function anyBytesToHex(v: unknown): string | null {
  if (v == null) return null;
  if (typeof v === 'string') {
    if (/^[0-9a-fA-F]{64}$/.test(v)) return v.toLowerCase();
    if (/^[0-9a-fA-F]{40}$/.test(v)) return v.toLowerCase();
    try {
      return bytesToHex(Buffer.from(v, 'base64'));
    } catch {
      return null;
    }
  }
  if (v instanceof Uint8Array) return bytesToHex(v);
  if (Array.isArray(v)) return bytesToHex(v as number[]);
  if (typeof v === 'object' && v && 'data' in (v as Record<string, unknown>)) {
    const data = (v as { data: unknown }).data;
    if (Array.isArray(data) || data instanceof Uint8Array) return bytesToHex(data as number[]);
  }
  return null;
}

/** Coerce bigint | number | string to bigint safely. */
export function toBigInt(v: unknown, field = 'value'): bigint {
  if (typeof v === 'bigint') return v;
  if (typeof v === 'number' && Number.isSafeInteger(v)) return BigInt(v);
  if (typeof v === 'string' && /^-?\d+$/.test(v)) return BigInt(v);
  throw new Error(`Expected integer for ${field}, got ${String(v)}`);
}

export function toNumber(v: unknown, field = 'value'): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'bigint') return Number(v);
  if (typeof v === 'string' && /^-?\d+$/.test(v)) return Number(v);
  throw new Error(`Expected number for ${field}, got ${String(v)}`);
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function nowSec(): number {
  return Math.floor(Date.now() / 1000);
}
