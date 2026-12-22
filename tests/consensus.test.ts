// node --experimental-strip-types --test tests/consensus.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { consensusAddressB64, proposerIndex } from "../lib/consensus.ts";

// Mainnet validator "boson": consensus key and the proposer address that
// block 4,881,500 carries in its header.
const BOSON_ADDR = "2/g4d/e/EyG7BXf6vUeksOu01MA=";

test("proposer index maps a header proposer to its validator", async () => {
  const r = await fetch("https://api.qore.host/cosmos/staking/v1beta1/validators?pagination.limit=200").catch(() => null);
  if (!r?.ok) return; // offline: the pure checks below still run
  const vals = (await r.json()).validators.map((v: any) => ({
    operatorAddress: v.operator_address,
    moniker: v.description.moniker,
    consensusPubkey: v.consensus_pubkey,
  }));
  const idx = await proposerIndex(vals);
  assert.equal(idx.get(BOSON_ADDR)?.moniker, "boson");
});

test("consensus address is 20 bytes of SHA-256 of the key", async () => {
  const addr = await consensusAddressB64(btoa("\x00".repeat(32)));
  assert.equal(atob(addr).length, 20);
});

test("non-ed25519 keys are skipped", async () => {
  const idx = await proposerIndex([
    { operatorAddress: "x", moniker: "m", consensusPubkey: { "@type": "/cosmos.crypto.secp256k1.PubKey", key: btoa("a") } },
    { operatorAddress: "y", moniker: "n", consensusPubkey: null },
  ]);
  assert.equal(idx.size, 0);
});
