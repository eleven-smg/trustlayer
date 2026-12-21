#![cfg(test)]
extern crate std;

use super::*;
use soroban_sdk::testutils::{Address as _, Events as _, Ledger as _};
use soroban_sdk::{Env, Symbol, TryFromVal};

const ADMIN_CAP: i128 = 1_000;

struct Setup {
    env: Env,
    contract: Address,
    admin: Address,
    owner: Address,
    agent: Address,
    seller: Address,
    token: Address,
    other: Address,
}

fn setup() -> Setup {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_000_000);
    let contract = env.register(PolicyContract, ());
    let admin = Address::generate(&env);
    let owner = Address::generate(&env);
    let agent = Address::generate(&env);
    let seller = Address::generate(&env);
    let token = Address::generate(&env);
    let other = Address::generate(&env);
    let client = PolicyContractClient::new(&env, &contract);
    client.init(&admin);
    Setup {
        env,
        contract,
        admin,
        owner,
        agent,
        seller,
        token,
        other,
    }
}

fn client<'a>(s: &'a Setup) -> PolicyContractClient<'a> {
    PolicyContractClient::new(&s.env, &s.contract)
}

fn set_default(s: &Setup, per_tx: i128, daily: i128, allowlist_only: bool) {
    client(s).set_policy(
        &s.owner,
        &s.agent,
        &s.token,
        &per_tx,
        &daily,
        &allowlist_only,
    );
}

fn code_of<T: core::fmt::Debug>(r: Result<Result<T, PolicyError>, impl core::fmt::Debug>) -> u32 {
    match r {
        Err(Ok(e)) => e as u32,
        other => panic!("expected contract error, got {:?}", other),
    }
}

#[test]
fn init_sets_admin_and_rejects_double_init() {
    let s = setup();
    let c = client(&s);
    assert_eq!(c.get_admin(), s.admin);
    let res = c.try_init(&s.admin);
    assert_eq!(code_of(res), PolicyError::AlreadyInitialized as u32);
}

#[test]
fn set_policy_persists_rules() {
    let s = setup();
    let c = client(&s);
    set_default(&s, 500, 1_000, true);
    let p = c.get_policy(&s.agent).unwrap();
    assert_eq!(p.owner, s.owner);
    assert_eq!(p.agent, s.agent);
    assert_eq!(p.token, s.token);
    assert_eq!(p.per_tx_cap, 500);
    assert_eq!(p.daily_cap, 1_000);
    assert!(p.allowlist_only);
    assert!(!p.paused);
    assert_eq!(p.spent_today, 0);
    assert_eq!(p.total_spent, 0);
    assert_eq!(p.total_txs, 0);
    assert_eq!(p.day_start, 1_000_000);
    // Unknown agent has no policy.
    assert!(c.get_policy(&s.other).is_none());
}

#[test]
fn non_owner_cannot_modify_policy() {
    let s = setup();
    let c = client(&s);
    set_default(&s, 500, 1_000, false);
    let res = c.try_set_policy(&s.other, &s.agent, &s.token, &1, &1, &false);
    assert_eq!(code_of(res), PolicyError::NotOwner as u32);
    let res = c.try_set_paused(&s.other, &s.agent, &true);
    assert_eq!(code_of(res), PolicyError::NotOwner as u32);
    let res = c.try_allow_seller(&s.other, &s.agent, &s.seller);
    assert_eq!(code_of(res), PolicyError::NotOwner as u32);
}

#[test]
fn negative_caps_rejected() {
    let s = setup();
    let c = client(&s);
    let res = c.try_set_policy(&s.owner, &s.agent, &s.token, &-1, &100, &false);
    assert_eq!(code_of(res), PolicyError::InvalidCaps as u32);
    let res = c.try_set_policy(&s.owner, &s.agent, &s.token, &100, &-5, &false);
    assert_eq!(code_of(res), PolicyError::InvalidCaps as u32);
}

#[test]
fn no_policy_reports_code_1() {
    let s = setup();
    let c = client(&s);
    assert_eq!(c.check_spend(&s.agent, &s.seller, &10), 1);
    assert!(!c.can_spend(&s.agent, &s.seller, &10));
    let res = c.try_record_spend(&s.agent, &s.seller, &10);
    assert_eq!(code_of(res), PolicyError::NoPolicy as u32);
}

#[test]
fn pause_blocks_all_spending_and_unpause_restores() {
    let s = setup();
    let c = client(&s);
    set_default(&s, 500, 1_000, false);
    c.set_paused(&s.owner, &s.agent, &true);
    assert_eq!(c.check_spend(&s.agent, &s.seller, &10), 2);
    assert!(!c.can_spend(&s.agent, &s.seller, &10));
    let res = c.try_record_spend(&s.agent, &s.seller, &10);
    assert_eq!(code_of(res), PolicyError::Paused as u32);
    c.set_paused(&s.owner, &s.agent, &false);
    assert_eq!(c.check_spend(&s.agent, &s.seller, &10), 0);
    assert!(c.can_spend(&s.agent, &s.seller, &10));
}

#[test]
fn per_tx_cap_is_enforced() {
    let s = setup();
    let c = client(&s);
    set_default(&s, 500, 1_000, false);
    assert_eq!(c.check_spend(&s.agent, &s.seller, &501), 4);
    let res = c.try_record_spend(&s.agent, &s.seller, &501);
    assert_eq!(code_of(res), PolicyError::PerTxCapExceeded as u32);
    // Exactly at the cap is allowed.
    assert_eq!(c.check_spend(&s.agent, &s.seller, &500), 0);
    c.record_spend(&s.agent, &s.seller, &500);
    let p = c.get_policy(&s.agent).unwrap();
    assert_eq!(p.spent_today, 500);
    assert_eq!(p.total_spent, 500);
    assert_eq!(p.total_txs, 1);
}

#[test]
fn daily_cap_accumulates_across_payments() {
    let s = setup();
    let c = client(&s);
    set_default(&s, 600, 1_000, false);
    c.record_spend(&s.agent, &s.seller, &600);
    assert_eq!(c.check_spend(&s.agent, &s.seller, &401), 6);
    let res = c.try_record_spend(&s.agent, &s.seller, &401);
    assert_eq!(code_of(res), PolicyError::DailyCapExceeded as u32);
    // Fits exactly in the remaining budget.
    c.record_spend(&s.agent, &s.seller, &400);
    let p = c.get_policy(&s.agent).unwrap();
    assert_eq!(p.spent_today, 1_000);
    assert_eq!(p.total_spent, 1_000);
    assert_eq!(p.total_txs, 2);
    // Any further spend is blocked until the window rolls.
    assert_eq!(c.check_spend(&s.agent, &s.seller, &1), 6);
}

#[test]
fn daily_window_rolls_over_after_24h() {
    let s = setup();
    let c = client(&s);
    set_default(&s, 600, 1_000, false);
    c.record_spend(&s.agent, &s.seller, &600);
    assert_eq!(c.check_spend(&s.agent, &s.seller, &500), 6);

    // 12h later: still the same window.
    s.env.ledger().set_timestamp(1_000_000 + 12 * 3_600);
    assert_eq!(c.check_spend(&s.agent, &s.seller, &500), 6);

    // 24h after day_start: fresh window, even before anyone records.
    let t2 = 1_000_000 + DAY_SECONDS;
    s.env.ledger().set_timestamp(t2);
    assert_eq!(c.check_spend(&s.agent, &s.seller, &500), 0);
    c.record_spend(&s.agent, &s.seller, &500);
    let p = c.get_policy(&s.agent).unwrap();
    assert_eq!(p.spent_today, 500);
    assert_eq!(p.day_start, t2);
    // Lifetime totals never reset.
    assert_eq!(p.total_spent, 1_100);
    assert_eq!(p.total_txs, 2);
}

#[test]
fn allowlist_only_blocks_unknown_sellers() {
    let s = setup();
    let c = client(&s);
    set_default(&s, 500, 1_000, true);
    assert_eq!(c.check_spend(&s.agent, &s.seller, &100), 5);
    assert!(!c.is_allowed(&s.agent, &s.seller));
    let res = c.try_record_spend(&s.agent, &s.seller, &100);
    assert_eq!(code_of(res), PolicyError::SellerNotAllowed as u32);

    c.allow_seller(&s.owner, &s.agent, &s.seller);
    assert!(c.is_allowed(&s.agent, &s.seller));
    assert_eq!(c.check_spend(&s.agent, &s.seller, &100), 0);
    c.record_spend(&s.agent, &s.seller, &100);
    assert_eq!(c.get_policy(&s.agent).unwrap().spent_today, 100);

    // A different seller is still rejected.
    assert_eq!(c.check_spend(&s.agent, &s.other, &100), 5);

    c.revoke_seller(&s.owner, &s.agent, &s.seller);
    assert!(!c.is_allowed(&s.agent, &s.seller));
    assert_eq!(c.check_spend(&s.agent, &s.seller, &100), 5);
}

#[test]
fn allowlist_ignored_when_flag_off() {
    let s = setup();
    let c = client(&s);
    set_default(&s, 500, 1_000, false);
    assert!(!c.is_allowed(&s.agent, &s.seller));
    assert_eq!(c.check_spend(&s.agent, &s.seller, &100), 0);
    c.record_spend(&s.agent, &s.seller, &100);
    assert_eq!(c.get_policy(&s.agent).unwrap().spent_today, 100);
}

#[test]
fn zero_caps_mean_unlimited() {
    let s = setup();
    let c = client(&s);
    set_default(&s, 0, 0, false);
    let big = 1_000_000_000_000i128;
    assert_eq!(c.check_spend(&s.agent, &s.seller, &big), 0);
    c.record_spend(&s.agent, &s.seller, &big);
    assert_eq!(c.get_policy(&s.agent).unwrap().spent_today, big);
}

#[test]
fn non_positive_amount_rejected() {
    let s = setup();
    let c = client(&s);
    set_default(&s, 500, 1_000, false);
    assert_eq!(c.check_spend(&s.agent, &s.seller, &0), 3);
    assert_eq!(c.check_spend(&s.agent, &s.seller, &-50), 3);
    let res = c.try_record_spend(&s.agent, &s.seller, &0);
    assert_eq!(code_of(res), PolicyError::InvalidAmount as u32);
}

#[test]
fn updating_policy_keeps_or_resets_counters_by_token() {
    let s = setup();
    let c = client(&s);
    set_default(&s, 500, 1_000, false);
    c.record_spend(&s.agent, &s.seller, &300);
    c.set_paused(&s.owner, &s.agent, &true);

    // Same token: counters preserved, paused preserved, caps updated.
    c.set_policy(&s.owner, &s.agent, &s.token, &400, &2_000, &false);
    let p = c.get_policy(&s.agent).unwrap();
    assert_eq!(p.per_tx_cap, 400);
    assert_eq!(p.daily_cap, 2_000);
    assert_eq!(p.spent_today, 300);
    assert!(p.paused);

    // Different token: spend counters reset, lifetime totals preserved.
    let token2 = Address::generate(&s.env);
    c.set_policy(&s.owner, &s.agent, &token2, &400, &2_000, &false);
    let p = c.get_policy(&s.agent).unwrap();
    assert_eq!(p.token, token2);
    assert_eq!(p.spent_today, 0);
    assert_eq!(p.total_spent, 300);
}

#[test]
fn record_spend_requires_agent_auth() {
    let s = setup();
    // Fresh env without mock_all_auths: agent has not authorised anything.
    let env = Env::default();
    env.ledger().set_timestamp(1_000_000);
    let contract = env.register(PolicyContract, ());
    let c = PolicyContractClient::new(&env, &contract);
    c.init(&s.admin);
    c.set_policy(&s.owner, &s.agent, &s.token, &500, &1_000, &false);
    let res = c.try_record_spend(&s.agent, &s.seller, &100);
    assert!(res.is_err(), "record_spend must require agent auth");
    assert_eq!(c.get_policy(&s.agent).unwrap().spent_today, 0);
}

#[test]
fn emits_events_on_policy_and_spend() {
    let s = setup();
    let c = client(&s);
    set_default(&s, 500, 1_000, false);
    let before = s.env.events().all().len();
    c.record_spend(&s.agent, &s.seller, &250);
    let events = s.env.events().all();
    assert!(events.len() > before);
    let (_cid, topics, _data) = events.last().unwrap();
    assert_eq!(topics.len(), 2);
    let name = Symbol::try_from_val(&s.env, &topics.get(0).unwrap()).unwrap();
    assert_eq!(name, Symbol::new(&s.env, "spend_recorded"));
}
