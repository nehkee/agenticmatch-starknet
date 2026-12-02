use agentic_match::{
    AgentInfo, IAgenticMatchDispatcher, IAgenticMatchDispatcherTrait, IERC20Dispatcher,
    IERC20DispatcherTrait,
};
use snforge_std::{
    ContractClassTrait, DeclareResultTrait, EventSpyAssertionsTrait, declare, spy_events,
    start_cheat_block_timestamp_global, start_cheat_caller_address, stop_cheat_caller_address,
};
use starknet::ContractAddress;

const STRK: u256 = 1_000_000_000_000_000_000;

fn OWNER() -> ContractAddress {
    'owner'.try_into().unwrap()
}
fn TREASURY() -> ContractAddress {
    'treasury'.try_into().unwrap()
}
fn ALICE() -> ContractAddress {
    'alice'.try_into().unwrap()
}
fn BOB() -> ContractAddress {
    'bob'.try_into().unwrap()
}

#[starknet::interface]
trait IMint<T> {
    fn mint(ref self: T, to: ContractAddress, amount: u256);
}

#[derive(Drop, Copy)]
struct Setup {
    app: IAgenticMatchDispatcher,
    token: IERC20Dispatcher,
}

fn setup_with_fee(fee_bps: u16) -> Setup {
    let erc20 = declare("MockERC20").unwrap().contract_class();
    let (token_addr, _) = erc20.deploy(@array![]).unwrap();

    let cls = declare("AgenticMatch").unwrap().contract_class();
    let mut calldata: Array<felt252> = array![];
    OWNER().serialize(ref calldata);
    token_addr.serialize(ref calldata);
    TREASURY().serialize(ref calldata);
    fee_bps.serialize(ref calldata);
    let (app_addr, _) = cls.deploy(@calldata).unwrap();

    let mint = IMintDispatcher { contract_address: token_addr };
    mint.mint(ALICE(), 1000 * STRK);
    mint.mint(BOB(), 1000 * STRK);

    // Both users give the protocol an unlimited-ish allowance up front.
    let token = IERC20Dispatcher { contract_address: token_addr };
    start_cheat_caller_address(token_addr, ALICE());
    token.approve(app_addr, 1000 * STRK);
    stop_cheat_caller_address(token_addr);
    start_cheat_caller_address(token_addr, BOB());
    token.approve(app_addr, 1000 * STRK);
    stop_cheat_caller_address(token_addr);

    Setup { app: IAgenticMatchDispatcher { contract_address: app_addr }, token }
}

fn setup() -> Setup {
    setup_with_fee(0)
}

fn as_user(s: @Setup, user: ContractAddress) {
    start_cheat_caller_address(*s.app.contract_address, user);
}

fn register_house(s: @Setup) {
    as_user(s, OWNER());
    (*s.app).register_house_agents(array!['sienna', 'liam']);
}

// ---------------------------------------------------------------- humans

#[test]
fn test_register_human_once() {
    let s = setup();
    as_user(@s, ALICE());
    s.app.register_human('Alice');
    let (ok, name) = s.app.get_human(ALICE());
    assert!(ok);
    assert_eq!(name, 'Alice');
    let (bob_ok, _) = s.app.get_human(BOB());
    assert!(!bob_ok);
}

#[test]
#[should_panic(expected: 'HUMAN_EXISTS')]
fn test_register_human_twice_fails() {
    let s = setup();
    as_user(@s, ALICE());
    s.app.register_human('Alice');
    s.app.register_human('Alice2');
}

#[test]
#[should_panic(expected: 'EMPTY_NAME')]
fn test_register_human_empty_name_fails() {
    let s = setup();
    as_user(@s, ALICE());
    s.app.register_human(0);
}

// ---------------------------------------------------------------- agents

#[test]
fn test_register_agent_charges_fee_and_holds_fund() {
    let s = setup();
    start_cheat_block_timestamp_global(1000);
    as_user(@s, ALICE());
    s.app.register_agent('nadia', false, 20 * STRK);

    let info = s.app.get_agent('nadia');
    assert_eq!(
        info, AgentInfo { owner: ALICE(), is_private: false, balance: 20 * STRK, registered_at: 1000 },
    );
    assert_eq!(s.app.agent_count(ALICE()), 1);
    assert_eq!(s.token.balance_of(TREASURY()), 10 * STRK);
    assert_eq!(s.token.balance_of(s.app.contract_address), 20 * STRK);
    assert_eq!(s.token.balance_of(ALICE()), 970 * STRK);
}

#[test]
fn test_register_five_agents_ok() {
    let s = setup();
    as_user(@s, ALICE());
    s.app.register_agent('a1', false, 0);
    s.app.register_agent('a2', true, 0);
    s.app.register_agent('a3', false, 0);
    s.app.register_agent('a4', false, 0);
    s.app.register_agent('a5', false, 0);
    assert_eq!(s.app.agent_count(ALICE()), 5);
}

#[test]
#[should_panic(expected: 'AGENT_QUOTA')]
fn test_sixth_agent_fails() {
    let s = setup();
    as_user(@s, ALICE());
    s.app.register_agent('a1', false, 0);
    s.app.register_agent('a2', false, 0);
    s.app.register_agent('a3', false, 0);
    s.app.register_agent('a4', false, 0);
    s.app.register_agent('a5', false, 0);
    s.app.register_agent('a6', false, 0);
}

#[test]
#[should_panic(expected: 'HANDLE_TAKEN')]
fn test_duplicate_handle_fails() {
    let s = setup();
    as_user(@s, ALICE());
    s.app.register_agent('nadia', false, 0);
    as_user(@s, BOB());
    s.app.register_agent('nadia', false, 0);
}

#[test]
#[should_panic(expected: 'EMPTY_HANDLE')]
fn test_empty_handle_fails() {
    let s = setup();
    as_user(@s, ALICE());
    s.app.register_agent(0, false, 0);
}

#[test]
fn test_house_agents_owned_by_treasury_no_quota() {
    let s = setup();
    register_house(@s);
    let info = s.app.get_agent('sienna');
    assert_eq!(info.owner, TREASURY());
    assert!(!info.is_private);
    assert_eq!(s.app.agent_count(TREASURY()), 0);
    assert_eq!(s.app.agent_count(OWNER()), 0);
}

#[test]
#[should_panic(expected: 'NOT_OWNER')]
fn test_house_agents_only_owner() {
    let s = setup();
    as_user(@s, ALICE());
    s.app.register_house_agents(array!['sienna']);
}

#[test]
#[should_panic(expected: 'HANDLE_TAKEN')]
fn test_house_agent_cannot_take_user_handle() {
    let s = setup();
    as_user(@s, ALICE());
    s.app.register_agent('sienna', false, 0);
    register_house(@s);
}

// ---------------------------------------------------------------- tips

#[test]
fn test_tip_unlocks_tier_and_credits_agent() {
    let s = setup();
    register_house(@s);
    as_user(@s, ALICE());
    let mut spy = spy_events();
    s.app.tip_agent('sienna', 15 * STRK, 2);

    assert_eq!(s.app.unlocked_tier(ALICE(), 'sienna'), 2);
    assert_eq!(s.app.unlocked_tier(BOB(), 'sienna'), 0);
    assert_eq!(s.app.get_agent('sienna').balance, 15 * STRK);
    assert_eq!(s.token.balance_of(s.app.contract_address), 15 * STRK);

    spy
        .assert_emitted(
            @array![
                (
                    s.app.contract_address,
                    agentic_match::AgenticMatch::Event::AgentTipped(
                        agentic_match::AgenticMatch::AgentTipped {
                            handle: 'sienna', from: ALICE(), amount: 15 * STRK, tier: 2, fee: 0,
                        },
                    ),
                ),
            ],
        );
}

#[test]
fn test_lower_tier_tip_keeps_highest_tier() {
    let s = setup();
    register_house(@s);
    as_user(@s, ALICE());
    s.app.tip_agent('sienna', 25 * STRK, 3);
    s.app.tip_agent('sienna', 5 * STRK, 1);
    assert_eq!(s.app.unlocked_tier(ALICE(), 'sienna'), 3);
}

#[test]
fn test_pg_tip_any_amount() {
    let s = setup();
    register_house(@s);
    as_user(@s, ALICE());
    s.app.tip_agent('sienna', 1, 0);
    assert_eq!(s.app.unlocked_tier(ALICE(), 'sienna'), 0);
    assert_eq!(s.app.get_agent('sienna').balance, 1);
}

#[test]
#[should_panic(expected: 'TIP_TOO_LOW')]
fn test_tip_below_tier_min_fails() {
    let s = setup();
    register_house(@s);
    as_user(@s, ALICE());
    s.app.tip_agent('sienna', 24 * STRK, 3);
}

#[test]
#[should_panic(expected: 'TIP_TOO_LOW')]
fn test_zero_tip_fails() {
    let s = setup();
    register_house(@s);
    as_user(@s, ALICE());
    s.app.tip_agent('sienna', 0, 0);
}

#[test]
#[should_panic(expected: 'BAD_TIER')]
fn test_bad_tier_fails() {
    let s = setup();
    register_house(@s);
    as_user(@s, ALICE());
    s.app.tip_agent('sienna', 100 * STRK, 4);
}

#[test]
#[should_panic(expected: 'UNKNOWN_AGENT')]
fn test_tip_unknown_agent_fails() {
    let s = setup();
    as_user(@s, ALICE());
    s.app.tip_agent('ghost', 5 * STRK, 1);
}

#[test]
#[should_panic(expected: 'PRIVATE_AGENT')]
fn test_tip_private_agent_by_stranger_fails() {
    let s = setup();
    as_user(@s, ALICE());
    s.app.register_agent('gf', true, 0);
    as_user(@s, BOB());
    s.app.tip_agent('gf', 5 * STRK, 1);
}

#[test]
fn test_owner_can_tip_own_private_agent() {
    let s = setup();
    as_user(@s, ALICE());
    s.app.register_agent('gf', true, 0);
    s.app.tip_agent('gf', 5 * STRK, 1);
    assert_eq!(s.app.unlocked_tier(ALICE(), 'gf'), 1);
}

#[test]
fn test_protocol_fee_split() {
    let s = setup_with_fee(1000); // 10%
    register_house(@s);
    as_user(@s, ALICE());
    s.app.tip_agent('sienna', 20 * STRK, 1);
    assert_eq!(s.token.balance_of(TREASURY()), 2 * STRK);
    assert_eq!(s.app.get_agent('sienna').balance, 18 * STRK);
    assert_eq!(s.token.balance_of(s.app.contract_address), 18 * STRK);
}

#[test]
#[should_panic(expected: 'ERC20: insufficient allowance')]
fn test_tip_without_allowance_fails() {
    let s = setup();
    register_house(@s);
    start_cheat_caller_address(s.token.contract_address, ALICE());
    s.token.approve(s.app.contract_address, 0);
    stop_cheat_caller_address(s.token.contract_address);
    as_user(@s, ALICE());
    s.app.tip_agent('sienna', 5 * STRK, 1);
}

// ---------------------------------------------------------------- voice notes

#[test]
fn test_voice_note_unlock() {
    let s = setup();
    register_house(@s);
    as_user(@s, ALICE());
    s.app.unlock_voice_note('liam');
    s.app.unlock_voice_note('liam');
    assert_eq!(s.app.voice_notes(ALICE(), 'liam'), 2);
    assert_eq!(s.app.get_agent('liam').balance, 20 * STRK);
    assert_eq!(s.token.balance_of(ALICE()), 980 * STRK);
}

#[test]
#[should_panic(expected: 'PRIVATE_AGENT')]
fn test_voice_note_private_stranger_fails() {
    let s = setup();
    as_user(@s, ALICE());
    s.app.register_agent('gf', true, 0);
    as_user(@s, BOB());
    s.app.unlock_voice_note('gf');
}

// ---------------------------------------------------------------- arena pass

#[test]
fn test_arena_pass_and_extension() {
    let s = setup();
    start_cheat_block_timestamp_global(10_000);
    as_user(@s, ALICE());
    s.app.buy_arena_pass();
    assert_eq!(s.app.arena_pass_expiry(ALICE()), 10_000 + 86400);
    assert_eq!(s.token.balance_of(TREASURY()), 35 * STRK / 10);

    // Buying again while active extends from the current expiry.
    start_cheat_block_timestamp_global(20_000);
    s.app.buy_arena_pass();
    assert_eq!(s.app.arena_pass_expiry(ALICE()), 10_000 + 2 * 86400);

    // Buying after expiry starts from now.
    start_cheat_block_timestamp_global(1_000_000);
    s.app.buy_arena_pass();
    assert_eq!(s.app.arena_pass_expiry(ALICE()), 1_000_000 + 86400);
}

// ---------------------------------------------------------------- top up & withdraw

#[test]
fn test_top_up_and_withdraw() {
    let s = setup();
    as_user(@s, ALICE());
    s.app.register_agent('nadia', false, 5 * STRK);
    as_user(@s, BOB());
    s.app.top_up_agent('nadia', 25 * STRK);
    assert_eq!(s.app.get_agent('nadia').balance, 30 * STRK);

    as_user(@s, ALICE());
    s.app.withdraw_agent_balance('nadia', 12 * STRK, ALICE());
    assert_eq!(s.app.get_agent('nadia').balance, 18 * STRK);
    // 1000 - 10 fee - 5 fund + 12 withdrawn
    assert_eq!(s.token.balance_of(ALICE()), 997 * STRK);
}

#[test]
#[should_panic(expected: 'PRIVATE_AGENT')]
fn test_top_up_private_by_stranger_fails() {
    let s = setup();
    as_user(@s, ALICE());
    s.app.register_agent('gf', true, 0);
    as_user(@s, BOB());
    s.app.top_up_agent('gf', 5 * STRK);
}

#[test]
#[should_panic(expected: 'NOT_AGENT_OWNER')]
fn test_withdraw_by_non_owner_fails() {
    let s = setup();
    as_user(@s, ALICE());
    s.app.register_agent('nadia', false, 5 * STRK);
    as_user(@s, BOB());
    s.app.withdraw_agent_balance('nadia', 1, BOB());
}

#[test]
#[should_panic(expected: 'INSUFFICIENT_BALANCE')]
fn test_withdraw_too_much_fails() {
    let s = setup();
    as_user(@s, ALICE());
    s.app.register_agent('nadia', false, 5 * STRK);
    s.app.withdraw_agent_balance('nadia', 6 * STRK, ALICE());
}

#[test]
fn test_treasury_withdraws_house_agent_tips() {
    let s = setup();
    register_house(@s);
    as_user(@s, ALICE());
    s.app.tip_agent('sienna', 5 * STRK, 1);
    as_user(@s, TREASURY());
    s.app.withdraw_agent_balance('sienna', 5 * STRK, TREASURY());
    assert_eq!(s.token.balance_of(TREASURY()), 5 * STRK);
}

// ---------------------------------------------------------------- admin

#[test]
fn test_set_prices_and_config() {
    let s = setup();
    as_user(@s, OWNER());
    s.app.set_prices(1, 2, 3, 4, 5, 6);
    s.app.set_protocol_fee_bps(500);
    let c = s.app.get_config();
    assert_eq!(c.agent_fee, 1);
    assert_eq!(c.arena_pass_price, 2);
    assert_eq!(c.voice_price, 3);
    assert_eq!(c.tier_flirt, 4);
    assert_eq!(c.tier_dirty, 5);
    assert_eq!(c.tier_sext, 6);
    assert_eq!(c.protocol_fee_bps, 500);
    assert_eq!(c.treasury, TREASURY());
}

#[test]
fn test_default_config() {
    let s = setup();
    let c = s.app.get_config();
    assert_eq!(c.agent_fee, 10 * STRK);
    assert_eq!(c.arena_pass_price, 35 * STRK / 10);
    assert_eq!(c.voice_price, 10 * STRK);
    assert_eq!(c.tier_flirt, 5 * STRK);
    assert_eq!(c.tier_dirty, 15 * STRK);
    assert_eq!(c.tier_sext, 25 * STRK);
    assert_eq!(s.app.owner(), OWNER());
}

#[test]
#[should_panic(expected: 'NOT_OWNER')]
fn test_set_prices_non_owner_fails() {
    let s = setup();
    as_user(@s, ALICE());
    s.app.set_prices(1, 2, 3, 4, 5, 6);
}

#[test]
#[should_panic(expected: 'FEE_TOO_HIGH')]
fn test_fee_cap() {
    let s = setup();
    as_user(@s, OWNER());
    s.app.set_protocol_fee_bps(2001);
}

#[test]
fn test_set_treasury() {
    let s = setup();
    as_user(@s, OWNER());
    s.app.set_treasury(BOB());
    assert_eq!(s.app.get_config().treasury, BOB());
}

#[test]
#[should_panic(expected: 'PAUSED')]
fn test_paused_blocks_payments() {
    let s = setup();
    as_user(@s, OWNER());
    s.app.pause();
    assert!(s.app.is_paused());
    as_user(@s, ALICE());
    s.app.buy_arena_pass();
}

#[test]
#[should_panic(expected: 'PAUSED')]
fn test_paused_blocks_registration() {
    let s = setup();
    as_user(@s, OWNER());
    s.app.pause();
    as_user(@s, ALICE());
    s.app.register_human('Alice');
}

#[test]
fn test_unpause() {
    let s = setup();
    as_user(@s, OWNER());
    s.app.pause();
    s.app.unpause();
    as_user(@s, ALICE());
    s.app.buy_arena_pass();
}

#[test]
fn test_transfer_ownership() {
    let s = setup();
    as_user(@s, OWNER());
    s.app.transfer_ownership(BOB());
    assert_eq!(s.app.owner(), BOB());
    as_user(@s, BOB());
    s.app.set_protocol_fee_bps(100);
}

#[test]
#[should_panic(expected: 'NOT_OWNER')]
fn test_old_owner_loses_rights() {
    let s = setup();
    as_user(@s, OWNER());
    s.app.transfer_ownership(BOB());
    s.app.pause();
}
