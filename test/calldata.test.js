// Checks that the frontend's hand-built calldata matches what the compiled ABI expects.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CallData, cairo, shortString } from 'starknet';

const abi = JSON.parse(readFileSync(new URL('../src/lib/agenticmatch.abi.json', import.meta.url)));
const cd = new CallData(abi);
process.env.VITE_CONTRACT_ADDRESS_SEPOLIA = '0x1234';
const { buildCalls } = await import('../src/lib/chain.js');
const { NETWORKS, STRK_TOKEN } = await import('../src/lib/networks.js');
const net = NETWORKS.sepolia;
const big = 25n * 10n ** 18n;
const norm = (arr) => arr.map((x) => BigInt(x).toString());

function check(action, args, abiArgs, pay = 0n) {
  const calls = buildCalls(net, action, args, pay);
  const call = calls[calls.length - 1];
  assert.equal(call.entrypoint, action);
  assert.equal(call.contractAddress, '0x1234');
  assert.deepEqual(norm(call.calldata), norm(cd.compile(action, abiArgs)), action);
  if (pay > 0n) {
    assert.equal(calls[0].contractAddress, STRK_TOKEN);
    assert.equal(calls[0].entrypoint, 'approve');
    assert.deepEqual(norm(calls[0].calldata), norm(['0x1234', pay & ((1n << 128n) - 1n), pay >> 128n]));
  } else assert.equal(calls.length, 1);
}

test('calldata matches the contract ABI for every action', () => {
  const h = shortString.encodeShortString('sienna');
  check('register_human', { name: 'Alice' }, { name: shortString.encodeShortString('Alice') });
  check('register_agent', { handle: 'sienna', isPrivate: true, fund: big }, { handle: h, is_private: true, initial_fund: cairo.uint256(big) }, big);
  check('tip_agent', { handle: 'sienna', amount: big, tier: 3 }, { handle: h, amount: cairo.uint256(big), tier: 3 }, big);
  check('unlock_voice_note', { handle: 'sienna' }, { handle: h }, big);
  check('buy_arena_pass', {}, {}, big);
  check('top_up_agent', { handle: 'sienna', amount: big }, { handle: h, amount: cairo.uint256(big) }, big);
  check('withdraw_agent_balance', { handle: 'sienna', amount: big, to: '0xabc' }, { handle: h, amount: cairo.uint256(big), to: '0xabc' });
});

test('view outputs have the layout the frontend decodes', () => {
  const fn = (name) => abi.flatMap((x) => (x.type === 'interface' ? x.items : [])).find((f) => f.name === name);
  const struct = (name) => abi.find((x) => x.type === 'struct' && x.name.endsWith(name));
  assert.deepEqual(struct('::Config').members.map((m) => m.name), ['token', 'treasury', 'protocol_fee_bps', 'agent_fee', 'arena_pass_price', 'voice_price', 'tier_flirt', 'tier_dirty', 'tier_sext']);
  assert.deepEqual(struct('::AgentInfo').members.map((m) => m.name), ['owner', 'is_private', 'balance', 'registered_at']);
  assert.match(fn('get_human').outputs[0].type, /\(core::bool, core::felt252\)/);
  assert.match(fn('arena_pass_expiry').outputs[0].type, /u64/);
  assert.match(fn('unlocked_tier').outputs[0].type, /u8/);
});
