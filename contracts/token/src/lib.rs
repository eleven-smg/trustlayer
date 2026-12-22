//! TrustLayer demo token — "Test USDC (TUSD)", a testnet-only demo asset.
//!
//! Implements the standard Soroban `TokenInterface` (SEP-41-style: balance,
//! transfer, approve, allowance, transfer_from, burn, burn_from, decimals,
//! name, symbol) so escrow / backend / x402 flows can use it through
//! `soroban_sdk::token::Client`.
//!
//! Demo faucet: `faucet(to, amount)` mints to `to`; the recipient must authorise
//! the call (their key signs). TESTNET DEMO ONLY — clearly labeled, never
//! described as official USDC (DECISIONS.md D-010).
//!
//! `#![no_std]` — compiled for wasm32v1-none via scripts/build-wasm.ps1.

#![no_std]

use soroban_sdk::{
    contract, contractimpl, contracttype, token::TokenInterface, Address, Env, MuxedAddress,
    String,
};

/// Rolling TTL constants (ledgers of ~5s): extend when below ~30 days, to ~180 days.
const TTL_THRESHOLD: u32 = 518_400;
const TTL_EXTEND: u32 = 3_110_400;

/// Demo faucet cap per call: 10^12 base units = 100_000 TUSD (7 decimals).
const FAUCET_CAP: i128 = 1_000_000_000_000;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AllowanceEntry {
    pub amount: i128,
    pub live_until_ledger: u32,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Admin,
    Balance(Address),
    Allowance(Address, Address),
}

#[contract]
pub struct TUSDToken;

#[contractimpl]
impl TUSDToken {
    /// One-time initialisation. `admin` is recorded for transparency/ops.
    pub fn init(env: Env, admin: Address) {
        admin.require_auth();
        if env.storage().instance().has(&DataKey::Admin) {
            panic!("already initialized");
        }
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
    }

    /// Demo faucet: mint `amount` to `to`. The recipient authorises the call.
    /// Testnet demo only — capped at FAUCET_CAP per call.
    pub fn faucet(env: Env, to: Address, amount: i128) {
        to.require_auth();
        if amount <= 0 || amount > FAUCET_CAP {
            panic!("faucet amount out of bounds");
        }
        let key = DataKey::Balance(to.clone());
        let bal: i128 = env.storage().persistent().get(&key).unwrap_or(0);
        env.storage().persistent().set(&key, &(bal + amount));
        env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
    }

    /// View: current admin.
    pub fn get_admin(env: Env) -> Option<Address> {
        env.storage().instance().get(&DataKey::Admin)
    }

    // ---------------------------------------------------------------- helpers

    fn move_balance(env: &Env, from: &Address, to: &Address, amount: i128) {
        if amount < 0 {
            panic!("negative amount");
        }
        let from_key = DataKey::Balance(from.clone());
        let from_bal: i128 = env.storage().persistent().get(&from_key).unwrap_or(0);
        if from_bal < amount {
            panic!("insufficient balance");
        }
        env.storage().persistent().set(&from_key, &(from_bal - amount));
        env.storage().persistent().extend_ttl(&from_key, TTL_THRESHOLD, TTL_EXTEND);

        if amount > 0 {
            let to_key = DataKey::Balance(to.clone());
            let to_bal: i128 = env.storage().persistent().get(&to_key).unwrap_or(0);
            env.storage().persistent().set(&to_key, &(to_bal + amount));
            env.storage().persistent().extend_ttl(&to_key, TTL_THRESHOLD, TTL_EXTEND);
        }
    }

    fn check_allowance(env: &Env, from: &Address, spender: &Address, amount: i128) {
        let key = DataKey::Allowance(from.clone(), spender.clone());
        let entry: AllowanceEntry = env
            .storage()
            .persistent()
            .get(&key)
            .unwrap_or(AllowanceEntry {
                amount: 0,
                live_until_ledger: 0,
            });
        let now = env.ledger().sequence();
        if entry.amount < amount || now > entry.live_until_ledger {
            panic!("allowance exceeded or expired");
        }
        env.storage()
            .persistent()
            .set(&key, &AllowanceEntry {
                amount: entry.amount - amount,
                live_until_ledger: entry.live_until_ledger,
            });
    }
}

#[contractimpl]
impl TokenInterface for TUSDToken {
    fn allowance(env: Env, from: Address, spender: Address) -> i128 {
        let entry: AllowanceEntry = env
            .storage()
            .persistent()
            .get(&DataKey::Allowance(from, spender))
            .unwrap_or(AllowanceEntry {
                amount: 0,
                live_until_ledger: 0,
            });
        if env.ledger().sequence() > entry.live_until_ledger {
            return 0;
        }
        entry.amount
    }

    fn approve(env: Env, from: Address, _spender: Address, amount: i128, live_until_ledger: u32) {
        from.require_auth();
        if amount < 0 {
            panic!("negative amount");
        }
        let key = DataKey::Allowance(from, _spender);
        env.storage().persistent().set(
            &key,
            &AllowanceEntry {
                amount,
                live_until_ledger,
            },
        );
        env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
    }

    fn balance(env: Env, id: Address) -> i128 {
        env.storage()
            .persistent()
            .get(&DataKey::Balance(id))
            .unwrap_or(0)
    }

    fn transfer(env: Env, from: Address, to: MuxedAddress, amount: i128) {
        from.require_auth();
        Self::move_balance(&env, &from, &to.address(), amount);
    }

    fn transfer_from(env: Env, spender: Address, from: Address, to: Address, amount: i128) {
        spender.require_auth();
        Self::check_allowance(&env, &from, &spender, amount);
        Self::move_balance(&env, &from, &to, amount);
    }

    fn burn(env: Env, from: Address, amount: i128) {
        from.require_auth();
        if amount < 0 {
            panic!("negative amount");
        }
        let key = DataKey::Balance(from.clone());
        let bal: i128 = env.storage().persistent().get(&key).unwrap_or(0);
        if bal < amount {
            panic!("insufficient balance");
        }
        env.storage().persistent().set(&key, &(bal - amount));
        env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
    }

    fn burn_from(env: Env, spender: Address, from: Address, amount: i128) {
        spender.require_auth();
        Self::check_allowance(&env, &from, &spender, amount);
        Self::burn(env, from, amount);
    }

    fn decimals(_env: Env) -> u32 {
        7
    }

    fn name(env: Env) -> String {
        String::from_str(&env, "Test USDC (TUSD)")
    }

    fn symbol(env: Env) -> String {
        String::from_str(&env, "TUSD")
    }
}