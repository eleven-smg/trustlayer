#![no_std]
//! TrustLayer Policy contract — the on-chain spend firewall for AI agents.
//!
//! One policy per agent address, controlled by an `owner` (the human/treasury that
//! pays the bills) and enforced when the agent spends. The escrow contract calls
//! `record_spend` inside `fund()` so caps, allowlists and the pause switch cannot be
//! bypassed by a misbehaving agent or a buggy backend.
//!
//! Reason codes returned by `check_spend` (and used as `PolicyError` discriminants):
//!   0 OK · 1 NoPolicy · 2 Paused · 3 InvalidAmount · 4 PerTxCapExceeded
//!   5 SellerNotAllowed · 6 DailyCapExceeded

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, Env,
};

/// Rolling spend window length (24h).
pub const DAY_SECONDS: u64 = 86_400;
/// Extend an entry when its remaining TTL drops below ~30 days (ledgers of 5s).
pub const TTL_THRESHOLD: u32 = 518_400;
/// Extend entries to ~180 days (the network maximum for Soroban entries).
pub const TTL_EXTEND: u32 = 3_110_400;

#[contracterror]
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
    /// Map a `check_spend` reason code to a typed error. Codes > 0 only.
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

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Policy {
    pub owner: Address,
    pub agent: Address,
    pub token: Address,
    /// Max amount per single payment. 0 = unlimited.
    pub per_tx_cap: i128,
    /// Max amount per rolling 24h window. 0 = unlimited.
    pub daily_cap: i128,
    /// When true only allow-listed sellers may be paid.
    pub allowlist_only: bool,
    /// Kill switch. When true every spend is rejected.
    pub paused: bool,
    /// Amount spent in the current rolling window.
    pub spent_today: i128,
    /// Start timestamp of the current rolling window.
    pub day_start: u64,
    /// Lifetime spend (informational, never resets).
    pub total_spent: i128,
    /// Lifetime payment count.
    pub total_txs: u32,
    pub updated_at: u64,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Admin,
    Policy(Address),
    Allowed(Address, Address),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicySet {
    #[topic]
    pub agent: Address,
    pub owner: Address,
    pub token: Address,
    pub per_tx_cap: i128,
    pub daily_cap: i128,
    pub allowlist_only: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PausedChanged {
    #[topic]
    pub agent: Address,
    pub paused: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SellerAllowlistChanged {
    #[topic]
    pub agent: Address,
    pub seller: Address,
    pub allowed: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SpendRecorded {
    #[topic]
    pub agent: Address,
    pub seller: Address,
    pub amount: i128,
    pub spent_today: i128,
    pub day_start: u64,
}

#[contract]
pub struct PolicyContract;

#[contractimpl]
impl PolicyContract {
    /// One-time initialisation. `admin` is recorded for transparency/ops.
    pub fn init(env: Env, admin: Address) -> Result<(), PolicyError> {
        admin.require_auth();
        if env.storage().instance().has(&DataKey::Admin) {
            return Err(PolicyError::AlreadyInitialized);
        }
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
        Ok(())
    }

    /// Create or update the policy for `agent`. Only the policy owner may call.
    /// Caps are expressed in the token's base units; `0` means "no cap".
    /// Counters survive updates while the token is unchanged; changing the token resets them.
    pub fn set_policy(
        env: Env,
        owner: Address,
        agent: Address,
        token: Address,
        per_tx_cap: i128,
        daily_cap: i128,
        allowlist_only: bool,
    ) -> Result<(), PolicyError> {
        owner.require_auth();
        if per_tx_cap < 0 || daily_cap < 0 {
            return Err(PolicyError::InvalidCaps);
        }
        let now = env.ledger().timestamp();
        let existing: Option<Policy> = env.storage().persistent().get(&DataKey::Policy(agent.clone()));
        let policy = match existing {
            Some(prev) => {
                if prev.owner != owner {
                    return Err(PolicyError::NotOwner);
                }
                let same_token = prev.token == token;
                Policy {
                    owner: owner.clone(),
                    agent: agent.clone(),
                    token: token.clone(),
                    per_tx_cap,
                    daily_cap,
                    allowlist_only,
                    paused: prev.paused,
                    spent_today: if same_token { prev.spent_today } else { 0 },
                    day_start: if same_token { prev.day_start } else { now },
                    total_spent: prev.total_spent,
                    total_txs: prev.total_txs,
                    updated_at: now,
                }
            }
            None => Policy {
                owner: owner.clone(),
                agent: agent.clone(),
                token: token.clone(),
                per_tx_cap,
                daily_cap,
                allowlist_only,
                paused: false,
                spent_today: 0,
                day_start: now,
                total_spent: 0,
                total_txs: 0,
                updated_at: now,
            },
        };
        Self::save_policy(&env, &policy);
        PolicySet {
            agent,
            owner,
            token,
            per_tx_cap,
            daily_cap,
            allowlist_only,
        }
        .publish(&env);
        Ok(())
    }

    /// Owner kill switch.
    pub fn set_paused(env: Env, owner: Address, agent: Address, paused: bool) -> Result<(), PolicyError> {
        owner.require_auth();
        let mut policy = Self::load_policy(&env, &agent)?;
        if policy.owner != owner {
            return Err(PolicyError::NotOwner);
        }
        policy.paused = paused;
        policy.updated_at = env.ledger().timestamp();
        Self::save_policy(&env, &policy);
        PausedChanged { agent, paused }.publish(&env);
        Ok(())
    }

    /// Add `seller` to the agent's allowlist.
    pub fn allow_seller(env: Env, owner: Address, agent: Address, seller: Address) -> Result<(), PolicyError> {
        Self::set_allowed(env, owner, agent, seller, true)
    }

    /// Remove `seller` from the agent's allowlist.
    pub fn revoke_seller(env: Env, owner: Address, agent: Address, seller: Address) -> Result<(), PolicyError> {
        Self::set_allowed(env, owner, agent, seller, false)
    }

    /// Pure dry-run: returns 0 when `amount` to `seller` would be allowed, otherwise a
    /// reason code (see module docs). Never mutates state — used by `simulatePolicy`.
    pub fn check_spend(env: Env, agent: Address, seller: Address, amount: i128) -> u32 {
        let policy = match env.storage().persistent().get::<_, Policy>(&DataKey::Policy(agent.clone())) {
            Some(p) => p,
            None => return PolicyError::NoPolicy as u32,
        };
        Self::evaluate(&env, &policy, &seller, amount)
    }

    /// Boolean view for contract-to-contract checks.
    pub fn can_spend(env: Env, agent: Address, seller: Address, amount: i128) -> bool {
        Self::check_spend(env, agent, seller, amount) == 0
    }

    /// Enforce the policy and book the spend against the agent's rolling window.
    /// Must be authorised by the agent itself. Called by the escrow on `fund()`.
    pub fn record_spend(env: Env, agent: Address, seller: Address, amount: i128) -> Result<(), PolicyError> {
        agent.require_auth();
        let mut policy = Self::load_policy(&env, &agent)?;
        let code = Self::evaluate(&env, &policy, &seller, amount);
        if code != 0 {
            return Err(PolicyError::from_code(code).unwrap_or(PolicyError::NoPolicy));
        }
        let now = env.ledger().timestamp();
        if now.saturating_sub(policy.day_start) >= DAY_SECONDS {
            // Rolling window elapsed: start a fresh one.
            policy.spent_today = 0;
            policy.day_start = now;
        }
        policy.spent_today = policy.spent_today.saturating_add(amount);
        policy.total_spent = policy.total_spent.saturating_add(amount);
        policy.total_txs = policy.total_txs.saturating_add(1);
        policy.updated_at = now;
        Self::save_policy(&env, &policy);
        SpendRecorded {
            agent,
            seller,
            amount,
            spent_today: policy.spent_today,
            day_start: policy.day_start,
        }
        .publish(&env);
        Ok(())
    }

    // ---------------------------------------------------------------- views

    pub fn get_policy(env: Env, agent: Address) -> Option<Policy> {
        env.storage().persistent().get(&DataKey::Policy(agent))
    }

    pub fn is_allowed(env: Env, agent: Address, seller: Address) -> bool {
        env.storage()
            .persistent()
            .get(&DataKey::Allowed(agent, seller))
            .unwrap_or(false)
    }

    pub fn get_admin(env: Env) -> Result<Address, PolicyError> {
        env.storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(PolicyError::NotInitialized)
    }
}

impl PolicyContract {
    fn set_allowed(
        env: Env,
        owner: Address,
        agent: Address,
        seller: Address,
        allowed: bool,
    ) -> Result<(), PolicyError> {
        owner.require_auth();
        let mut policy = Self::load_policy(&env, &agent)?;
        if policy.owner != owner {
            return Err(PolicyError::NotOwner);
        }
        let key = DataKey::Allowed(agent.clone(), seller.clone());
        if allowed {
            env.storage().persistent().set(&key, &true);
        } else {
            env.storage().persistent().remove(&key);
        }
        env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
        policy.updated_at = env.ledger().timestamp();
        Self::save_policy(&env, &policy);
        SellerAllowlistChanged { agent, seller, allowed }.publish(&env);
        Ok(())
    }

    fn evaluate(env: &Env, policy: &Policy, seller: &Address, amount: i128) -> u32 {
        if policy.paused {
            return PolicyError::Paused as u32;
        }
        if amount <= 0 {
            return PolicyError::InvalidAmount as u32;
        }
        if policy.per_tx_cap > 0 && amount > policy.per_tx_cap {
            return PolicyError::PerTxCapExceeded as u32;
        }
        if policy.allowlist_only {
            let allowed: bool = env
                .storage()
                .persistent()
                .get(&DataKey::Allowed(policy.agent.clone(), seller.clone()))
                .unwrap_or(false);
            if !allowed {
                return PolicyError::SellerNotAllowed as u32;
            }
        }
        if policy.daily_cap > 0 {
            let now = env.ledger().timestamp();
            let spent = if now.saturating_sub(policy.day_start) >= DAY_SECONDS {
                0
            } else {
                policy.spent_today
            };
            if spent.saturating_add(amount) > policy.daily_cap {
                return PolicyError::DailyCapExceeded as u32;
            }
        }
        0
    }

    fn load_policy(env: &Env, agent: &Address) -> Result<Policy, PolicyError> {
        env.storage()
            .persistent()
            .get(&DataKey::Policy(agent.clone()))
            .ok_or(PolicyError::NoPolicy)
    }

    fn save_policy(env: &Env, policy: &Policy) {
        let key = DataKey::Policy(policy.agent.clone());
        env.storage().persistent().set(&key, policy);
        env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
    }
}

#[cfg(test)]
mod test;
