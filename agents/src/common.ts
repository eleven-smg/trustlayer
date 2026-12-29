import { loadConfig, type Config } from '../../backend/src/config.js';

export function resolveApiBase(config: Config = loadConfig()): string {
  const fromEnv = process.env.API_BASE?.trim();
  if (fromEnv) return fromEnv.replace(/\/+$/, '');
  const host = config.host ?? '127.0.0.1';
  const port = config.port ?? 8787;
  return `http://${host}:${port}`;
}

export function deliveryPayloadFor(jobId: number): string {
  return `TrustLayer delivery job ${jobId}`;
}

export function escrowDeliverReceiptId(jobId: number): string {
  return `escrow:${jobId}:deliver`;
}

export function isTerminalJobState(state: string): boolean {
  return state === 'Released' || state === 'Refunded' || state === 'Resolved' || state === 'Cancelled';
}

export interface HttpResult<T> {
  status: number;
  ok: boolean;
  body: T;
  headers: Headers;
}

/** Fetch JSON without throwing on non-2xx (used by the x402 402/409 flows). */
export async function httpJson<T>(base: string, path: string, init: RequestInit = {}): Promise<HttpResult<T>> {
  const res = await fetch(`${base}${path}`, {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...init.headers,
    },
  });
  let body: T;
  try {
    body = (await res.json()) as T;
  } catch {
    body = (await res.text()) as T;
  }
  return { status: res.status, ok: res.ok, body, headers: res.headers };
}

/** Fetch JSON and throw a descriptive error on any non-2xx response. */
export async function apiJson<T>(base: string, path: string, init: RequestInit = {}): Promise<T> {
  const res = await httpJson<T | { error?: string; code?: string }>(base, path, init);
  if (!res.ok) {
    const err = res.body as { error?: string; code?: string } | string;
    const detail = typeof err === 'string' ? err : `${err.code ? `${err.code}: ` : ''}${err.error ?? JSON.stringify(err)}`;
    throw new Error(`API ${res.status} ${path}: ${detail}`);
  }
  return res.body as T;
}
