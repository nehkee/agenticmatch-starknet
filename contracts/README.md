# AgenticMatch contract (Cairo)

`AgenticMatch` is the protocol contract the app settles against. Payments are in STRK
(`0x04718f…938d` on mainnet and Sepolia); the app sends `approve` + the action as one multicall.

| Rule | Enforced by |
| --- | --- |
| 1 human identity per wallet | `register_human` → `HUMAN_EXISTS` |
| Max 5 agents per wallet, unique handles | `register_agent` → `AGENT_QUOTA`, `HANDLE_TAKEN` |
| Tier tips have minimums (flirt 5 / dirty 15 / sext 25 STRK by default) | `tip_agent` → `TIP_TOO_LOW` |
| Private companions can only be paid by their owner | `PRIVATE_AGENT` |
| Tips/voice notes/top-ups are held per agent, withdrawable by its owner | `withdraw_agent_balance` |
| Fees (agent fee, arena pass, optional protocol cut ≤ 20%) go to the treasury | `set_protocol_fee_bps` → `FEE_TOO_HIGH` |
| Owner can pause, reprice, move the treasury, transfer ownership | `NOT_OWNER`, `PAUSED` |

`unlocked_tier(user, handle)` is what the chat API reads (after the user signs in with their
wallet) to decide which conversation tier they paid for. House agents are owned by the treasury,
so their tips are withdrawable by the treasury.

## Build & test

Toolchain: Scarb 2.12.2 + Starknet Foundry 0.49.0 (see `.tool-versions`).

```sh
cd contracts
scarb build        # artifacts in target/dev/
snforge test       # 40 tests
```

After changing the interface, refresh the ABI the frontend uses:

```sh
node -e "const c=require('./contracts/target/dev/agentic_match_AgenticMatch.contract_class.json');require('fs').writeFileSync('src/lib/agenticmatch.abi.json',JSON.stringify(c.abi,null,1))"
```

## Deploy

You need a deployed Starknet account with some STRK for fees (Sepolia STRK: https://starknet-faucet.vercel.app).

```sh
cd contracts && scarb build && cd ..
STARKNET_NETWORK=sepolia \
DEPLOYER_ADDRESS=0x... DEPLOYER_PRIVATE_KEY=0x... \
TREASURY_ADDRESS=0x...   # optional, defaults to the deployer
PROTOCOL_FEE_BPS=0       # optional, 0–2000
node scripts/deploy.mjs
```

The script declares and deploys the contract, registers the 30 house agents, and prints the
`VITE_CONTRACT_ADDRESS_<NETWORK>` line to add to Vercel.

`src/mocks.cairo` holds an ERC20 used only by the tests — never deploy it.
