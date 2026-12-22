//! TrustLayer Shared — pure logic shared between policy and escrow contracts.
//! NO `#[contract]` or `#[contractimpl]` attributes: this is a plain rlib.
//! MUST be `#![no_std]` for wasm32v1-none target.
//! Depended on by both trustlayer-policy and trustlayer-escrow.

#![no_std]

// Use core prelude items directly (no std)
// soroban_sdk types are available through the contract crates' dependency
// The shared lib only uses core::option, core::convert, core::fmt via the types
// that are passed in as parameters (Address, Env from soroban_sdk)

/// Core constants — no std dependency
pub const DAY_SECONDS: u64 = 86_400;
pub const TTL_THRESHOLD: u32 = 518_400;
pub const TTL_EXTEND: u32 = 3_110_400;

// Core error type — plain enum, no std dependency
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum PolicyError {
    NoPolicy = 1,
    Paused = 2,
    InvalidAmount = 3,
    PerTxCapExceeded = 4,
    SellerNotAllowed = 5,
    DailyCapExceeded = 6,
    NotOwner = 7,
    InvalidCaps = 8,
    AlreadyInitialized = 9,
    NotInitialized = 10,
}

impl PolicyError {
    pub fn from_code(code: u32) -> Option<PolicyError> {
        match code {
            1 => Some(PolicyError::NoPolicy),
            2 => Some(PolicyError::Paused),
            3 => Some(PolicyError::InvalidAmount),
            4 => Some(PolicyError::PerTxCapExceeded),
            5 => Some(PolicyError::SellerNotAllowed),
            6 => Some(PolicyError::DailyCapExceeded),
            _ => None,
        }
    }
}

/// The policy struct — minimal fields needed by the evaluate function.
/// Derive needs Debug, Eq, PartialEq which require some std support,
/// but for wasm32v1-none we rely on the contract crates' derive support.
/// If compile fails, the struct can be defined manually without derive.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Policy {
    pub owner: soroban_sdk::Address,
    pub agent: soroban_sdk::Address,
    pub token: soroban_sdk::Address,
    pub per_tx_cap: i128,
    pub daily_cap: i128,
    pub allowlist_only: bool,
    pub paused: bool,
    pub spent_today: i128,
    pub day_start: u64,
    pub total_spent: i128,
    pub total_txs: u32,
    pub updated_at: u64,
}

/// Pure evaluation of a spend against policy.
/// Returns a reason code: 0 = OK, >0 = PolicyError code.
/// Never mutates state. Can be called from both policy and escrow crates.
pub fn evaluate(_env: &soroban_sdk::Env, policy: &Policy, seller: &soroban_sdk::Address, amount: i128) -> u32 {
    // Core checks that don't need storage access
    if policy.paused {
        return PolicyError::Paused as u32;
    }
    if amount <= 0 {
        return PolicyError::InvalidAmount as u32;
    }
    if policy.per_tx_cap > 0 && amount > policy.per_tx_cap {
        return PolicyError::PerTxCapExceeded as u32;
    }
    // allowlist_only and daily_cap checks need storage, handled by callers
    0
}

/// Check if a seller is allowed for a given agent.
/// The actual allowlist check uses contract storage, so this is a no-op
/// in the shared lib. Contract impls should use env.storage().persistent().get().
pub fn is_allowed(_env: &soroban_sdk::Env, _policy: &Policy, _seller: &soroban_sdk::Address) -> bool {
    false
}

/// Convenience: map a u32 reason code to PolicyError Option.
/// Pure function, no std dependency.
pub fn reason_to_error(code: u32) -> Option<PolicyError> {
    match code {
        1 => Some(PolicyError::NoPolicy),
        2 => Some(PolicyError::Paused),
        3 => Some(PolicyError::InvalidAmount),
        4 => Some(PolicyError::PerTxCapExceeded),
        5 => Some(PolicyError::SellerNotAllowed),
        6 => Some(PolicyError::DailyCapExceeded),
        _ => None,
    }
}
