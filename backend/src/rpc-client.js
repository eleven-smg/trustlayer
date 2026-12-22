// Soroban RPC client wrapper for TrustLayer backend.
// Provides standard operations: simulate, prepare, submit, get tx, get events.
// Uses the stellar-sdk's Server and transaction builder utilities.

import { Server, TransactionBuilder, rpc, scValToNative, xdr, BASE_FEE } from '@stellar/stellar-sdk';

const DEFAULT_RPC = 'https://soroban-testnet.stellar.org';
const DEFAULT_NETWORK_PASSPHRASE = 'Test SDF Network ; September 2015';

export class SorobanClient {
  constructor(rpcUrl = DEFAULT_RPC, networkPassphrase = DEFAULT_NETWORK_PASSPHRASE) {
    this.server = new Server(rpcUrl);
    this.networkPassphrase = networkPassphrase;
  }

  /**
   * Simulate a transaction without sending it to the network.
   * Returns the simulation result including fees, return values, and effects.
   */
  async simulate(tx) {
    tx.flags().setFlags(rpc.TransactionFlags.VALIDATE_MUST_AUTHORIZE_CREATE_ACCOUNT_OP);
    return await this.server.simulateTransaction(tx);
  }

  /**
   * Prepare a transaction for signing.
   * Returns the XDR-encoded transaction that can be signed.
   */
  prepare(tx) {
    tx.flags().setMinimumFlags();
    return tx;
  }

  /**
   * Submit a signed transaction to the network.
   * Returns the transaction hash on success.
   */
  async submit(signedTx) {
    const txId = await this.server.submitTransaction(signedTx);
    return txId;
  }

  /**
   * Get a transaction from the network by its hash.
   */
  async getTransaction(hash) {
    return await this.server.transactions().transaction(hash);
  }

  /**
   * Get events for a specific transaction.
   */
  async getTransactionEvents(hash) {
    const tx = await this.getTransaction(hash);
    if (!tx || !tx._embedded._records) return [];
    return tx._embedded._records.effects?.created || [];
  }

  /**
   * Get the current ledger sequence number.
   */
  async getCurrentLedgerSequence() {
    const info = await this.server.fetchBaseFee();
    return info.currentLedgerSequence;
  }

  /**
   * Network passphrase accessor.
   */
  getNetworkPassphrase() {
    return this.networkPassphrase;
  }
}

export default SorobanClient;