import type { JobState } from './api';

export const EXPLORER_BASE = 'https://stellar.expert/explorer/testnet';

export function explorerTxUrl(hash: string): string {
  return `${EXPLORER_BASE}/tx/${hash}`;
}

export function explorerAccountUrl(address: string): string {
  return `${EXPLORER_BASE}/account/${address}`;
}

export function explorerContractUrl(id: string): string {
  return `${EXPLORER_BASE}/contract/${id}`;
}

export function shortKey(value: string | null | undefined, head = 6, tail = 4): string {
  if (!value) return '—';
  if (value.length <= head + tail + 1) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

/** Format integer base units as a decimal string without floating-point loss. */
export function formatUnits(value: string | null | undefined, decimals = 7): string {
  if (value === null || value === undefined || value === '') return '—';
  try {
    const v = BigInt(value);
    const negative = v < 0n;
    const abs = negative ? -v : v;
    const s = abs.toString().padStart(decimals + 1, '0');
    const whole = s.slice(0, s.length - decimals);
    const frac = s.slice(s.length - decimals).replace(/0+$/, '');
    const out = frac.length > 0 ? `${whole}.${frac}` : whole;
    return negative ? `-${out}` : out;
  } catch {
    return value;
  }
}

export function formatAmount(value: string | null | undefined, symbol = 'TUSD', decimals = 7): string {
  const formatted = formatUnits(value, decimals);
  return formatted === '—' ? formatted : `${formatted} ${symbol}`;
}

/** Parse a decimal string into integer base units without floating-point loss. Returns null if invalid. */
export function parseUnits(input: string, decimals = 7): string | null {
  const trimmed = input.trim();
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return null;
  const [wholePart, fracPart = ''] = trimmed.split('.');
  if (fracPart.length > decimals) return null;
  const padded = fracPart.padEnd(decimals, '0');
  try {
    const value = BigInt(wholePart) * 10n ** BigInt(decimals) + BigInt(padded || '0');
    return value.toString();
  } catch {
    return null;
  }
}

/** Split an integer base-unit amount by buyer refund basis points (0..10000). */
export function splitRefund(amount: string, buyerRefundBps: number): { buyerRefund: string; sellerPayout: string } {
  try {
    const total = BigInt(amount);
    const bps = BigInt(Math.max(0, Math.min(10000, Math.round(buyerRefundBps))));
    const buyerRefund = (total * bps) / 10000n;
    return { buyerRefund: buyerRefund.toString(), sellerPayout: (total - buyerRefund).toString() };
  } catch {
    return { buyerRefund: '0', sellerPayout: '0' };
  }
}

export function formatBps(bps: number): string {
  if (!Number.isFinite(bps)) return '—';
  return `${(bps / 100).toFixed(bps % 100 === 0 ? 0 : 2)}%`;
}

export function formatTimestamp(sec: number | null | undefined): string {
  if (!sec) return '—';
  const d = new Date(sec * 1000);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function relativeTime(sec: number | null | undefined): string {
  if (!sec) return '—';
  const diff = Math.floor(Date.now() / 1000) - sec;
  const abs = Math.abs(diff);
  const suffix = diff >= 0 ? 'ago' : 'from now';
  if (abs < 60) return `${abs}s ${suffix}`;
  if (abs < 3600) return `${Math.floor(abs / 60)}m ${suffix}`;
  if (abs < 86400) return `${Math.floor(abs / 3600)}h ${suffix}`;
  return `${Math.floor(abs / 86400)}d ${suffix}`;
}

export type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'accent';

export function jobStateTone(state: JobState | string): Tone {
  switch (state) {
    case 'Released':
      return 'success';
    case 'Refunded':
      return 'danger';
    case 'Disputed':
      return 'warning';
    case 'Funded':
    case 'Delivered':
      return 'info';
    case 'Resolved':
      return 'accent';
    case 'Cancelled':
      return 'neutral';
    default:
      return 'neutral';
  }
}

export function stateLabel(state: JobState | string): string {
  return state.replace(/([a-z])([A-Z])/g, '$1 $2');
}

/** Convert a unix timestamp to the value for an <input type="datetime-local">. */
export function toDateTimeLocal(sec: number): string {
  const d = new Date(sec * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromDateTimeLocal(value: string, fallbackSec: number): number {
  const ms = new Date(value).getTime();
  if (!Number.isFinite(ms) || ms <= 0) return fallbackSec;
  return Math.floor(ms / 1000);
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
