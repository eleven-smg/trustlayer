//! TrustLayer escrow unit test suite (P2-T2).
//!
//! Covers: happy path, invalid creation args, auth enforcement, invalid state
//! transitions, deadline expiry, challenge window, double-release prevention,
//! dispute splits (0 / 5000 / 10000 bps), cancel, expire, event emission.
//!
//! Client API notes (soroban-sdk 29):
//! - Non-`try_` client methods return the *inner* type of a `Result` and panic
//!   on contract error (a panic fails the test with the error attached).
//! - `try_` methods return `Result<Result<T, _>, Result<E, InvokeError>>`;
//!   a contract-level `Err(EscrowError::X)` matches `Err(Ok(EscrowError::X))`.
//!
//! Run with: cargo test -p trustlayer-escrow

use soroban_sdk::{
    testutils::{Address as _, Events, Ledger as _},
    token::StellarAssetClient,
    Address, BytesN, Env,
};

use crate::{EscrowContract, EscrowContractClient, EscrowError, JobState};

const START_TIME: u64 = 1_000;
const AMOUNT: i128 = 10_000;
const WINDOW: u64 = 60;

/// Registers escrow + a demo Stellar Asset Contract token, mints to the buyer,
/// initializes the contract. Returns (client, token, buyer, seller, arbiter, token_client).
fn setup(env: &Env) -> (
    EscrowContractClient<'_>,
    Address,
    Address,
    Address,
    Address,
    StellarAssetClient<'_>,
) {
    env.mock_all_auths();
    env.ledger().set_timestamp(START_TIME);

    let admin = Address::generate(env);
    let buyer = Address::generate(env);
    let seller = Address::generate(env);
    let arbiter = Address::generate(env);

    // Demo token: a Stellar Asset Contract wrapping a generated asset.
    let token_admin = Address::generate(env);
    let sac = env.register_stellar_asset_contract_v2(token_admin);
    let token = sac.address();
    let token_client = StellarAssetClient::new(env, &token);
    token_client.mint(&buyer, &1_000_000);

    let contract_id = env.register(EscrowContract, ());
    let client = EscrowContractClient::new(env, &contract_id);
    client.init(&admin, &None);

    (client, token, buyer, seller, arbiter, token_client)
}

fn spec_hash(env: &Env, byte: u8) -> BytesN<32> {
    BytesN::from_array(env, &[byte; 32])
}

fn make_job(
    client: &EscrowContractClient,
    env: &Env,
    token: &Address,
    buyer: &Address,
    seller: &Address,
    arbiter: &Address,
) -> u64 {
    client.create_job(
        buyer,
        seller,
        token,
        &AMOUNT,
        &(START_TIME + 1_000),
        &WINDOW,
        arbiter,
        &spec_hash(env, 0xAA),
    )
}

/// fund + deliver helper for the post-delivery tests.
fn fund_and_deliver(
    client: &EscrowContractClient,
    job_id: u64,
    env: &Env,
) {
    client.fund(&job_id);
    client.deliver(&job_id, &spec_hash(env, 1), &spec_hash(env, 2));
}

// ---------------------------------------------------------------- init / config

#[test]
fn test_init_and_get_config() {
    let env = Env::default();
    let (client, _token, _buyer, _seller, _arbiter, _tc) = setup(&env);

    let config = client.get_config();
    assert_eq!(config.job_count, 0);
    assert_eq!(config.min_challenge_window, 60);
    assert_eq!(config.max_challenge_window, 30 * 24 * 60 * 60);
    assert!(config.policy_contract.is_none());
}

#[test]
fn test_init_twice_fails() {
    let env = Env::default();
    env.mock_all_auths();
    let admin = Address::generate(&env);
    let contract_id = env.register(EscrowContract, ());
    let client = EscrowContractClient::new(&env, &contract_id);

    client.init(&admin, &None);
    assert!(matches!(
        client.try_init(&admin, &None),
        Err(Ok(EscrowError::AlreadyInitialized))
    ));
}

// ---------------------------------------------------------------- create_job

#[test]
fn test_create_job_success() {
    let env = Env::default();
    let (client, token, buyer, seller, arbiter, _tc) = setup(&env);

    let job_id = make_job(&client, &env, &token, &buyer, &seller, &arbiter);
    assert_eq!(job_id, 1);
    assert_eq!(client.job_count(), 1);

    let job = client.get_job(&job_id).unwrap();
    assert_eq!(job.state, JobState::Created);
    assert_eq!(job.amount, AMOUNT);
    assert_eq!(job.buyer, buyer);
    assert_eq!(job.seller, seller);
    assert_eq!(job.funded_at, 0);
}

#[test]
fn test_create_job_invalid_amount() {
    let env = Env::default();
    let (client, token, buyer, seller, arbiter, _tc) = setup(&env);

    let res = client.try_create_job(
        &buyer,
        &seller,
        &token,
        &0,
        &(START_TIME + 1_000),
        &WINDOW,
        &arbiter,
        &spec_hash(&env, 1),
    );
    assert!(matches!(res, Err(Ok(EscrowError::InvalidAmount))));
}

#[test]
fn test_create_job_invalid_deadline() {
    let env = Env::default();
    let (client, token, buyer, seller, arbiter, _tc) = setup(&env);

    // deadline <= now
    let res = client.try_create_job(
        &buyer,
        &seller,
        &token,
        &AMOUNT,
        &START_TIME,
        &WINDOW,
        &arbiter,
        &spec_hash(&env, 1),
    );
    assert!(matches!(res, Err(Ok(EscrowError::InvalidDeadline))));
}

#[test]
fn test_create_job_invalid_window() {
    let env = Env::default();
    let (client, token, buyer, seller, arbiter, _tc) = setup(&env);

    // window below MIN_CHALLENGE_WINDOW (60)
    let res = client.try_create_job(
        &buyer,
        &seller,
        &token,
        &AMOUNT,
        &(START_TIME + 1_000),
        &10,
        &arbiter,
        &spec_hash(&env, 1),
    );
    assert!(matches!(res, Err(Ok(EscrowError::InvalidWindow))));
}

#[test]
fn test_create_job_same_parties_rejected() {
    let env = Env::default();
    let (client, token, buyer, _seller, arbiter, _tc) = setup(&env);

    let res = client.try_create_job(
        &buyer,
        &buyer, // buyer == seller
        &token,
        &AMOUNT,
        &(START_TIME + 1_000),
        &WINDOW,
        &arbiter,
        &spec_hash(&env, 1),
    );
    assert!(matches!(res, Err(Ok(EscrowError::InvalidParties))));
}

// ---------------------------------------------------------------- fund

#[test]
fn test_fund_success() {
    let env = Env::default();
    let (client, token, buyer, seller, arbiter, token_client) = setup(&env);

    let job_id = make_job(&client, &env, &token, &buyer, &seller, &arbiter);
    client.fund(&job_id);

    let job = client.get_job(&job_id).unwrap();
    assert_eq!(job.state, JobState::Funded);
    assert_eq!(job.funded_at, START_TIME);

    // Tokens moved from buyer into the escrow contract.
    assert_eq!(token_client.balance(&buyer), 1_000_000 - AMOUNT);
}

#[test]
fn test_fund_after_deadline_fails() {
    let env = Env::default();
    let (client, token, buyer, seller, arbiter, _tc) = setup(&env);

    let job_id = make_job(&client, &env, &token, &buyer, &seller, &arbiter);
    env.ledger().set_timestamp(START_TIME + 2_000); // past deadline

    assert!(matches!(
        client.try_fund(&job_id),
        Err(Ok(EscrowError::DeadlinePassed))
    ));
}

#[test]
fn test_fund_twice_fails() {
    let env = Env::default();
    let (client, token, buyer, seller, arbiter, _tc) = setup(&env);

    let job_id = make_job(&client, &env, &token, &buyer, &seller, &arbiter);
    client.fund(&job_id);
    assert!(matches!(
        client.try_fund(&job_id),
        Err(Ok(EscrowError::InvalidState))
    ));
}

#[test]
fn test_fund_missing_job_fails() {
    let env = Env::default();
    let (client, _token, _buyer, _seller, _arbiter, _tc) = setup(&env);
    assert!(matches!(
        client.try_fund(&999),
        Err(Ok(EscrowError::JobNotFound))
    ));
}

// ---------------------------------------------------------------- deliver

#[test]
fn test_deliver_success() {
    let env = Env::default();
    let (client, token, buyer, seller, arbiter, _tc) = setup(&env);

    let job_id = make_job(&client, &env, &token, &buyer, &seller, &arbiter);
    client.fund(&job_id);

    let dh = spec_hash(&env, 0x11);
    let rh = spec_hash(&env, 0x22);
    client.deliver(&job_id, &dh, &rh);

    let job = client.get_job(&job_id).unwrap();
    assert_eq!(job.state, JobState::Delivered);
    assert_eq!(job.delivery_hash, Some(dh));
    assert_eq!(job.receipt_hash, Some(rh));
    assert_eq!(job.delivered_at, START_TIME);
}

#[test]
fn test_deliver_before_fund_fails() {
    let env = Env::default();
    let (client, token, buyer, seller, arbiter, _tc) = setup(&env);

    let job_id = make_job(&client, &env, &token, &buyer, &seller, &arbiter);
    let res = client.try_deliver(&job_id, &spec_hash(&env, 1), &spec_hash(&env, 2));
    assert!(matches!(res, Err(Ok(EscrowError::InvalidState))));
}

// ---------------------------------------------------------------- approve

#[test]
fn test_approve_success_releases_to_seller() {
    let env = Env::default();
    let (client, token, buyer, seller, arbiter, token_client) = setup(&env);

    let job_id = make_job(&client, &env, &token, &buyer, &seller, &arbiter);
    fund_and_deliver(&client, job_id, &env);
    client.approve(&job_id);

    let job = client.get_job(&job_id).unwrap();
    assert_eq!(job.state, JobState::Released);
    assert_eq!(token_client.balance(&seller), AMOUNT);
    assert_eq!(token_client.balance(&buyer), 1_000_000 - AMOUNT);
}

#[test]
fn test_approve_twice_prevented() {
    let env = Env::default();
    let (client, token, buyer, seller, arbiter, _tc) = setup(&env);

    let job_id = make_job(&client, &env, &token, &buyer, &seller, &arbiter);
    fund_and_deliver(&client, job_id, &env);
    client.approve(&job_id);

    // Double release must be impossible.
    assert!(matches!(
        client.try_approve(&job_id),
        Err(Ok(EscrowError::InvalidState))
    ));
}

// ---------------------------------------------------------------- auto_release

#[test]
fn test_auto_release_blocked_during_challenge_window() {
    let env = Env::default();
    let (client, token, buyer, seller, arbiter, _tc) = setup(&env);

    let job_id = make_job(&client, &env, &token, &buyer, &seller, &arbiter);
    fund_and_deliver(&client, job_id, &env);

    // Still inside the challenge window.
    env.ledger().set_timestamp(START_TIME + 30);
    assert!(matches!(
        client.try_auto_release(&job_id),
        Err(Ok(EscrowError::ChallengeWindowActive))
    ));
}

#[test]
fn test_auto_release_after_challenge_window() {
    let env = Env::default();
    let (client, token, buyer, seller, arbiter, token_client) = setup(&env);

    let job_id = make_job(&client, &env, &token, &buyer, &seller, &arbiter);
    fund_and_deliver(&client, job_id, &env);

    // Challenge window elapsed without a dispute.
    env.ledger().set_timestamp(START_TIME + WINDOW + 1);
    client.auto_release(&job_id);

    let job = client.get_job(&job_id).unwrap();
    assert_eq!(job.state, JobState::Released);
    assert_eq!(token_client.balance(&seller), AMOUNT);
}

// ---------------------------------------------------------------- dispute / resolve

#[test]
fn test_dispute_within_window() {
    let env = Env::default();
    let (client, token, buyer, seller, arbiter, _tc) = setup(&env);

    let job_id = make_job(&client, &env, &token, &buyer, &seller, &arbiter);
    fund_and_deliver(&client, job_id, &env);

    let reason = spec_hash(&env, 0xDD);
    client.dispute(&job_id, &reason);

    let job = client.get_job(&job_id).unwrap();
    assert_eq!(job.state, JobState::Disputed);
    assert_eq!(job.dispute_reason_hash, Some(reason));
}

#[test]
fn test_dispute_after_window_fails() {
    let env = Env::default();
    let (client, token, buyer, seller, arbiter, _tc) = setup(&env);

    let job_id = make_job(&client, &env, &token, &buyer, &seller, &arbiter);
    fund_and_deliver(&client, job_id, &env);

    env.ledger().set_timestamp(START_TIME + WINDOW); // window closed
    assert!(matches!(
        client.try_dispute(&job_id, &spec_hash(&env, 3)),
        Err(Ok(EscrowError::ChallengeWindowElapsed))
    ));
}

#[test]
fn test_resolve_seller_wins_full_payout() {
    let env = Env::default();
    let (client, token, buyer, seller, arbiter, token_client) = setup(&env);

    let job_id = make_job(&client, &env, &token, &buyer, &seller, &arbiter);
    fund_and_deliver(&client, job_id, &env);
    client.dispute(&job_id, &spec_hash(&env, 3));

    // 0 bps refunded => seller takes all.
    client.resolve(&job_id, &0);

    let job = client.get_job(&job_id).unwrap();
    assert_eq!(job.state, JobState::Released);
    assert_eq!(token_client.balance(&seller), AMOUNT);
}

#[test]
fn test_resolve_buyer_wins_full_refund() {
    let env = Env::default();
    let (client, token, buyer, seller, arbiter, token_client) = setup(&env);

    let job_id = make_job(&client, &env, &token, &buyer, &seller, &arbiter);
    fund_and_deliver(&client, job_id, &env);
    client.dispute(&job_id, &spec_hash(&env, 3));

    // 10000 bps refunded => buyer gets everything back.
    client.resolve(&job_id, &10_000);

    let job = client.get_job(&job_id).unwrap();
    assert_eq!(job.state, JobState::Refunded);
    assert_eq!(token_client.balance(&buyer), 1_000_000);
    assert_eq!(token_client.balance(&seller), 0);
}

#[test]
fn test_resolve_split_fifty_fifty() {
    let env = Env::default();
    let (client, token, buyer, seller, arbiter, token_client) = setup(&env);

    let job_id = make_job(&client, &env, &token, &buyer, &seller, &arbiter);
    fund_and_deliver(&client, job_id, &env);
    client.dispute(&job_id, &spec_hash(&env, 3));

    // 5000 bps => 50/50 split.
    client.resolve(&job_id, &5_000);

    let job = client.get_job(&job_id).unwrap();
    assert_eq!(job.state, JobState::Resolved);
    assert_eq!(job.buyer_refund_bps, 5_000);
    assert_eq!(token_client.balance(&buyer), 1_000_000 - AMOUNT + AMOUNT / 2);
    assert_eq!(token_client.balance(&seller), AMOUNT / 2);
}

#[test]
fn test_resolve_invalid_bps_fails() {
    let env = Env::default();
    let (client, token, buyer, seller, arbiter, _tc) = setup(&env);

    let job_id = make_job(&client, &env, &token, &buyer, &seller, &arbiter);
    fund_and_deliver(&client, job_id, &env);
    client.dispute(&job_id, &spec_hash(&env, 3));

    let res = client.try_resolve(&job_id, &10_001);
    assert!(matches!(res, Err(Ok(EscrowError::InvalidBps))));
}

// ---------------------------------------------------------------- cancel / expire

#[test]
fn test_cancel_unfunded_job() {
    let env = Env::default();
    let (client, token, buyer, seller, arbiter, _tc) = setup(&env);

    let job_id = make_job(&client, &env, &token, &buyer, &seller, &arbiter);
    client.cancel(&job_id);

    let job = client.get_job(&job_id).unwrap();
    assert_eq!(job.state, JobState::Cancelled);
}

#[test]
fn test_cancel_funded_job_fails() {
    let env = Env::default();
    let (client, token, buyer, seller, arbiter, _tc) = setup(&env);

    let job_id = make_job(&client, &env, &token, &buyer, &seller, &arbiter);
    client.fund(&job_id);
    assert!(matches!(
        client.try_cancel(&job_id),
        Err(Ok(EscrowError::InvalidState))
    ));
}

#[test]
fn test_expire_refunds_buyer_after_deadline() {
    let env = Env::default();
    let (client, token, buyer, seller, arbiter, token_client) = setup(&env);

    let job_id = make_job(&client, &env, &token, &buyer, &seller, &arbiter);
    client.fund(&job_id);

    env.ledger().set_timestamp(START_TIME + 1_001); // deadline passed
    client.expire(&job_id);

    let job = client.get_job(&job_id).unwrap();
    assert_eq!(job.state, JobState::Refunded);
    assert_eq!(job.buyer_refund_bps, 10_000);
    assert_eq!(token_client.balance(&buyer), 1_000_000);
}

#[test]
fn test_expire_before_deadline_fails() {
    let env = Env::default();
    let (client, token, buyer, seller, arbiter, _tc) = setup(&env);

    let job_id = make_job(&client, &env, &token, &buyer, &seller, &arbiter);
    client.fund(&job_id);
    assert!(matches!(
        client.try_expire(&job_id),
        Err(Ok(EscrowError::DeadlineNotPassed))
    ));
}

// ---------------------------------------------------------------- events + auth

#[test]
fn test_events_emitted_on_transitions() {
    let env = Env::default();
    let (client, token, buyer, seller, arbiter, _tc) = setup(&env);

    let job_id = make_job(&client, &env, &token, &buyer, &seller, &arbiter);
    assert!(
        !env.events().all().events().is_empty(),
        "JobCreated event expected"
    );

    client.fund(&job_id);
    assert!(
        !env.events().all().events().is_empty(),
        "JobFunded event expected"
    );

    client.deliver(&job_id, &spec_hash(&env, 1), &spec_hash(&env, 2));
    assert!(
        !env.events().all().events().is_empty(),
        "JobDelivered event expected"
    );

    client.approve(&job_id);
    assert!(
        !env.events().all().events().is_empty(),
        "JobApproved event expected"
    );
}

#[test]
fn test_auth_enforced_without_mock() {
    // A fresh env with NO mocked auths: require_auth must reject the call.
    let env = Env::default();
    env.ledger().set_timestamp(START_TIME);

    let buyer = Address::generate(&env);
    let seller = Address::generate(&env);
    let arbiter = Address::generate(&env);

    let contract_id = env.register(EscrowContract, ());
    let client = EscrowContractClient::new(&env, &contract_id); // no mock_all_auths

    let res = client.try_create_job(
        &buyer,
        &seller,
        &Address::generate(&env),
        &AMOUNT,
        &(START_TIME + 1_000),
        &WINDOW,
        &arbiter,
        &spec_hash(&env, 1),
    );
    // Host-level authorization failure surfaces as the outer Err.
    assert!(
        matches!(res, Err(Err(_))),
        "create_job without auth must fail"
    );
}