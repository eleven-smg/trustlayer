/** Error taxonomy shared by the API layer, orchestration and chain client. */
import { ESCROW_ERRORS, POLICY_CODES } from './domain.js';

export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'AppError';
  }

  toJSON(): { error: { code: string; message: string; details: Record<string, unknown> } } {
    return { error: { code: this.code, message: this.message, details: this.details } };
  }
}

export const badRequest = (code: string, message: string, details: Record<string, unknown> = {}) =>
  new AppError(400, code, message, details);
export const notFound = (code: string, message: string, details: Record<string, unknown> = {}) =>
  new AppError(404, code, message, details);
export const conflict = (code: string, message: string, details: Record<string, unknown> = {}) =>
  new AppError(409, code, message, details);
export const upstream = (code: string, message: string, details: Record<string, unknown> = {}) =>
  new AppError(502, code, message, details);

export interface DecodedContractError {
  contract: 'escrow' | 'policy' | 'unknown';
  code: number;
  name: string;
  message: string;
}

const CONTRACT_ERROR_RE = /Error\(Contract,\s*#(\d+)\)/;

/** Extract a contract error code from a Soroban host error string. */
export function decodeHostError(message: string): DecodedContractError | null {
  const m = CONTRACT_ERROR_RE.exec(message);
  if (!m) return null;
  const code = Number(m[1]);
  // Escrow codes 1..15 and policy codes 1..10 overlap; callers pass a contract hint when known.
  return { contract: 'unknown', code, name: `ContractError${code}`, message };
}

/** Resolve a numeric error code against a specific contract's error table. */
export function contractErrorInfo(contract: 'escrow' | 'policy', code: number): DecodedContractError {
  if (contract === 'escrow') {
    const name = ESCROW_ERRORS[code] ?? `Unknown(${code})`;
    return { contract, code, name, message: escrowErrorMessage(name) };
  }
  const entry = POLICY_CODES[code];
  return {
    contract,
    code,
    name: entry?.name ?? `Unknown(${code})`,
    message: entry?.reason ?? `Unknown policy error ${code}.`,
  };
}

function escrowErrorMessage(name: string): string {
  switch (name) {
    case 'AlreadyInitialized':
      return 'Escrow contract is already initialized.';
    case 'InvalidAmount':
      return 'Amount must be a positive value that fits the escrow bounds.';
    case 'InvalidDeadline':
      return 'Deadline must be in the future.';
    case 'InvalidWindow':
      return 'Challenge window is outside the allowed range (60s to 30 days).';
    case 'InvalidParties':
      return 'Buyer and seller must be different accounts.';
    case 'InvalidBps':
      return 'Refund basis points must be between 0 and 10000.';
    case 'InvalidState':
      return 'The job is not in a state that allows this action.';
    case 'DeadlinePassed':
      return 'The delivery deadline has passed.';
    case 'DeadlineNotPassed':
      return 'The delivery deadline has not passed yet.';
    case 'ChallengeWindowActive':
      return 'The challenge window is still active; auto-release is not available yet.';
    case 'ChallengeWindowElapsed':
      return 'The challenge window has elapsed; disputes are closed and the seller can be paid.';
    case 'PolicyRejected':
      return 'Rejected by the on-chain spend policy (cap, allowlist or pause).';
    case 'TransferFailed':
      return 'Token transfer failed (check balance and allowances).';
    case 'JobNotFound':
      return 'Job does not exist.';
    case 'NotInitialized':
      return 'Escrow contract is not initialized.';
    default:
      return `Escrow contract error #${name}.`;
  }
}

/** Regex helper used by the x402 + test mocks. */
export function hostErrorCode(message: string): number | null {
  const m = CONTRACT_ERROR_RE.exec(message);
  return m ? Number(m[1]) : null;
}
