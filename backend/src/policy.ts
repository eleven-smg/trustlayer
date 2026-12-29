/**
 * Policy domain helpers shared by the `/api/policies` routes and the escrow
 * fund preflight: address/integer parsing, chain-facing structural interface,
 * and the pure dry-run simulator mirroring `PolicyContract::check_spend`.
 */
import { StrKey } from '@stellar/stellar-sdk';
import type { ChainPolicy, SetPolicyChainInput, TxResult } from './chain.js';
import type { SignerRole } from './config.js';
import { policyReason } from './domain.js';
import { badRequest } from './errors.js';

/** Minimal policy-contract surface used by the routes and the fund preflight. */
export interface PoliciesChain {
  readonly policyId: string;
  publicKey(role: SignerRole): string;
  getPolicy(agent: string): Promise<ChainPolicy | null>;
  isAllowed(agent: string, seller: string): Promise<boolean>;
  checkSpend(agent: string, seller: string, amount: bigint): Promise<{ code: number; ledger: number }>;
  setPolicy(input: SetPolicyChainInput): Promise<TxResult>;
  setPaused(agent: string, paused: boolean): Promise<TxResult>;
  setAllowed(agent: string, seller: string, allowed: boolean): Promise<TxResult>;
}

export const DAY_SECONDS = 86_400;
/** Soroban i128 bounds (contract caps and amounts are i128). */
export const I128_MIN = -(2n ** 127n);
export const I128_MAX = 2n ** 127n - 1n;

/** JSON-safe policy shape: caps and cumulative amounts are decimal strings. */
export interface SerializedPolicy {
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

export function serializePolicy(policy: ChainPolicy): SerializedPolicy {
  return {
    owner: policy.owner,
    agent: policy.agent,
    token: policy.token,
    perTxCap: policy.perTxCap.toString(),
    dailyCap: policy.dailyCap.toString(),
    allowlistOnly: policy.allowlistOnly,
    paused: policy.paused,
    spentToday: policy.spentToday.toString(),
    dayStart: policy.dayStart,
    totalSpent: policy.totalSpent.toString(),
    totalTxs: policy.totalTxs,
    updatedAt: policy.updatedAt,
  };
}

/** Validate a Stellar Ed25519 account address (trims whitespace). */
export function parseAddress(value: unknown, field = 'agent'): string {
  if (typeof value !== 'string') {
    throw badRequest('INVALID_ADDRESS', `${field} must be a Stellar account address.`, { field });
  }
  const trimmed = value.trim();
  if (!StrKey.isValidEd25519PublicKey(trimmed)) {
    throw badRequest('INVALID_ADDRESS', `${field} must be a valid Stellar Ed25519 public key.`, {
      field,
      value: trimmed,
    });
  }
  return trimmed;
}

/** Validate a Stellar contract id (C...) or account address (G...), e.g. the token. */
export function parseContractAddress(value: unknown, field = 'token'): string {
  if (typeof value !== 'string') {
    throw badRequest('INVALID_ADDRESS', `${field} must be a Stellar contract id.`, { field });
  }
  const trimmed = value.trim();
  if (!StrKey.isValidContract(trimmed) && !StrKey.isValidEd25519PublicKey(trimmed)) {
    throw badRequest('INVALID_ADDRESS', `${field} must be a valid Stellar contract id.`, {
      field,
      value: trimmed,
    });
  }
  return trimmed;
}

/** Parse an integer string/number/bigint. Sign is preserved (the contract decides). */
export function parseInteger(value: unknown, field: string, code = 'INVALID_AMOUNT'): bigint {
  let parsed: bigint;
  if (typeof value === 'bigint') {
    parsed = value;
  } else if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) {
      throw badRequest(code, `${field} must be an integer.`, { field });
    }
    parsed = BigInt(value);
  } else if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!/^-?\d+$/.test(trimmed)) {
      throw badRequest(code, `${field} must be an integer string.`, { field, value });
    }
    parsed = BigInt(trimmed);
  } else {
    throw badRequest(code, `${field} must be an integer.`, { field });
  }
  if (parsed < I128_MIN || parsed > I128_MAX) {
    throw badRequest(code, `${field} is outside the signed 128-bit integer range.`, { field });
  }
  return parsed;
}

/** Parse a spend amount for simulation (any integer; <= 0 is rejected by the contract). */
export function parseAmount(value: unknown, field = 'amount'): bigint {
  if (value === undefined || value === null || value === '') {
    throw badRequest('INVALID_AMOUNT', `${field} is required (integer base units).`, { field });
  }
  return parseInteger(value, field, 'INVALID_AMOUNT');
}

/** Parse a non-negative cap. */
export function parseCap(value: unknown, field: string): bigint {
  if (value === undefined || value === null || value === '') {
    throw badRequest('INVALID_CAP', `${field} is required (non-negative integer).`, { field });
  }
  const parsed = parseInteger(value, field, 'INVALID_CAP');
  if (parsed < 0n) {
    throw badRequest('INVALID_CAP', `${field} must be a non-negative integer.`, { field, value: parsed.toString() });
  }
  return parsed;
}

export function parseOptionalBoolean(value: unknown, field: string, fallback: boolean): boolean {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'boolean') {
    throw badRequest('INVALID_BOOLEAN', `${field} must be a boolean.`, { field });
  }
  return value;
}

export interface SimulateSpendInput {
  policy: ChainPolicy | null;
  allowlisted: boolean;
  code: number;
  amount: bigint;
  ledger: number;
  nowSec: number;
}

export interface SimulateSpendResult {
  allowed: boolean;
  code: number;
  name: string;
  reason: string;
  policy: SerializedPolicy | null;
  amount: string;
  allowlisted: boolean;
  paused: boolean;
  perTxCap: string;
  dailyCap: string;
  spentToday: string;
  projectedSpentToday: string;
  /** null when dailyCap is 0 (no daily cap on-chain). */
  remainingDaily: string | null;
  projectedRemainingDaily: string | null;
  wouldResetDailyWindow: boolean;
  dayStart: number;
  ledger: number;
  evaluatedAt: number;
}

function maxZero(value: bigint): bigint {
  return value > 0n ? value : 0n;
}

/**
 * Pure replica of the contract's `check_spend` projection semantics.
 *
 * Contract rules (contracts/policy/src/lib.rs):
 * - dailyCap 0 and perTxCap 0 mean "no cap" (only enforced when > 0).
 * - The rolling window resets when `now - day_start >= 86400`; effective spend
 *   becomes 0 and the projection is computed against the fresh window.
 * - `projectedSpentToday` only adds `amount` when the spend is allowed.
 */
export function simulateSpendResult(input: SimulateSpendInput): SimulateSpendResult {
  const { policy, allowlisted, code, amount, ledger, nowSec } = input;
  const { name, reason } = policyReason(code);
  const allowed = code === 0;

  const perTxCap = policy?.perTxCap ?? 0n;
  const dailyCap = policy?.dailyCap ?? 0n;
  const wouldResetDailyWindow = policy ? nowSec - policy.dayStart >= DAY_SECONDS : false;
  const effectiveSpent = policy ? (wouldResetDailyWindow ? 0n : policy.spentToday) : 0n;
  const projectedSpent = allowed ? effectiveSpent + amount : effectiveSpent;

  const remainingDaily = dailyCap > 0n ? maxZero(dailyCap - effectiveSpent) : null;
  const projectedRemainingDaily = dailyCap > 0n ? maxZero(dailyCap - projectedSpent) : null;

  return {
    allowed,
    code,
    name,
    reason,
    policy: policy ? serializePolicy(policy) : null,
    amount: amount.toString(),
    allowlisted,
    paused: policy?.paused ?? false,
    perTxCap: perTxCap.toString(),
    dailyCap: dailyCap.toString(),
    spentToday: effectiveSpent.toString(),
    projectedSpentToday: projectedSpent.toString(),
    remainingDaily: remainingDaily === null ? null : remainingDaily.toString(),
    projectedRemainingDaily: projectedRemainingDaily === null ? null : projectedRemainingDaily.toString(),
    wouldResetDailyWindow,
    dayStart: policy?.dayStart ?? 0,
    ledger,
    evaluatedAt: nowSec,
  };
}

/** Call the contract's dry-run and decode the policy reason. */
export async function policyPreflight(
  chain: Pick<PoliciesChain, 'checkSpend'>,
  agent: string,
  seller: string,
  amount: bigint,
): Promise<{ code: number; info: { name: string; reason: string }; ledger: number }> {
  const result = await chain.checkSpend(agent, seller, amount);
  return { code: result.code, info: policyReason(result.code), ledger: result.ledger };
}
