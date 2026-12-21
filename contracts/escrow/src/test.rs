#![cfg(test)]
extern crate std;

use super::*;
use soroban_sdk::testutils::{Address as _, Events as _, Ledger as _};
use soroban_sdk::{token, BytesN, Env, Symbol, TryFromVal};
use trustlayer_policy::{PolicyContract, PolicyContractClient};

const AMOUNT: i128 = 10_000_000; // 1.0 TUSD (7 decimals)
const WINDOW: u64 = 3_600; // 1 hour challenge window for tests
const START: u64 = 1_000_000;
const DAY: u64 = 86_400;

struct Setup {
    env: Env,
    escrow: Address,
    policy: Address,
    admin: Address,
    owner: Address,
    buyer: Address,
    seller: Address,
    token: Address,
}

fn hash(env: &Env, byte: u8) -> BytesN<32> {
    BytesN::from_array(env, &[byte; 32])
}

fn setup_with_policy(per_tx_cap: i128, daily_cap: i128, allowlist_only: bool) -> Setup {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(START);
    let admin = Address::generate(&env);
    let owner = Address::generate(&env);
    let buyer = Address::generate(&env);
    let seller = Address::generate(&env);
    let token_admin = Address::generate(&env);

    let sac = env.register_stellar_asset_contract_v2(token_admin);
    let token = sac.address();
    token::StellarAssetClient::new(&env, &token).mint(&buyer, &(AMOUNT * 100));

    let escrow = env.register(EscrowContract, ());
    let policy = env.register(PolicyContract, ());
    EscrowContractClient::new(&env, &escrow).init(&admin, &Some(policy.clone()));
    let p = PolicyContractClient::new(&env, &policy);
    p.init(&admin);
    p.set_policy(&owner, &buyer, &token, &per_tx_cap, &daily_cap, &allowlist_only);

    Setup {
        env,
        escrow,
        policy,
        admin,
        owner,
        buyer,
        seller,
        token,
    }
}

fn setup() -> Setup {
    setup_with_policy(AMOUNT * 5, AMOUNT * 20, false)
}

fn escrow<'a>(s: &'a Setup) -> EscrowContractClient<'a> {
    EscrowContractClient::new(&s.env, &s.escrow)
}

fn policy<'a>(s: &'a Setup) -> PolicyContractClient<'a> {
    PolicyContractClient::new(&s.env, &s.policy)
}

fn balance(s: &Setup, who: &Address) -> i128 {
    token::Client::new(&s.env, &s.token).balance(who)
}

fn escrow_balance(s: &Setup) -> i128 {
    balance(s, &s.escrow)
}

fn create_job_with(s: &Setup, amount: i128, deadline: u64, window: u64) -> u64 {
    escrow(s).create_job(
        &s.buyer,
        &s.seller,
        &s.token,
        &amount,
        &deadline,
        &window,
        &s.admin,
        &hash(&s.env, 1),
    )
}

fn create_job(s: &Setup) -> u64 {
    create_job_with(s, AMOUNT, START + DAY, WINDOW)
}

fn funded_job(s: &Setup) -> u64 {
    let id = create_job(s);
    escrow(s).fund(&id);
    id
}

fn delivered_job(s: &Setup) -> u64 {
    let id = funded_job(s);
    escrow(s).deliver(&id, &hash(&s.env, 0xaa), &hash(&s.env, 0xbb));
    id
}

fn code_of<T: core::fmt::Debug>(r: Result<Result<T, EscrowError>, impl core::fmt::Debug>) -> u32 {
    match r {
        Err(Ok(e)) => e as u32,
        other => panic!("expected contract error, got {:?}", other),
    }
}

// ------------------------------------------------------------------ init

#[test]
fn init_sets_config_and_rejects_second_init() {
    let s = setup();
    let cfg = escrow(&s).get_config();
    assert_eq!(cfg.admin, s.admin);
    assert_eq!(cfg.policy_contract, Some(s.policy.clone()));
    assert_eq!(cfg.job_count, 0);
    assert_eq!(cfg.min_challenge_window, MIN_CHALLENGE_WINDOW);
    assert_eq!(cfg.max_challenge_window, MAX_CHALLENGE_WINDOW);
    let res = escrow(&s).try_init(&s.admin, &None);
    assert_eq!(code_of(res), EscrowError::AlreadyInitialized as u32);
}

#[test]
fn set_admin_rotates_admin_and_set_policy_contract_detaches() {
    let s = setup();
    let new_admin = Address::generate(&s.env);
    escrow(&s).set_admin(&new_admin);
    assert_eq!(escrow(&s).get_config().admin, new_admin);
    escrow(&s).set_policy_contract(&None);
    assert_eq!(escrow(&s).get_config().policy_contract, None);
    // Without a policy contract funding is not gated by the policy engine.
    let id = create_job(&s);
    escrow(&s).fund(&id);
    assert_eq!(escrow(&s).get_job(&id).unwrap().state, JobState::Funded);
}

// ------------------------------------------------------------ happy path

#[test]
fn happy_path_create_fund_deliver_approve() {
    let s = setup();
    let buyer_before = balance(&s, &s.buyer);

    let id = escrow(&s).create_job(
        &s.buyer,
        &s.seller,
        &s.token,
        &AMOUNT,
        &(START + DAY),
        &WINDOW,
        &s.admin,
        &hash(&s.env, 7),
    );
    assert_eq!(id, 1);
    let job = escrow(&s).get_job(&id).unwrap();
    assert_eq!(job.state, JobState::Created);
    assert_eq!(job.buyer, s.buyer);
    assert_eq!(job.seller, s.seller);
    assert_eq!(job.amount, AMOUNT);
    assert_eq!(job.deadline, START + DAY);
    assert_eq!(job.challenge_window, WINDOW);
    assert_eq!(job.arbiter, s.admin);
    assert_eq!(job.spec_hash, hash(&s.env, 7));
    assert_eq!(job.created_at, START);
    assert_eq!(job.funded_at, 0);
    assert!(job.delivery_hash.is_none());
    assert!(job.receipt_hash.is_none());

    // Fund
    s.env.ledger().set_timestamp(START + 10);
    escrow(&s).fund(&id);
    let job = escrow(&s).get_job(&id).unwrap();
    assert_eq!(job.state, JobState::Funded);
    assert_eq!(job.funded_at, START + 10);
    assert_eq!(balance(&s, &s.buyer), buyer_before - AMOUNT);
    assert_eq!(escrow_balance(&s), AMOUNT);

    // Policy booked the spend
    let p = policy(&s).get_policy(&s.buyer).unwrap();
    assert_eq!(p.spent_today, AMOUNT);
    assert_eq!(p.total_spent, AMOUNT);
    assert_eq!(p.total_txs, 1);

    // Deliver
    s.env.ledger().set_timestamp(START + 20);
    escrow(&s).deliver(&id, &hash(&s.env, 0xaa), &hash(&s.env, 0xbb));
    let job = escrow(&s).get_job(&id).unwrap();
    assert_eq!(job.state, JobState::Delivered);
    assert_eq!(job.delivered_at, START + 20);
    assert_eq!(job.delivery_hash, Some(hash(&s.env, 0xaa)));
    assert_eq!(job.receipt_hash, Some(hash(&s.env, 0xbb)));

    // Approve
    s.env.ledger().set_timestamp(START + 30);
    escrow(&s).approve(&id);
    let job = escrow(&s).get_job(&id).unwrap();
    assert_eq!(job.state, JobState::Released);
    assert_eq!(job.resolved_at, START + 30);
    assert_eq!(balance(&s, &s.seller), AMOUNT);
    assert_eq!(escrow_balance(&s), 0);
    assert_eq!(balance(&s, &s.buyer), buyer_before - AMOUNT);
}

#[test]
fn job_ids_increment_and_count_tracks_them() {
    let s = setup();
    let a = create_job(&s);
    let b = create_job(&s);
    assert_eq!((a, b), (1, 2));
    assert_eq!(escrow(&s).job_count(), 2);
    assert!(escrow(&s).get_job(&99).is_none());
}

// ----------------------------------------------------------- auto release

#[test]
fn auto_release_requires_challenge_window_elapsed() {
    let s = setup();
    let id = delivered_job(&s);
    let delivered_at = escrow(&s).get_job(&id).unwrap().delivered_at;
    let unlock_at = delivered_at + WINDOW;

    s.env.ledger().set_timestamp(unlock_at - 1);
    let res = escrow(&s).try_auto_release(&id);
    assert_eq!(code_of(res), EscrowError::ChallengeWindowActive as u32);
    assert_eq!(escrow(&s).get_job(&id).unwrap().state, JobState::Delivered);

    s.env.ledger().set_timestamp(unlock_at);
    escrow(&s).auto_release(&id);
    let job = escrow(&s).get_job(&id).unwrap();
    assert_eq!(job.state, JobState::Released);
    assert_eq!(job.resolved_at, unlock_at);
    assert_eq!(balance(&s, &s.seller), AMOUNT);
    assert_eq!(escrow_balance(&s), 0);

    // Double release is impossible: the job is no longer Delivered.
    let res = escrow(&s).try_auto_release(&id);
    assert_eq!(code_of(res), EscrowError::InvalidState as u32);
    assert_eq!(balance(&s, &s.seller), AMOUNT);
}

#[test]
fn approve_blocks_double_release() {
    let s = setup();
    let id = delivered_job(&s);
    escrow(&s).approve(&id);
    let res = escrow(&s).try_auto_release(&id);
    assert_eq!(code_of(res), EscrowError::InvalidState as u32);
    let res = escrow(&s).try_approve(&id);
    assert_eq!(code_of(res), EscrowError::InvalidState as u32);
    assert_eq!(balance(&s, &s.seller), AMOUNT);
    assert_eq!(escrow_balance(&s), 0);
}

#[test]
fn auto_release_not_possible_before_delivery() {
    let s = setup();
    let id = funded_job(&s);
    let res = escrow(&s).try_auto_release(&id);
    assert_eq!(code_of(res), EscrowError::InvalidState as u32);
}

// --------------------------------------------------------------- disputes

#[test]
fn dispute_full_refund() {
    let s = setup();
    let buyer_before = balance(&s, &s.buyer);
    let id = delivered_job(&s);
    let delivered_at = escrow(&s).get_job(&id).unwrap().delivered_at;

    s.env.ledger().set_timestamp(delivered_at + 100);
    escrow(&s).dispute(&id, &hash(&s.env, 0xdd));
    let job = escrow(&s).get_job(&id).unwrap();
    assert_eq!(job.state, JobState::Disputed);
    assert_eq!(job.dispute_reason_hash, Some(hash(&s.env, 0xdd)));

    s.env.ledger().set_timestamp(delivered_at + 200);
    escrow(&s).resolve(&id, &10_000);
    let job = escrow(&s).get_job(&id).unwrap();
    assert_eq!(job.state, JobState::Refunded);
    assert_eq!(job.buyer_refund_bps, 10_000);
    assert_eq!(job.resolved_at, delivered_at + 200);
    assert_eq!(balance(&s, &s.buyer), buyer_before);
    assert_eq!(balance(&s, &s.seller), 0);
    assert_eq!(escrow_balance(&s), 0);
}

#[test]
fn dispute_split_resolution_moves_exact_amounts() {
    let s = setup();
    let id = delivered_job(&s);
    escrow(&s).dispute(&id, &hash(&s.env, 0xdd));
    escrow(&s).resolve(&id, &2_500);
    let job = escrow(&s).get_job(&id).unwrap();
    assert_eq!(job.state, JobState::Resolved);
    assert_eq!(job.buyer_refund_bps, 2_500);
    assert_eq!(balance(&s, &s.buyer), AMOUNT * 100 - AMOUNT + AMOUNT / 4);
    assert_eq!(balance(&s, &s.seller), AMOUNT - AMOUNT / 4);
    assert_eq!(escrow_balance(&s), 0);
    // Resolution is final.
    let res = escrow(&s).try_resolve(&id, &0);
    assert_eq!(code_of(res), EscrowError::InvalidState as u32);
}

#[test]
fn dispute_seller_wins_when_arbiter_says_so() {
    let s = setup();
    let id = delivered_job(&s);
    escrow(&s).dispute(&id, &hash(&s.env, 0xdd));
    escrow(&s).resolve(&id, &0);
    let job = escrow(&s).get_job(&id).unwrap();
    assert_eq!(job.state, JobState::Released);
    assert_eq!(balance(&s, &s.seller), AMOUNT);
    assert_eq!(escrow_balance(&s), 0);
}

#[test]
fn dispute_after_challenge_window_is_rejected() {
    let s = setup();
    let id = delivered_job(&s);
    let delivered_at = escrow(&s).get_job(&id).unwrap().delivered_at;
    let unlock_at = delivered_at + WINDOW;

    // One second before unlock: still disputable.
    s.env.ledger().set_timestamp(unlock_at - 1);
    assert_eq!(
        code_of(escrow(&s).try_resolve(&id, &10_000)),
        EscrowError::InvalidState as u32
    );

    // Exactly at unlock: dispute is closed, auto-release is open (no race).
    s.env.ledger().set_timestamp(unlock_at);
    let res = escrow(&s).try_dispute(&id, &hash(&s.env, 0xdd));
    assert_eq!(code_of(res), EscrowError::ChallengeWindowElapsed as u32);
    escrow(&s).auto_release(&id);
    assert_eq!(escrow(&s).get_job(&id).unwrap().state, JobState::Released);
}

#[test]
fn resolve_requires_disputed_state_and_valid_bps() {
    let s = setup();
    let id = delivered_job(&s);
    // Not disputed yet.
    let res = escrow(&s).try_resolve(&id, &5_000);
    assert_eq!(code_of(res), EscrowError::InvalidState as u32);

    escrow(&s).dispute(&id, &hash(&s.env, 0xdd));
    let res = escrow(&s).try_resolve(&id, &10_001);
    assert_eq!(code_of(res), EscrowError::InvalidBps as u32);
    assert_eq!(escrow(&s).get_job(&id).unwrap().state, JobState::Disputed);
}

#[test]
fn cannot_approve_or_deliver_while_disputed() {
    let s = setup();
    let id = delivered_job(&s);
    escrow(&s).dispute(&id, &hash(&s.env, 0xdd));
    assert_eq!(
        code_of(escrow(&s).try_approve(&id)),
        EscrowError::InvalidState as u32
    );
    assert_eq!(
        code_of(escrow(&s).try_deliver(&id, &hash(&s.env, 1), &hash(&s.env, 2))),
        EscrowError::InvalidState as u32
    );
    assert_eq!(
        code_of(escrow(&s).try_dispute(&id, &hash(&s.env, 0xee))),
        EscrowError::InvalidState as u32
    );
}

// ------------------------------------------------------- expiry / cancel

#[test]
fn expire_refunds_buyer_after_deadline() {
    let s = setup();
    let buyer_before = balance(&s, &s.buyer);
    let id = create_job(&s);
    escrow(&s).fund(&id);
    let deadline = escrow(&s).get_job(&id).unwrap().deadline;

    // At the deadline it is not yet expired and delivery is still allowed.
    s.env.ledger().set_timestamp(deadline);
    let res = escrow(&s).try_expire(&id);
    assert_eq!(code_of(res), EscrowError::DeadlineNotPassed as u32);

    s.env.ledger().set_timestamp(deadline + 1);
    let res = escrow(&s).try_deliver(&id, &hash(&s.env, 1), &hash(&s.env, 2));
    assert_eq!(code_of(res), EscrowError::DeadlinePassed as u32);
    escrow(&s).expire(&id);
    let job = escrow(&s).get_job(&id).unwrap();
    assert_eq!(job.state, JobState::Refunded);
    assert_eq!(job.buyer_refund_bps, 10_000);
    assert_eq!(balance(&s, &s.buyer), buyer_before);
    assert_eq!(escrow_balance(&s), 0);
    // Cannot expire twice.
    assert_eq!(
        code_of(escrow(&s).try_expire(&id)),
        EscrowError::InvalidState as u32
    );
}

#[test]
fn deliver_at_exact_deadline_is_allowed() {
    let s = setup();
    let id = create_job(&s);
    escrow(&s).fund(&id);
    let deadline = escrow(&s).get_job(&id).unwrap().deadline;
    s.env.ledger().set_timestamp(deadline);
    escrow(&s).deliver(&id, &hash(&s.env, 1), &hash(&s.env, 2));
    assert_eq!(escrow(&s).get_job(&id).unwrap().state, JobState::Delivered);
}

#[test]
fn expire_ignored_once_delivered() {
    let s = setup();
    let id = delivered_job(&s);
    s.env.ledger().set_timestamp(START + DAY + 100);
    let res = escrow(&s).try_expire(&id);
    assert_eq!(code_of(res), EscrowError::InvalidState as u32);
}

#[test]
fn cancel_only_works_on_unfunded_jobs() {
    let s = setup();
    let id = create_job(&s);
    escrow(&s).cancel(&id);
    assert_eq!(escrow(&s).get_job(&id).unwrap().state, JobState::Cancelled);
    assert_eq!(
        code_of(escrow(&s).try_cancel(&id)),
        EscrowError::InvalidState as u32
    );
    assert_eq!(
        code_of(escrow(&s).try_fund(&id)),
        EscrowError::InvalidState as u32
    );

    let id2 = funded_job(&s);
    assert_eq!(
        code_of(escrow(&s).try_cancel(&id2)),
        EscrowError::InvalidState as u32
    );
    escrow(&s).deliver(&id2, &hash(&s.env, 1), &hash(&s.env, 2));
    assert_eq!(escrow(&s).get_job(&id2).unwrap().state, JobState::Delivered);
}

// ----------------------------------------------------------- input guards

#[test]
fn create_job_validates_inputs() {
    let s = setup();
    let c = escrow(&s);
    let b = &s.buyer;
    let se = &s.seller;
    let t = &s.token;
    let a = &s.admin;
    let h = hash(&s.env, 1);

    assert_eq!(
        code_of(c.try_create_job(b, se, t, &0, &(START + DAY), &WINDOW, a, &h)),
        EscrowError::InvalidAmount as u32
    );
    assert_eq!(
        code_of(c.try_create_job(b, se, t, &-5, &(START + DAY), &WINDOW, a, &h)),
        EscrowError::InvalidAmount as u32
    );
    assert_eq!(
        code_of(c.try_create_job(b, se, t, &AMOUNT, &START, &WINDOW, a, &h)),
        EscrowError::InvalidDeadline as u32
    );
    assert_eq!(
        code_of(c.try_create_job(b, se, t, &AMOUNT, &(START - 1), &WINDOW, a, &h)),
        EscrowError::InvalidDeadline as u32
    );
    assert_eq!(
        code_of(c.try_create_job(b, se, t, &AMOUNT, &(START + DAY), &59, a, &h)),
        EscrowError::InvalidWindow as u32
    );
    assert_eq!(
        code_of(c.try_create_job(
            b,
            se,
            t,
            &AMOUNT,
            &(START + DAY),
            &(MAX_CHALLENGE_WINDOW + 1),
            a,
            &h
        )),
        EscrowError::InvalidWindow as u32
    );
    assert_eq!(
        code_of(c.try_create_job(b, b, t, &AMOUNT, &(START + DAY), &WINDOW, a, &h)),
        EscrowError::InvalidParties as u32
    );
    // Overlarge amounts whose bps math would overflow are rejected.
    assert_eq!(
        code_of(c.try_create_job(
            b,
            se,
            t,
            &(i128::MAX / 2),
            &(START + DAY),
            &WINDOW,
            a,
            &h
        )),
        EscrowError::InvalidAmount as u32
    );
    assert_eq!(c.job_count(), 0);
}

#[test]
fn unknown_job_returns_job_not_found() {
    let s = setup();
    let c = escrow(&s);
    assert_eq!(code_of(c.try_fund(&42)), EscrowError::JobNotFound as u32);
    assert_eq!(
        code_of(c.try_deliver(&42, &hash(&s.env, 1), &hash(&s.env, 2))),
        EscrowError::JobNotFound as u32
    );
    assert!(c.get_job(&42).is_none());
}

#[test]
fn invalid_state_transitions_are_rejected() {
    let s = setup();
    let c = escrow(&s);
    let id = create_job(&s);
    // Can't deliver, approve, dispute before funding.
    assert_eq!(
        code_of(c.try_deliver(&id, &hash(&s.env, 1), &hash(&s.env, 2))),
        EscrowError::InvalidState as u32
    );
    assert_eq!(code_of(c.try_approve(&id)), EscrowError::InvalidState as u32);
    assert_eq!(
        code_of(c.try_dispute(&id, &hash(&s.env, 1))),
        EscrowError::InvalidState as u32
    );
    // Funding twice is rejected.
    c.fund(&id);
    assert_eq!(code_of(c.try_fund(&id)), EscrowError::InvalidState as u32);
    // Can't approve or dispute before delivery.
    assert_eq!(code_of(c.try_approve(&id)), EscrowError::InvalidState as u32);
    assert_eq!(
        code_of(c.try_dispute(&id, &hash(&s.env, 1))),
        EscrowError::InvalidState as u32
    );
    // Delivering twice is rejected.
    c.deliver(&id, &hash(&s.env, 1), &hash(&s.env, 2));
    assert_eq!(
        code_of(c.try_deliver(&id, &hash(&s.env, 3), &hash(&s.env, 4))),
        EscrowError::InvalidState as u32
    );
    // Dispute twice.
    c.dispute(&id, &hash(&s.env, 5));
    assert_eq!(
        code_of(c.try_dispute(&id, &hash(&s.env, 6))),
        EscrowError::InvalidState as u32
    );
}

// ------------------------------------------------------------- auth tests

#[test]
fn state_changing_functions_require_authorization() {
    let s = setup();
    let id = delivered_job(&s);
    let unlock_at = escrow(&s).get_job(&id).unwrap().delivered_at + WINDOW;

    // Drop every mocked authorization: no address has authorised anything.
    s.env.set_auths(&[]);

    assert!(escrow(&s).try_approve(&id).is_err());
    assert!(escrow(&s).try_dispute(&id, &hash(&s.env, 1)).is_err());
    assert!(escrow(&s).try_deliver(&id, &hash(&s.env, 1), &hash(&s.env, 2)).is_err());
    assert!(escrow(&s).try_resolve(&id, &10_000).is_err());
    assert!(escrow(&s).try_cancel(&id).is_err());
    assert!(escrow(&s).try_set_admin(&s.seller).is_err());
    assert!(escrow(&s).try_set_policy_contract(&None).is_err());

    let id2 = create_job(&s);
    assert!(escrow(&s).try_fund(&id2).is_err());
    assert!(escrow(&s)
        .try_create_job(
            &s.buyer,
            &s.seller,
            &s.token,
            &AMOUNT,
            &(START + DAY),
            &WINDOW,
            &s.admin,
            &hash(&s.env, 1)
        )
        .is_err());

    // Permissionless paths still work without any authorization.
    s.env.ledger().set_timestamp(START + DAY + 10);
    escrow(&s).expire(&id2);
    assert_eq!(escrow(&s).get_job(&id2).unwrap().state, JobState::Refunded);

    s.env.ledger().set_timestamp(unlock_at);
    escrow(&s).auto_release(&id);
    assert_eq!(escrow(&s).get_job(&id).unwrap().state, JobState::Released);
}

// ---------------------------------------------------------- policy engine

#[test]
fn fund_rejected_when_per_tx_cap_exceeded() {
    let s = setup_with_policy(AMOUNT, AMOUNT * 10, false);
    let buyer_before = balance(&s, &s.buyer);
    let id = create_job_with(&s, AMOUNT + 1, START + DAY, WINDOW);
    let res = escrow(&s).try_fund(&id);
    assert_eq!(code_of(res), EscrowError::PolicyRejected as u32);
    let job = escrow(&s).get_job(&id).unwrap();
    assert_eq!(job.state, JobState::Created);
    assert_eq!(balance(&s, &s.buyer), buyer_before);
    assert_eq!(escrow_balance(&s), 0);
    let p = policy(&s).get_policy(&s.buyer).unwrap();
    assert_eq!(p.spent_today, 0);
    assert_eq!(p.total_txs, 0);
}

#[test]
fn fund_rejected_when_seller_not_allowlisted_until_owner_allows() {
    let s = setup_with_policy(AMOUNT, AMOUNT * 10, true);
    let id = create_job(&s);
    assert_eq!(
        code_of(escrow(&s).try_fund(&id)),
        EscrowError::PolicyRejected as u32
    );
    assert_eq!(
        policy(&s).check_spend(&s.buyer, &s.seller, &AMOUNT),
        5 // SellerNotAllowed
    );
    policy(&s).allow_seller(&s.owner, &s.buyer, &s.seller);
    assert_eq!(policy(&s).check_spend(&s.buyer, &s.seller, &AMOUNT), 0);
    escrow(&s).fund(&id);
    assert_eq!(escrow(&s).get_job(&id).unwrap().state, JobState::Funded);
}

#[test]
fn fund_rejected_when_paused_then_allowed_after_unpause() {
    let s = setup();
    let id = create_job(&s);
    policy(&s).set_paused(&s.owner, &s.buyer, &true);
    assert_eq!(
        code_of(escrow(&s).try_fund(&id)),
        EscrowError::PolicyRejected as u32
    );
    assert_eq!(escrow(&s).get_job(&id).unwrap().state, JobState::Created);
    policy(&s).set_paused(&s.owner, &s.buyer, &false);
    escrow(&s).fund(&id);
    assert_eq!(escrow(&s).get_job(&id).unwrap().state, JobState::Funded);
}

#[test]
fn daily_cap_is_shared_across_jobs_and_rolls_over() {
    // per-tx 3*AMOUNT, daily 5*AMOUNT
    let s = setup_with_policy(AMOUNT * 3, AMOUNT * 5, false);
    let j1 = create_job_with(&s, AMOUNT * 2, START + DAY, WINDOW);
    let j2 = create_job_with(&s, AMOUNT * 2, START + DAY, WINDOW);
    let j3 = create_job_with(&s, AMOUNT, START + DAY, WINDOW);
    let j4 = create_job_with(&s, AMOUNT, START + DAY, WINDOW);

    escrow(&s).fund(&j1); // 2
    escrow(&s).fund(&j2); // 4
    assert_eq!(
        code_of(escrow(&s).try_fund(&j4)),
        EscrowError::PolicyRejected as u32
    );
    escrow(&s).fund(&j3); // 5 == cap
    let p = policy(&s).get_policy(&s.buyer).unwrap();
    assert_eq!(p.spent_today, AMOUNT * 5);
    assert_eq!(p.total_spent, AMOUNT * 5);
    assert_eq!(p.total_txs, 3);
    // j4 was rejected above; still Created and still over budget.
    assert_eq!(
        code_of(escrow(&s).try_fund(&j4)),
        EscrowError::PolicyRejected as u32
    );

    // Next day the window rolls and j4 can be funded.
    s.env.ledger().set_timestamp(START + DAY_TIMESTAMP_BUMP);
    escrow(&s).fund(&j4);
    let p = policy(&s).get_policy(&s.buyer).unwrap();
    assert_eq!(p.spent_today, AMOUNT);
    assert_eq!(p.total_spent, AMOUNT * 6);
    assert_eq!(p.total_txs, 4);
}

const DAY_TIMESTAMP_BUMP: u64 = 86_400 + 5;

#[test]
fn escrow_without_policy_contract_does_not_require_policy() {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(START);
    let admin = Address::generate(&env);
    let buyer = Address::generate(&env);
    let seller = Address::generate(&env);
    let token_admin = Address::generate(&env);
    let token = env.register_stellar_asset_contract_v2(token_admin).address();
    token::StellarAssetClient::new(&env, &token).mint(&buyer, &AMOUNT);
    let escrow_id = env.register(EscrowContract, ());
    let c = EscrowContractClient::new(&env, &escrow_id);
    c.init(&admin, &None);
    let id = c.create_job(
        &buyer,
        &seller,
        &token,
        &AMOUNT,
        &(START + DAY),
        &WINDOW,
        &admin,
        &hash(&env, 1),
    );
    c.fund(&id);
    assert_eq!(c.get_job(&id).unwrap().state, JobState::Funded);
}

// ----------------------------------------------------------------- events

fn event_names(env: &Env) -> std::vec::Vec<std::string::String> {
    let mut out = std::vec::Vec::new();
    for (_cid, topics, _data) in env.events().all().iter() {
        if let Some(first) = topics.get(0) {
            if let Ok(sym) = Symbol::try_from_val(env, &first) {
                out.push(sym.to_string());
            }
        }
    }
    out
}

#[test]
fn lifecycle_emits_typed_events_in_order() {
    let s = setup();
    let id = delivered_job(&s);
    escrow(&s).approve(&id);
    let names = event_names(&s.env);
    let idx = |needle: &str| {
        names
            .iter()
            .position(|n| n == needle)
            .unwrap_or_else(|| panic!("missing event {needle} in {names:?}"))
    };
    let created = idx("job_created");
    let spent = idx("spend_recorded");
    let funded = idx("job_funded");
    let delivered = idx("job_delivered");
    let approved = idx("job_approved");
    assert!(created < funded, "{names:?}");
    assert!(spent < funded && spent > created, "{names:?}");
    assert!(funded < delivered, "{names:?}");
    assert!(delivered < approved, "{names:?}");
}

#[test]
fn dispute_lifecycle_emits_events() {
    let s = setup();
    let id = delivered_job(&s);
    escrow(&s).dispute(&id, &hash(&s.env, 0xdd));
    escrow(&s).resolve(&id, &7_500);
    let names = event_names(&s.env);
    assert!(names.iter().any(|n| n == "job_disputed"), "{names:?}");
    assert!(names.iter().any(|n| n == "job_resolved"), "{names:?}");
}

#[test]
fn cancel_and_expire_emit_events() {
    let s = setup();
    let id = create_job(&s);
    escrow(&s).cancel(&id);
    let id2 = funded_job(&s);
    s.env.ledger().set_timestamp(START + DAY + 1);
    escrow(&s).expire(&id2);
    let names = event_names(&s.env);
    assert!(names.iter().any(|n| n == "job_cancelled"), "{names:?}");
    assert!(names.iter().any(|n| n == "job_expired"), "{names:?}");
}
