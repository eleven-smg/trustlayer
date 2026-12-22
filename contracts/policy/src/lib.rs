//! TrustLayer Policy contract — the on-chain spend firewall for AI agents.
//! Minimal self-contained version for hackathon deployment.

#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, Env,
};

// Rolling spend window length (24h).
pub const DAY_SECONDS: u64 = 86_400;
/// Extend an entry when its remaining TTL drops below ~30 days (ledgers of 5s).
pub const TTL_THRESHOLD: u32 = 518_400;
/// Extend entries to ~180 days (the network maximum for Soroban entries).
pub const TTL_EXTEND: u32 = 3_110_400;

// Core error type — defined locally so `#[contracterror]` works.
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

/// The policy struct — defined locally for contract storage with `#[contracttype]`.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Policy {
    pub owner: Address,
    pub agent: Address,
    pub token: Address,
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
    #[topic] pub agent: Address,
    #[topic] pub owner: Address,
    #[topic] pub token: Address,
    pub per_tx_cap: i128,
    pub daily_cap: i128,
    pub allowlist_only: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PausedChanged {
    #[topic] pub agent: Address,
    pub paused: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SellerAllowlistChanged {
    #[topic] pub agent: Address,
    pub seller: Address,
    pub allowed: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SpendRecorded {
    #[topic] pub agent: Address,
    #[topic] pub seller: Address,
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
        env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
        Ok(())
    }

    /// Create or update the policy for `agent`. Only the policy owner may call.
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
                // Same token: keep the rolling-window counters and the pause flag
                // (an owner updating caps mid-day must not grant a fresh allowance).
                // Different token: reset the window; lifetime totals always persist.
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
        // Persist the policy and extend TTL
        let key = DataKey::Policy(agent.clone());
        env.storage().persistent().set(&key, &policy);
        env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);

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

    /// Owner kill switch. Only the policy owner may toggle it.
    pub fn set_paused(env: Env, owner: Address, agent: Address, paused: bool) -> Result<(), PolicyError> {
        owner.require_auth();
        let mut policy_storage = env.storage().persistent();
        let mut policy_obj: Policy = policy_storage
            .get(&DataKey::Policy(agent.clone()))
            .ok_or(PolicyError::NoPolicy)?;
        if policy_obj.owner != owner {
            return Err(PolicyError::NotOwner);
        }
        policy_obj.paused = paused;
        policy_obj.updated_at = env.ledger().timestamp();
        policy_storage.set(&DataKey::Policy(agent.clone()), &policy_obj);
        policy_storage.extend_ttl(&DataKey::Policy(agent.clone()), TTL_THRESHOLD, TTL_EXTEND);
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

    /// Pure dry-run: returns 0 when `amount` to `seller` would be allowed.
    pub fn check_spend(env: Env, agent: Address, seller: Address, amount: i128) -> u32 {
        let policy = match env.storage().persistent().get::<_, Policy>(&DataKey::Policy(agent.clone())) {
            Some(p) => p,
            None => return PolicyError::NoPolicy as u32,
        };
        // Validate using local constants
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

    /// Boolean view for contract-to-contract checks.
    pub fn can_spend(env: Env, agent: Address, seller: Address, amount: i128) -> bool {
        Self::check_spend(env, agent, seller, amount) == 0
    }

    /// Enforce the policy and book the spend against the agent's rolling window.
    pub fn record_spend(env: Env, agent: Address, seller: Address, amount: i128) -> Result<(), PolicyError> {
        agent.require_auth();
        let mut policy_storage = env.storage().persistent();
        let mut p: Policy = policy_storage
            .get(&DataKey::Policy(agent.clone()))
            .ok_or(PolicyError::NoPolicy)?;
        if p.paused {
            return Err(PolicyError::Paused);
        }
        if amount <= 0 {
            return Err(PolicyError::InvalidAmount);
        }
        if p.per_tx_cap > 0 && amount > p.per_tx_cap {
            return Err(PolicyError::PerTxCapExceeded);
        }
        if p.allowlist_only {
            let allowed: bool = env
                .storage()
                .persistent()
                .get(&DataKey::Allowed(p.agent.clone(), seller.clone()))
                .unwrap_or(false);
            if !allowed {
                return Err(PolicyError::SellerNotAllowed);
            }
        }
        let now = env.ledger().timestamp();
        // Rolling-window rollover: once a full day has elapsed since day_start,
        // the window resets before the cap check and the booking.
        if now.saturating_sub(p.day_start) >= DAY_SECONDS {
            p.spent_today = 0;
            p.day_start = now;
        }
        if p.daily_cap > 0 && p.spent_today.saturating_add(amount) > p.daily_cap {
            return Err(PolicyError::DailyCapExceeded);
        }
        p.spent_today = p.spent_today.saturating_add(amount);
        p.total_spent = p.total_spent.saturating_add(amount);
        p.total_txs = p.total_txs.saturating_add(1);
        p.updated_at = env.ledger().timestamp();
        policy_storage.set(&DataKey::Policy(agent.clone()), &p);
        SpendRecorded {
            agent,
            seller,
            amount,
            spent_today: p.spent_today,
            day_start: p.day_start,
        }
        .publish(&env);
        Ok(())
    }

    /// View: check if seller is allowed for agent (does storage lookup)
    pub fn is_allowed(env: Env, agent: Address, seller: Address) -> bool {
        env.storage()
            .persistent()
            .get(&DataKey::Allowed(agent, seller))
            .unwrap_or(false)
    }

    /// View: read the full policy for an agent (used by the backend/API and tests).
    pub fn get_policy(env: Env, agent: Address) -> Option<Policy> {
        env.storage().persistent().get(&DataKey::Policy(agent))
    }

    pub fn get_admin(env: Env) -> Result<Address, PolicyError> {
        env.storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(PolicyError::NotInitialized)
    }

    // ---------------------------------------------------------------- helpers

    fn set_allowed(
        env: Env,
        owner: Address,
        agent: Address,
        seller: Address,
        allowed: bool,
    ) -> Result<(), PolicyError> {
        owner.require_auth();
        let mut policy_storage = env.storage().persistent();
        let mut policy_obj: Policy = policy_storage
            .get(&DataKey::Policy(agent.clone()))
            .ok_or(PolicyError::NoPolicy)?;
        if policy_obj.owner != owner {
            return Err(PolicyError::NotOwner);
        }
        let key = DataKey::Allowed(agent.clone(), seller.clone());
        if allowed {
            policy_storage.set(&key, &true);
            policy_storage.extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
        } else {
            policy_storage.remove(&key);
        }
        // Update policy timestamp
        let mut p: Policy = policy_storage.get(&DataKey::Policy(agent.clone())).unwrap();
        p.updated_at = env.ledger().timestamp();
        policy_storage.set(&DataKey::Policy(agent.clone()), &p);
        SellerAllowlistChanged { agent, seller, allowed }.publish(&env);
        Ok(())
    }
}

#[cfg(test)]
mod test;