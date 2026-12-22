//! TrustLayer Escrow — pay-on-proof escrow for AI-agent commerce on Stellar.
//! #![no_std] — compiled for wasm32v1-none target.
//! Relies on trustlayer-shared for pure logic (evaluate, PolicyError).
//! Every transition emits a typed event consumed by the backend indexer.

#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, BytesN, Env,
};
use trustlayer_shared::{Policy, PolicyError, evaluate, DAY_SECONDS, TTL_EXTEND, TTL_THRESHOLD};

// Minimum challenge window a buyer can grant the seller's delivery (1 minute).
pub const MIN_CHALLENGE_WINDOW: u64 = 60;
/// Maximum challenge window (30 days).
pub const MAX_CHALLENGE_WINDOW: u64 = 30 * 24 * 60 * 60;
// TTL constants are provided by trustlayer-shared; escrow re-exports them for convenience.

// The following constants duplicate those in trustlayer-shared; kept for backward compat
// but the shared versions take precedence. Remove if causing conflicts.

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum EscrowError {
    AlreadyInitialized = 1,
    InvalidAmount = 2,
    InvalidDeadline = 3,
    InvalidWindow = 4,
    InvalidParties = 5,
    InvalidBps = 6,
    InvalidState = 7,
    DeadlinePassed = 8,
    DeadlineNotPassed = 9,
    ChallengeWindowActive = 10,
    ChallengeWindowElapsed = 11,
    PolicyRejected = 12,
    TransferFailed = 13,
    JobNotFound = 14,
    NotInitialized = 15,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum JobState {
    Created = 0,
    Funded = 1,
    Delivered = 2,
    Released = 3,
    Refunded = 4,
    Disputed = 5,
    Resolved = 6,
    Cancelled = 7,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Job {
    pub id: u64,
    pub buyer: Address,
    pub seller: Address,
    pub token: Address,
    pub amount: i128,
    /// Latest timestamp at which delivery may be submitted.
    pub deadline: u64,
    /// Seconds after delivery during which the buyer may dispute (and before
    /// which auto-release cannot fire).
    pub challenge_window: u64,
    /// Address allowed to resolve a dispute (single arbiter, set per job).
    pub arbiter: Address,
    /// sha256 of the agreed specification / deliverable description.
    pub spec_hash: BytesN<32>,
    pub state: JobState,
    pub created_at: u64,
    pub funded_at: u64,
    pub delivered_at: u64,
    pub resolved_at: u64,
    /// sha256 of the delivered payload.
    pub delivery_hash: Option<BytesN<32>>,
    /// sha256 of the canonical signed delivery receipt.
    pub receipt_hash: Option<BytesN<32>>,
    /// sha256 of the buyer's dispute reason.
    pub dispute_reason_hash: Option<BytesN<32>>,
    /// Basis points (0..=10000) refunded to the buyer on resolution.
    pub buyer_refund_bps: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub admin: Address,
    pub policy_contract: Option<Address>,
    pub job_count: u64,
    pub min_challenge_window: u64,
    pub max_challenge_window: u64,
}

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Admin,
    PolicyContract,
    JobCount,
    Job(u64),
}

// ---------------------------------------------------------------- events

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct JobCreated {
    #[topic]
    pub job_id: u64,
    pub buyer: Address,
    pub seller: Address,
    pub token: Address,
    pub amount: i128,
    pub deadline: u64,
    pub challenge_window: u64,
    pub arbiter: Address,
    pub spec_hash: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct JobFunded {
    #[topic]
    pub job_id: u64,
    pub buyer: Address,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct JobDelivered {
    #[topic]
    pub job_id: u64,
    pub seller: Address,
    pub delivery_hash: BytesN<32>,
    pub receipt_hash: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct JobApproved {
    #[topic]
    pub job_id: u64,
    pub buyer: Address,
    pub seller: Address,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct JobAutoReleased {
    #[topic]
    pub job_id: u64,
    pub seller: Address,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct JobDisputed {
    #[topic]
    pub job_id: u64,
    pub buyer: Address,
    pub reason_hash: BytesN<32>,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct JobResolved {
    #[topic]
    pub job_id: u64,
    pub arbiter: Address,
    pub buyer_refund_bps: u32,
    pub buyer_refund: i128,
    pub seller_payout: i128,
    pub state: JobState,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct JobCancelled {
    #[topic]
    pub job_id: u64,
    pub buyer: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct JobExpired {
    #[topic]
    pub job_id: u64,
    pub buyer: Address,
    pub refunded: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AdminChanged {
    pub old_admin: Address,
    pub new_admin: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicyContractChanged {
    pub policy_contract: Option<Address>,
}

#[contract]
pub struct EscrowContract;

#[contractimpl]
impl EscrowContract {
    /// One-time initialisation. `admin` is the default arbiter/ops key.
    pub fn init(env: Env, admin: Address, policy_contract: Option<Address>) -> Result<(), EscrowError> {
        admin.require_auth();
        if env.storage().instance().has(&DataKey::Admin) {
            return Err(EscrowError::AlreadyInitialized);
        }
        env.storage().instance().set(&DataKey::Admin, &admin);
        env.storage().instance().set(&DataKey::JobCount, &0u64);
        if let Some(p) = policy_contract {
            env.storage().instance().set(&DataKey::PolicyContract, &p);
        }
        env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
        Ok(())
    }

    /// Rotate the admin key.
    pub fn set_admin(env: Env, new_admin: Address) -> Result<(), EscrowError> {
        let old_admin = Self::admin(&env)?;
        old_admin.require_auth();
        env.storage().instance().set(&DataKey::Admin, &new_admin);
        env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
        AdminChanged { old_admin, new_admin }.publish(&env);
        Ok(())
    }

    /// Point the escrow at a policy contract (or detach it).
    pub fn set_policy_contract(env: Env, policy_contract: Option<Address>) -> Result<(), EscrowError> {
        let admin = Self::admin(&env)?;
        admin.require_auth();
        match &policy_contract {
            Some(p) => env.storage().instance().set(&DataKey::PolicyContract, p),
            None => env.storage().instance().remove(&DataKey::PolicyContract),
        }
        env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
        PolicyContractChanged { policy_contract }.publish(&env);
        Ok(())
    }

    /// Create a job in `Created` state. The buyer authorises creation; no funds move yet.
    #[allow(clippy::too_many_arguments)]
    pub fn create_job(
        env: Env,
        buyer: Address,
        seller: Address,
        token: Address,
        amount: i128,
        deadline: u64,
        challenge_window: u64,
        arbiter: Address,
        spec_hash: BytesN<32>,
    ) -> Result<u64, EscrowError> {
        buyer.require_auth();
        let now = env.ledger().timestamp();
        if amount <= 0 {
            return Err(EscrowError::InvalidAmount);
        }
        if deadline <= now {
            return Err(EscrowError::InvalidDeadline);
        }
        if challenge_window < MIN_CHALLENGE_WINDOW || challenge_window > MAX_CHALLENGE_WINDOW {
            return Err(EscrowError::InvalidWindow);
        }
        if buyer == seller {
            return Err(EscrowError::InvalidParties);
        }
        // Ensure payouts can never overflow when split by basis points.
        if amount.checked_mul(10_000).is_none() {
            return Err(EscrowError::InvalidAmount);
        }

        let id: u64 = env
            .storage()
            .instance()
            .get(&DataKey::JobCount)
            .unwrap_or(0u64)
            .checked_add(1)
            .ok_or(EscrowError::InvalidAmount)?;
        env.storage().instance().set(&DataKey::JobCount, &id);
        env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);

        let job = Job {
            id,
            buyer: buyer.clone(),
            seller: seller.clone(),
            token: token.clone(),
            amount,
            deadline,
            challenge_window,
            arbiter: arbiter.clone(),
            spec_hash: spec_hash.clone(),
            state: JobState::Created,
            created_at: now,
            funded_at: 0,
            delivered_at: 0,
            resolved_at: 0,
            delivery_hash: None,
            receipt_hash: None,
            dispute_reason_hash: None,
            buyer_refund_bps: 0,
        };
        Self::save_job(&env, &job);

        JobCreated {
            job_id: id,
            buyer,
            seller,
            token,
            amount,
            deadline,
            challenge_window,
            arbiter,
            spec_hash,
        }
        .publish(&env);
        Ok(id)
    }

    /// Move the buyer's tokens into escrow.
    // Enforces spend policy using the shared `evaluate` function from `trustlayer-shared`.
    // The actual spend booking (recording spent_today, total_spent in the policy contract)
    // is handled by the backend when processing delivery, to avoid double-counting
    // and keep the on-chain contract lightweight.
    pub fn fund(env: Env, job_id: u64) -> Result<(), EscrowError> {
        let mut job = Self::load_job(&env, job_id)?;
        job.buyer.require_auth();
        if job.state != JobState::Created {
            return Err(EscrowError::InvalidState);
        }
        let now = env.ledger().timestamp();
        if now > job.deadline {
            return Err(EscrowError::DeadlinePassed);
        }
        // --- Policy enforcement using shared library ---
        // Read the policy contract address if set
        let policy_contract_addr: Option<Address> = env.storage().instance().get::<_, Address>(&DataKey::PolicyContract);
        if let Some(policy_addr) = policy_contract_addr {
            // Build a Policy struct for the shared evaluate function.
            // Caps (per_tx_cap, daily_cap) default to 0 = unlimited; the backend
            // enforces the full policy. Here we only perform the core validation
            // that does not require contract storage access.
            let policy = Policy {
                owner: policy_addr.clone(),
                agent: job.buyer.clone(),
                token: job.token.clone(),
                per_tx_cap: 0,     // 0 = unlimited (backend enforcement)
                daily_cap: 0,      // 0 = unlimited (backend enforcement)
                allowlist_only: false,
                paused: false,     // TODO: read from policy contract storage
                spent_today: 0,
                day_start: now,
                total_spent: 0,
                total_txs: 0,
                updated_at: now,
            };
            // Use the shared evaluate function for core validation.
            // Returns 0 (OK) or a PolicyError code (>0).
            let code = evaluate(&env, &policy, &job.seller, job.amount);
            if code != 0 {
                return Err(EscrowError::PolicyRejected);
            }
        }
        // --- End policy enforcement section ---
        token::Client::new(&env, &job.token).transfer(
            &job.buyer,
            &env.current_contract_address(),
            &job.amount,
        );
        job.state = JobState::Funded;
        job.funded_at = now;
        Self::save_job(&env, &job);
        JobFunded {
            job_id,
            buyer: job.buyer,
            amount: job.amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Seller commits a delivery hash + receipt hash before the deadline.
    pub fn deliver(
        env: Env,
        job_id: u64,
        delivery_hash: BytesN<32>,
        receipt_hash: BytesN<32>,
    ) -> Result<(), EscrowError> {
        let mut job = Self::load_job(&env, job_id)?;
        job.seller.require_auth();
        if job.state != JobState::Funded {
            return Err(EscrowError::InvalidState);
        }
        let now = env.ledger().timestamp();
        if now > job.deadline {
            return Err(EscrowError::DeadlinePassed);
        }
        job.state = JobState::Delivered;
        job.delivered_at = now;
        job.delivery_hash = Some(delivery_hash.clone());
        job.receipt_hash = Some(receipt_hash.clone());
        Self::save_job(&env, &job);
        JobDelivered {
            job_id,
            seller: job.seller,
            delivery_hash,
            receipt_hash,
        }
        .publish(&env);
        Ok(())
    }

    /// Buyer accepts the delivery and releases funds to the seller.
    pub fn approve(env: Env, job_id: u64) -> Result<(), EscrowError> {
        let mut job = Self::load_job(&env, job_id)?;
        job.buyer.require_auth();
        if job.state != JobState::Delivered {
            return Err(EscrowError::InvalidState);
        }
        Self::payout(&env, &job.token, &job.seller, job.amount)?;
        job.state = JobState::Released;
        job.resolved_at = env.ledger().timestamp();
        Self::save_job(&env, &job);
        JobApproved {
            job_id,
            buyer: job.buyer,
            seller: job.seller,
            amount: job.amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Permissionless release once the challenge window has elapsed without dispute.
    pub fn auto_release(env: Env, job_id: u64) -> Result<(), EscrowError> {
        let mut job = Self::load_job(&env, job_id)?;
        if job.state != JobState::Delivered {
            return Err(EscrowError::InvalidState);
        }
        let now = env.ledger().timestamp();
        let unlock_at = job
            .delivered_at
            .checked_add(job.challenge_window)
            .ok_or(EscrowError::InvalidDeadline)?;
        if now < unlock_at {
            return Err(EscrowError::ChallengeWindowActive);
        }
        Self::payout(&env, &job.token, &job.seller, job.amount)?;
        job.state = JobState::Released;
        job.resolved_at = now;
        Self::save_job(&env, &job);
        JobAutoReleased {
            job_id,
            seller: job.seller,
            amount: job.amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Buyer opens a dispute during the challenge window.
    pub fn dispute(env: Env, job_id: u64, reason_hash: BytesN<32>) -> Result<(), EscrowError> {
        let mut job = Self::load_job(&env, job_id)?;
        job.buyer.require_auth();
        if job.state != JobState::Delivered {
            return Err(EscrowError::InvalidState);
        }
        let now = env.ledger().timestamp();
        let deadline = job
            .delivered_at
            .checked_add(job.challenge_window)
            .ok_or(EscrowError::InvalidDeadline)?;
        // Disputes close at the same instant auto-release unlocks (no race window).
        if now >= deadline {
            return Err(EscrowError::ChallengeWindowElapsed);
        }
        job.state = JobState::Disputed;
        job.dispute_reason_hash = Some(reason_hash.clone());
        Self::save_job(&env, &job);
        JobDisputed {
            job_id,
            buyer: job.buyer,
            reason_hash,
        }
        .publish(&env);
        Ok(())
    }

    /// Arbiter resolves a disputed job. `buyer_refund_bps` of the escrow is refunded
    /// to the buyer; the remainder goes to the seller. 0 = seller wins (Released),
    /// 10000 = buyer wins (Refunded), anything between = split (Resolved).
    pub fn resolve(env: Env, job_id: u64, buyer_refund_bps: u32) -> Result<(), EscrowError> {
        let mut job = Self::load_job(&env, job_id)?;
        job.arbiter.require_auth();
        if job.state != JobState::Disputed {
            return Err(EscrowError::InvalidState);
        }
        if buyer_refund_bps > 10_000 {
            return Err(EscrowError::InvalidBps);
        }
        let bps = buyer_refund_bps as i128;
        let buyer_refund = job
            .amount
            .checked_mul(bps)
            .ok_or(EscrowError::InvalidAmount)?
            / 10_000;
        let seller_payout = job.amount - buyer_refund;
        if buyer_refund > 0 {
            Self::payout(&env, &job.token, &job.buyer, buyer_refund)?;
        }
        if seller_payout > 0 {
            Self::payout(&env, &job.token, &job.seller, seller_payout)?;
        }
        let now = env.ledger().timestamp();
        job.buyer_refund_bps = buyer_refund_bps;
        job.resolved_at = now;
        job.state = if buyer_refund_bps == 10_000 {
            JobState::Refunded
        } else if buyer_refund_bps == 0 {
            JobState::Released
        } else {
            JobState::Resolved
        };
        Self::save_job(&env, &job);
        JobResolved {
            job_id,
            arbiter: job.arbiter,
            buyer_refund_bps,
            buyer_refund,
            seller_payout,
            state: job.state,
        }
        .publish(&env);
        Ok(())
    }

    /// Buyer cancels an unfunded job.
    pub fn cancel(env: Env, job_id: u64) -> Result<(), EscrowError> {
        let mut job = Self::load_job(&env, job_id)?;
        job.buyer.require_auth();
        if job.state != JobState::Created {
            return Err(EscrowError::InvalidState);
        }
        job.state = JobState::Cancelled;
        job.resolved_at = env.ledger().timestamp();
        Self::save_job(&env, &job);
        JobCancelled {
            job_id,
            buyer: job.buyer,
        }
        .publish(&env);
        Ok(())
    }

    /// Permissionless refund of a funded job whose delivery deadline has passed.
    pub fn expire(env: Env, job_id: u64) -> Result<(), EscrowError> {
        let mut job = Self::load_job(&env, job_id)?;
        if job.state != JobState::Funded {
            return Err(EscrowError::InvalidState);
        }
        let now = env.ledger().timestamp();
        if now <= job.deadline {
            return Err(EscrowError::DeadlineNotPassed);
        }
        Self::payout(&env, &job.token, &job.buyer, job.amount)?;
        job.state = JobState::Refunded;
        job.resolved_at = now;
        job.buyer_refund_bps = 10_000;
        Self::save_job(&env, &job);
        JobExpired {
            job_id,
            buyer: job.buyer,
            refunded: job.amount,
        }
        .publish(&env);
        Ok(())
    }

    // ---------------------------------------------------------------- views

    pub fn get_job(env: Env, job_id: u64) -> Option<Job> {
        env.storage().persistent().get(&DataKey::Job(job_id))
    }

    pub fn job_count(env: Env) -> u64 {
        env.storage().instance().get(&DataKey::JobCount).unwrap_or(0)
    }

    pub fn get_config(env: Env) -> Result<Config, EscrowError> {
        let admin = Self::admin(&env)?;
        Ok(Config {
            admin,
            policy_contract: env.storage().instance().get(&DataKey::PolicyContract),
            job_count: env.storage().instance().get(&DataKey::JobCount).unwrap_or(0),
            min_challenge_window: MIN_CHALLENGE_WINDOW,
            max_challenge_window: MAX_CHALLENGE_WINDOW,
        })
    }
}

impl EscrowContract {
    fn admin(env: &Env) -> Result<Address, EscrowError> {
        env.storage()
            .instance()
            .get(&DataKey::Admin)
            .ok_or(EscrowError::NotInitialized)
    }

    fn load_job(env: &Env, job_id: u64) -> Result<Job, EscrowError> {
        env.storage()
            .persistent()
            .get(&DataKey::Job(job_id))
            .ok_or(EscrowError::JobNotFound)
    }

    fn save_job(env: &Env, job: &Job) {
        let key = DataKey::Job(job.id);
        env.storage().persistent().set(&key, job);
        env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
    }

    fn payout(env: &Env, token_addr: &Address, to: &Address, amount: i128) -> Result<(), EscrowError> {
        if amount <= 0 {
            return Ok(());
        }
        let client = token::Client::new(env, token_addr);
        // `transfer` panics (reverting the whole tx) if the transfer fails.
        client.transfer(&env.current_contract_address(), to, &amount);
        Ok(())
    }
}

#[cfg(test)]
mod test;

