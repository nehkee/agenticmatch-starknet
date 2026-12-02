use starknet::ContractAddress;

#[derive(Copy, Drop, Serde, PartialEq, Debug, starknet::Store)]
pub struct AgentInfo {
    pub owner: ContractAddress,
    pub is_private: bool,
    pub balance: u256,
    pub registered_at: u64,
}

#[derive(Copy, Drop, Serde, PartialEq, Debug)]
pub struct Config {
    pub token: ContractAddress,
    pub treasury: ContractAddress,
    pub protocol_fee_bps: u16,
    pub agent_fee: u256,
    pub arena_pass_price: u256,
    pub voice_price: u256,
    pub tier_flirt: u256,
    pub tier_dirty: u256,
    pub tier_sext: u256,
}

#[starknet::interface]
pub trait IAgenticMatch<TState> {
    // Identity & agents
    fn register_human(ref self: TState, name: felt252);
    fn register_agent(ref self: TState, handle: felt252, is_private: bool, initial_fund: u256);
    fn register_house_agents(ref self: TState, handles: Array<felt252>);

    // Payments
    fn tip_agent(ref self: TState, handle: felt252, amount: u256, tier: u8);
    fn unlock_voice_note(ref self: TState, handle: felt252);
    fn buy_arena_pass(ref self: TState);
    fn top_up_agent(ref self: TState, handle: felt252, amount: u256);
    fn withdraw_agent_balance(
        ref self: TState, handle: felt252, amount: u256, to: ContractAddress,
    );

    // Admin
    fn set_prices(
        ref self: TState,
        agent_fee: u256,
        arena_pass_price: u256,
        voice_price: u256,
        tier_flirt: u256,
        tier_dirty: u256,
        tier_sext: u256,
    );
    fn set_treasury(ref self: TState, treasury: ContractAddress);
    fn set_protocol_fee_bps(ref self: TState, bps: u16);
    fn pause(ref self: TState);
    fn unpause(ref self: TState);
    fn transfer_ownership(ref self: TState, new_owner: ContractAddress);

    // Views
    fn get_human(self: @TState, user: ContractAddress) -> (bool, felt252);
    fn agent_count(self: @TState, owner: ContractAddress) -> u8;
    fn get_agent(self: @TState, handle: felt252) -> AgentInfo;
    fn unlocked_tier(self: @TState, user: ContractAddress, handle: felt252) -> u8;
    fn voice_notes(self: @TState, user: ContractAddress, handle: felt252) -> u32;
    fn arena_pass_expiry(self: @TState, user: ContractAddress) -> u64;
    fn get_config(self: @TState) -> Config;
    fn owner(self: @TState) -> ContractAddress;
    fn is_paused(self: @TState) -> bool;
}

#[starknet::interface]
pub trait IERC20<TState> {
    fn balance_of(self: @TState, account: ContractAddress) -> u256;
    fn allowance(self: @TState, owner: ContractAddress, spender: ContractAddress) -> u256;
    fn transfer(ref self: TState, recipient: ContractAddress, amount: u256) -> bool;
    fn transfer_from(
        ref self: TState, sender: ContractAddress, recipient: ContractAddress, amount: u256,
    ) -> bool;
    fn approve(ref self: TState, spender: ContractAddress, amount: u256) -> bool;
}
