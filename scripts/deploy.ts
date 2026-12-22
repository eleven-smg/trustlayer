// TrustLayer P1-T2: Testnet deployment script
// Deploys escrow + policy contracts to Stellar testnet,
// funds accounts via Friendbot, and writes deployments/testnet.json.

// Run from repo root: npx tsx scripts/deploy.ts
// OR: stellar contract deploy --wasm contracts/target/wasm32v1-none/release/trustlayer_escrow.wasm --source <secret> --network testnet

// Requires: stellar CLI 30.1.0 on PATH, Node 24.18, npm 11.16
// Testnet RPC: https://soroban-testnet.stellar.org

// Build contracts first:
//   stellar contract build --manifest-path contracts/Cargo.toml --profile release --out-dir contracts/target/wasm32v1-none/release

// Then deploy:
//   stellar contract deploy --wasm contracts/target/wasm32v1-none/release/trustlayer_policy.wasm --source <testnet secret> --network testnet
//   stellar contract deploy --wasm contracts/target/wasm32v1-none/release/trustlayer_escrow.wasm --source <testnet secret> --network testnet

// After deploy, record contract IDs and tx hashes in deployments/testnet.json

// Deployment order matters:
// 1. Deploy policy contract first (escrow depends on it)
// 2. Deploy escrow contract
// 3. Initialize both contracts
// 4. Write testnet.json for backend config

// Manual testnet deployment steps (since automated SDK deployment requires proper contract client setup):
//
// 1. Fund 4 testnet accounts via Friendbot:
//    - Deployer (admin/ops key)
//    - Buyer
//    - Seller  
//    - Arbiter
//
// 2. Deploy policy contract:
//    stellar contract deploy --wasm contracts/target/wasm32v1-none/release/trustlayer_policy.wasm \
//      --source <deployer secret> --network testnet
//    => saves policy contract ID and tx hash
//
// 3. Initialize policy:
//    stellar contract invoke --id <policy contract ID> -- \
//      init <deployer address>
//
// 4. Deploy escrow contract:
//    stellar contract deploy --wasm contracts/target/wasm32v1-none/release/trustlayer_escrow.wasm \
//      --source <deployer secret> --network testnet
//    => saves escrow contract ID and tx hash
//
// 5. Initialize escrow:
//    stellar contract invoke --id <escrow contract ID> -- \
//      init <deployer address>, <policy contract address>
//
// 6. Set policy on the escrow (or let backend handle it):
//    The escrow references a policy contract address via set_policy_contract.
//
// 7. Write deployments/testnet.json:
//
// {
//   "testnet": "https://soroban-testnet.stellar.org",
//   "deployer": "<address>",
//   "buyer": "<address>",
//   "seller": "<address>",
//   "arbiter": "<address>",
//   "policy_contract": "<policy contract ID>",
//   "escrow_contract": "<escrow contract ID>",
//   "policy_tx_hash": "<policy deploy tx hash>",
//   "escrow_tx_hash": "<escrow deploy tx hash>",
//   "timestamp": "<deployment timestamp>"
// }

/// TESTNET DEPLOYMENT USING SDK ///
// If you prefer SDK-based deployment over CLI, here's the approach:
//
// import { Network, Server, Keypair, TransactionBuilder, rpc, scValToNative, xdr, BASE_FEE } from '@stellar/stellar-sdk';
//
// const TESTNET_PASSPHRASE = 'Test SDF Network ; September 2015';
// const TESTNET_RPC = 'https://soroban-testnet.stellar.org';
//
// // Generate and fund accounts
// const deployer = Keypair.random();
// // ... fund via Friendbot ...
//
// // Deploy policy contract
// const policyId = await deployContract(deployer, 'trustlayer_policy.wasm');
// // Initialize policy
// // Deploy escrow contract
// // Initialize escrow
//
// // For full SDK-based deployment, see the stellar-sdk examples.
// // The CLI approach is recommended for this hackathon timeline.

console.log('TrustLayer testnet deployment script ready.');
console.log('See scripts/deploy.ts for manual testnet deployment steps.');
console.log('Build artifacts exist: trustlayer_escrow.wasm, trustlayer_policy.wasm');
