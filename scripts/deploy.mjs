#!/usr/bin/env node
// Declares and deploys the AgenticMatch contract, then registers the house agents.
//
// Usage (after `cd contracts && scarb build`):
//   STARKNET_NETWORK=sepolia \
//   DEPLOYER_ADDRESS=0x... DEPLOYER_PRIVATE_KEY=0x... \
//   [TREASURY_ADDRESS=0x...] [PROTOCOL_FEE_BPS=0] [STARKNET_RPC_URL=https://...] \
//   node scripts/deploy.mjs
//
// The deployer account must already be deployed and hold STRK for fees.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Account, CallData, RpcProvider, json, shortString } from 'starknet';
import { HOUSE_HANDLES, NETWORKS, STRK_TOKEN } from '../src/lib/networks.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const artifact = (name) =>
  json.parse(readFileSync(path.join(root, 'contracts/target/dev', name), 'utf8'));

function required(name) {
  const v = process.env[name];
  if (!v) {
    console.error(`Missing env var ${name}`);
    process.exit(1);
  }
  return v;
}

const networkKey = process.env.STARKNET_NETWORK || 'sepolia';
const network = NETWORKS[networkKey];
if (!network) {
  console.error(`STARKNET_NETWORK must be one of: ${Object.keys(NETWORKS).join(', ')}`);
  process.exit(1);
}

const deployerAddress = required('DEPLOYER_ADDRESS');
const deployerKey = required('DEPLOYER_PRIVATE_KEY');
const treasury = process.env.TREASURY_ADDRESS || deployerAddress;
const feeBps = Number(process.env.PROTOCOL_FEE_BPS || 0);
if (!Number.isInteger(feeBps) || feeBps < 0 || feeBps > 2000) {
  console.error('PROTOCOL_FEE_BPS must be an integer between 0 and 2000');
  process.exit(1);
}

const provider = new RpcProvider({ nodeUrl: process.env.STARKNET_RPC_URL || network.defaultRpc });
const chainId = await provider.getChainId();
if (BigInt(chainId) !== BigInt(network.chainId)) {
  console.error(`RPC chain id ${chainId} does not match ${networkKey} (${network.chainId})`);
  process.exit(1);
}

const account = new Account({ provider, address: deployerAddress, signer: deployerKey });

const sierra = artifact('agentic_match_AgenticMatch.contract_class.json');
const casm = artifact('agentic_match_AgenticMatch.compiled_contract_class.json');
const constructorCalldata = new CallData(sierra.abi).compile('constructor', {
  owner: deployerAddress,
  token: STRK_TOKEN,
  treasury,
  protocol_fee_bps: feeBps,
});

console.log(`Network:  ${network.label}`);
console.log(`Deployer: ${deployerAddress}`);
console.log(`Treasury: ${treasury}  (protocol fee ${feeBps} bps)`);
console.log('Declaring + deploying AgenticMatch...');

const { declare, deploy } = await account.declareAndDeploy({
  contract: sierra,
  casm,
  constructorCalldata,
});
const contractAddress = deploy.contract_address;
console.log(`Class hash:       ${declare.class_hash}`);
console.log(`Contract address: ${contractAddress}`);

console.log(`Registering ${HOUSE_HANDLES.length} house agents...`);
const handles = HOUSE_HANDLES.map((h) => shortString.encodeShortString(h));
const { transaction_hash } = await account.execute({
  contractAddress,
  entrypoint: 'register_house_agents',
  calldata: CallData.compile({ handles }),
});
await provider.waitForTransaction(transaction_hash);
console.log(`House agents registered: ${network.explorer}/tx/${transaction_hash}`);

const envName = `VITE_CONTRACT_ADDRESS_${networkKey.toUpperCase()}`;
console.log('\nAdd this to your Vercel project env vars (and .env.local for dev):');
console.log(`${envName}=${contractAddress}`);
