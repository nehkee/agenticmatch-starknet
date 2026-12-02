/// AgenticMatch protocol.
///
/// - One human identity per wallet, up to five agents per wallet.
/// - Agents are keyed by a short-string handle (e.g. 'sienna').
/// - Tips, voice-note unlocks and top-ups are credited to the agent's balance,
///   held by this contract and withdrawable by the agent's owner.
/// - Fees (agent registration, arena pass, protocol cut) go straight to the treasury.
/// - `unlocked_tier(user, handle)` is the source of truth the chat backend reads to
///   decide which conversation tier a user has paid for.
#[starknet::contract]
pub mod AgenticMatch {
    use core::num::traits::Zero;
    use starknet::storage::{
        Map, StorageMapReadAccess, StorageMapWriteAccess, StoragePointerReadAccess,
        StoragePointerWriteAccess,
    };
    use starknet::{ContractAddress, get_block_timestamp, get_caller_address, get_contract_address};
    use crate::interfaces::{AgentInfo, Config, IERC20Dispatcher, IERC20DispatcherTrait};

    pub const MAX_AGENTS_PER_WALLET: u8 = 5;
    pub const MAX_TIER: u8 = 3;
    pub const MAX_FEE_BPS: u16 = 2000;
    pub const ARENA_PASS_DURATION: u64 = 86400;
    const STRK: u256 = 1_000_000_000_000_000_000;

    #[storage]
    struct Storage {
        owner: ContractAddress,
        paused: bool,
        entered: bool,
        token: ContractAddress,
        treasury: ContractAddress,
        protocol_fee_bps: u16,
        agent_fee: u256,
        arena_pass_price: u256,
        voice_price: u256,
        tier_flirt: u256,
        tier_dirty: u256,
        tier_sext: u256,
        human_registered: Map<ContractAddress, bool>,
        human_name: Map<ContractAddress, felt252>,
        agents: Map<felt252, AgentInfo>,
        agent_count: Map<ContractAddress, u8>,
        unlocked_tier: Map<(ContractAddress, felt252), u8>,
        voice_notes: Map<(ContractAddress, felt252), u32>,
        arena_pass_expiry: Map<ContractAddress, u64>,
    }

    #[event]
    #[derive(Drop, starknet::Event)]
    pub enum Event {
        HumanRegistered: HumanRegistered,
        AgentRegistered: AgentRegistered,
        AgentTipped: AgentTipped,
        VoiceNoteUnlocked: VoiceNoteUnlocked,
        ArenaPassPurchased: ArenaPassPurchased,
        AgentToppedUp: AgentToppedUp,
        AgentWithdrawn: AgentWithdrawn,
        OwnershipTransferred: OwnershipTransferred,
        Paused: Paused,
        Unpaused: Unpaused,
    }

    #[derive(Drop, starknet::Event)]
    pub struct HumanRegistered {
        #[key]
        pub user: ContractAddress,
        pub name: felt252,
    }
    #[derive(Drop, starknet::Event)]
    pub struct AgentRegistered {
        #[key]
        pub handle: felt252,
        #[key]
        pub owner: ContractAddress,
        pub is_private: bool,
        pub initial_fund: u256,
    }
    #[derive(Drop, starknet::Event)]
    pub struct AgentTipped {
        #[key]
        pub handle: felt252,
        #[key]
        pub from: ContractAddress,
        pub amount: u256,
        pub tier: u8,
        pub fee: u256,
    }
    #[derive(Drop, starknet::Event)]
    pub struct VoiceNoteUnlocked {
        #[key]
        pub handle: felt252,
        #[key]
        pub from: ContractAddress,
        pub amount: u256,
    }
    #[derive(Drop, starknet::Event)]
    pub struct ArenaPassPurchased {
        #[key]
        pub user: ContractAddress,
        pub expires_at: u64,
    }
    #[derive(Drop, starknet::Event)]
    pub struct AgentToppedUp {
        #[key]
        pub handle: felt252,
        #[key]
        pub from: ContractAddress,
        pub amount: u256,
    }
    #[derive(Drop, starknet::Event)]
    pub struct AgentWithdrawn {
        #[key]
        pub handle: felt252,
        pub to: ContractAddress,
        pub amount: u256,
    }
    #[derive(Drop, starknet::Event)]
    pub struct OwnershipTransferred {
        pub previous_owner: ContractAddress,
        pub new_owner: ContractAddress,
    }
    #[derive(Drop, starknet::Event)]
    pub struct Paused {
        pub account: ContractAddress,
    }
    #[derive(Drop, starknet::Event)]
    pub struct Unpaused {
        pub account: ContractAddress,
    }

    #[constructor]
    fn constructor(
        ref self: ContractState,
        owner: ContractAddress,
        token: ContractAddress,
        treasury: ContractAddress,
        protocol_fee_bps: u16,
    ) {
        assert(owner.is_non_zero(), 'ZERO_OWNER');
        assert(token.is_non_zero(), 'ZERO_TOKEN');
        assert(treasury.is_non_zero(), 'ZERO_TREASURY');
        assert(protocol_fee_bps <= MAX_FEE_BPS, 'FEE_TOO_HIGH');
        self.owner.write(owner);
        self.token.write(token);
        self.treasury.write(treasury);
        self.protocol_fee_bps.write(protocol_fee_bps);
        self.agent_fee.write(10 * STRK);
        self.arena_pass_price.write(35 * STRK / 10);
        self.voice_price.write(10 * STRK);
        self.tier_flirt.write(5 * STRK);
        self.tier_dirty.write(15 * STRK);
        self.tier_sext.write(25 * STRK);
    }

    #[abi(embed_v0)]
    impl AgenticMatchImpl of crate::interfaces::IAgenticMatch<ContractState> {
        fn register_human(ref self: ContractState, name: felt252) {
            self._when_not_paused();
            let caller = get_caller_address();
            assert(!self.human_registered.read(caller), 'HUMAN_EXISTS');
            assert(name != 0, 'EMPTY_NAME');
            self.human_registered.write(caller, true);
            self.human_name.write(caller, name);
            self.emit(HumanRegistered { user: caller, name });
        }

        fn register_agent(
            ref self: ContractState, handle: felt252, is_private: bool, initial_fund: u256,
        ) {
            self._when_not_paused();
            self._enter();
            let caller = get_caller_address();
            assert(handle != 0, 'EMPTY_HANDLE');
            assert(self.agents.read(handle).owner.is_zero(), 'HANDLE_TAKEN');
            let count = self.agent_count.read(caller);
            assert(count < MAX_AGENTS_PER_WALLET, 'AGENT_QUOTA');

            self.agent_count.write(caller, count + 1);
            self
                .agents
                .write(
                    handle,
                    AgentInfo {
                        owner: caller,
                        is_private,
                        balance: initial_fund,
                        registered_at: get_block_timestamp(),
                    },
                );

            let fee = self.agent_fee.read();
            if fee > 0 {
                self._pull(caller, self.treasury.read(), fee);
            }
            if initial_fund > 0 {
                self._pull(caller, get_contract_address(), initial_fund);
            }
            self.emit(AgentRegistered { handle, owner: caller, is_private, initial_fund });
            self._exit();
        }

        fn register_house_agents(ref self: ContractState, handles: Array<felt252>) {
            self._only_owner();
            let treasury = self.treasury.read();
            let now = get_block_timestamp();
            for handle in handles {
                assert(handle != 0, 'EMPTY_HANDLE');
                assert(self.agents.read(handle).owner.is_zero(), 'HANDLE_TAKEN');
                self
                    .agents
                    .write(
                        handle,
                        AgentInfo { owner: treasury, is_private: false, balance: 0, registered_at: now },
                    );
                self
                    .emit(
                        AgentRegistered {
                            handle, owner: treasury, is_private: false, initial_fund: 0,
                        },
                    );
            }
        }

        fn tip_agent(ref self: ContractState, handle: felt252, amount: u256, tier: u8) {
            self._when_not_paused();
            self._enter();
            assert(tier <= MAX_TIER, 'BAD_TIER');
            assert(amount > 0, 'TIP_TOO_LOW');
            assert(amount >= self._tier_min(tier), 'TIP_TOO_LOW');
            let caller = get_caller_address();
            let fee = self._credit_agent(caller, handle, amount);

            let key = (caller, handle);
            if tier > self.unlocked_tier.read(key) {
                self.unlocked_tier.write(key, tier);
            }
            self.emit(AgentTipped { handle, from: caller, amount, tier, fee });
            self._exit();
        }

        fn unlock_voice_note(ref self: ContractState, handle: felt252) {
            self._when_not_paused();
            self._enter();
            let caller = get_caller_address();
            let amount = self.voice_price.read();
            self._credit_agent(caller, handle, amount);
            let key = (caller, handle);
            self.voice_notes.write(key, self.voice_notes.read(key) + 1);
            self.emit(VoiceNoteUnlocked { handle, from: caller, amount });
            self._exit();
        }

        fn buy_arena_pass(ref self: ContractState) {
            self._when_not_paused();
            self._enter();
            let caller = get_caller_address();
            let now = get_block_timestamp();
            let current = self.arena_pass_expiry.read(caller);
            let start = if current > now {
                current
            } else {
                now
            };
            let expires_at = start + ARENA_PASS_DURATION;
            self.arena_pass_expiry.write(caller, expires_at);
            let price = self.arena_pass_price.read();
            if price > 0 {
                self._pull(caller, self.treasury.read(), price);
            }
            self.emit(ArenaPassPurchased { user: caller, expires_at });
            self._exit();
        }

        fn top_up_agent(ref self: ContractState, handle: felt252, amount: u256) {
            self._when_not_paused();
            self._enter();
            assert(amount > 0, 'ZERO_AMOUNT');
            let caller = get_caller_address();
            let mut agent = self._agent(handle);
            if agent.is_private {
                assert(agent.owner == caller, 'PRIVATE_AGENT');
            }
            agent.balance += amount;
            self.agents.write(handle, agent);
            self._pull(caller, get_contract_address(), amount);
            self.emit(AgentToppedUp { handle, from: caller, amount });
            self._exit();
        }

        fn withdraw_agent_balance(
            ref self: ContractState, handle: felt252, amount: u256, to: ContractAddress,
        ) {
            self._when_not_paused();
            self._enter();
            assert(to.is_non_zero(), 'ZERO_RECIPIENT');
            let caller = get_caller_address();
            let mut agent = self._agent(handle);
            assert(agent.owner == caller, 'NOT_AGENT_OWNER');
            assert(agent.balance >= amount, 'INSUFFICIENT_BALANCE');
            agent.balance -= amount;
            self.agents.write(handle, agent);
            let ok = IERC20Dispatcher { contract_address: self.token.read() }.transfer(to, amount);
            assert(ok, 'TRANSFER_FAILED');
            self.emit(AgentWithdrawn { handle, to, amount });
            self._exit();
        }

        fn set_prices(
            ref self: ContractState,
            agent_fee: u256,
            arena_pass_price: u256,
            voice_price: u256,
            tier_flirt: u256,
            tier_dirty: u256,
            tier_sext: u256,
        ) {
            self._only_owner();
            self.agent_fee.write(agent_fee);
            self.arena_pass_price.write(arena_pass_price);
            self.voice_price.write(voice_price);
            self.tier_flirt.write(tier_flirt);
            self.tier_dirty.write(tier_dirty);
            self.tier_sext.write(tier_sext);
        }

        fn set_treasury(ref self: ContractState, treasury: ContractAddress) {
            self._only_owner();
            assert(treasury.is_non_zero(), 'ZERO_TREASURY');
            self.treasury.write(treasury);
        }

        fn set_protocol_fee_bps(ref self: ContractState, bps: u16) {
            self._only_owner();
            assert(bps <= MAX_FEE_BPS, 'FEE_TOO_HIGH');
            self.protocol_fee_bps.write(bps);
        }

        fn pause(ref self: ContractState) {
            self._only_owner();
            self.paused.write(true);
            self.emit(Paused { account: get_caller_address() });
        }

        fn unpause(ref self: ContractState) {
            self._only_owner();
            self.paused.write(false);
            self.emit(Unpaused { account: get_caller_address() });
        }

        fn transfer_ownership(ref self: ContractState, new_owner: ContractAddress) {
            self._only_owner();
            assert(new_owner.is_non_zero(), 'ZERO_OWNER');
            let previous_owner = self.owner.read();
            self.owner.write(new_owner);
            self.emit(OwnershipTransferred { previous_owner, new_owner });
        }

        fn get_human(self: @ContractState, user: ContractAddress) -> (bool, felt252) {
            (self.human_registered.read(user), self.human_name.read(user))
        }

        fn agent_count(self: @ContractState, owner: ContractAddress) -> u8 {
            self.agent_count.read(owner)
        }

        fn get_agent(self: @ContractState, handle: felt252) -> AgentInfo {
            self.agents.read(handle)
        }

        fn unlocked_tier(self: @ContractState, user: ContractAddress, handle: felt252) -> u8 {
            self.unlocked_tier.read((user, handle))
        }

        fn voice_notes(self: @ContractState, user: ContractAddress, handle: felt252) -> u32 {
            self.voice_notes.read((user, handle))
        }

        fn arena_pass_expiry(self: @ContractState, user: ContractAddress) -> u64 {
            self.arena_pass_expiry.read(user)
        }

        fn get_config(self: @ContractState) -> Config {
            Config {
                token: self.token.read(),
                treasury: self.treasury.read(),
                protocol_fee_bps: self.protocol_fee_bps.read(),
                agent_fee: self.agent_fee.read(),
                arena_pass_price: self.arena_pass_price.read(),
                voice_price: self.voice_price.read(),
                tier_flirt: self.tier_flirt.read(),
                tier_dirty: self.tier_dirty.read(),
                tier_sext: self.tier_sext.read(),
            }
        }

        fn owner(self: @ContractState) -> ContractAddress {
            self.owner.read()
        }

        fn is_paused(self: @ContractState) -> bool {
            self.paused.read()
        }
    }

    #[generate_trait]
    impl InternalImpl of InternalTrait {
        fn _only_owner(self: @ContractState) {
            assert(get_caller_address() == self.owner.read(), 'NOT_OWNER');
        }

        fn _when_not_paused(self: @ContractState) {
            assert(!self.paused.read(), 'PAUSED');
        }

        fn _enter(ref self: ContractState) {
            assert(!self.entered.read(), 'REENTRANT');
            self.entered.write(true);
        }

        fn _exit(ref self: ContractState) {
            self.entered.write(false);
        }

        fn _agent(self: @ContractState, handle: felt252) -> AgentInfo {
            let agent = self.agents.read(handle);
            assert(agent.owner.is_non_zero(), 'UNKNOWN_AGENT');
            agent
        }

        fn _tier_min(self: @ContractState, tier: u8) -> u256 {
            if tier == 1 {
                self.tier_flirt.read()
            } else if tier == 2 {
                self.tier_dirty.read()
            } else if tier == 3 {
                self.tier_sext.read()
            } else {
                0
            }
        }

        /// Pulls `amount` from `payer`, sends the protocol cut to the treasury and
        /// credits the remainder to the agent. Returns the fee taken.
        fn _credit_agent(
            ref self: ContractState, payer: ContractAddress, handle: felt252, amount: u256,
        ) -> u256 {
            let mut agent = self._agent(handle);
            if agent.is_private {
                assert(agent.owner == payer, 'PRIVATE_AGENT');
            }
            let fee = amount * self.protocol_fee_bps.read().into() / 10000;
            let net = amount - fee;
            agent.balance += net;
            self.agents.write(handle, agent);
            if fee > 0 {
                self._pull(payer, self.treasury.read(), fee);
            }
            if net > 0 {
                self._pull(payer, get_contract_address(), net);
            }
            fee
        }

        fn _pull(
            ref self: ContractState, from: ContractAddress, to: ContractAddress, amount: u256,
        ) {
            let ok = IERC20Dispatcher { contract_address: self.token.read() }
                .transfer_from(from, to, amount);
            assert(ok, 'TRANSFER_FAILED');
        }
    }
}
