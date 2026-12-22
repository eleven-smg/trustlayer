/**
 * Domain utilities for the TrustLayer backend.
 * Used by receipts, x402, and other backend modules.
 */
export const bytesToHex = (buf) => buf.toString('hex');
export const isHex32 = (s) => /^[0-9a-fA-F]{32}$/.test(s);
export const nowSec = () => Math.floor(Date.now() / 1000);