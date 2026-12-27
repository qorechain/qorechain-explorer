// node --experimental-strip-types --test tests/evmStatus.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchTx, txStatus } from "../lib/chain.ts";
import { toCsv } from "../lib/csv.ts";
import { slimTxList } from "../lib/slimTxList.ts";

// Reduced LCD response from qorechain-diana block 11062267 (issue #1).
// eth_getTransactionReceipt(evmHash) reports status 0x0 despite Cosmos code 0.
const evmHash = "0x485717e15ccb69cdb03d264774ad5db79459356c09c02484341a7f727fac83c7";
const hash = "8942BC3232FD5DDDF22CEDE2E246B7CBAAE1EAD9B2AEF593466BC13B352ED133";
const tx = {
  body: { messages: [{ "@type": "/cosmos.evm.vm.v1.MsgEthereumTx" }] },
  auth_info: { fee: { amount: [{ denom: "aqor", amount: "102000000000000000" }] } },
};
const hashAttr = { key: "ethereumTxHash", value: evmHash };
const failure = { key: "ethereumTxFailed", value: "execution reverted" };
const response = {
  txhash: hash, height: "11062267", timestamp: "2026-12-01T02:18:24Z",
  code: 0, gas_used: "200000", gas_wanted: "400000",
  events: [
    { type: "ethereum_tx", attributes: [hashAttr] },
    { type: "ethereum_tx", attributes: [hashAttr, failure, { key: "msg_index", value: "0" }] },
  ],
};

for (const id of [hash, evmHash]) {
  test(`reverted EVM call via ${id === hash ? "native" : "EVM"} hash fails in the UI and CSV`, async t => {
    t.mock.method(globalThis, "fetch", async (url: string) => {
      const body = url.includes("txs?")
        ? slimTxList({ txs: [tx], tx_responses: [response] })
        : { tx, tx_response: response };
      return Response.json(body);
    });
    const summary = await fetchTx(id);
    assert.equal(summary.hash, hash);
    assert.equal(summary.code, 0);
    assert.equal(txStatus(summary).ok, false);
    assert.equal(txStatus(summary).reason, "execution reverted");
    assert.equal(txStatus(summary).label, "EVM execution failed");
    assert.equal(txStatus(summary).short, "EVM failed");
    assert.equal(toCsv([summary], "").split("\r\n")[1].split(",")[3], "failed");
  });
}

test("list responses keep the failure and message index without unrelated EVM attributes", () => {
  const list = { tx_responses: [response] };
  const slim = slimTxList(list) as typeof list;
  assert.deepEqual(slim.tx_responses[0].events, [
    { type: "ethereum_tx", attributes: [failure, { key: "msg_index", value: "0" }] },
  ]);
});

test("a successful EVM call stays successful, including after list trimming", () => {
  // Testnet block 11062965, receipt status 0x1. No ethereumTxFailed attribute.
  const value = "0xc66593ff008aa37ba4213901d2a249483190fae7539d891ea70ee228610ece20";
  const success = { code: 0, events: [{ type: "ethereum_tx", attributes: [{ key: "ethereumTxHash", value }] }] };
  const list = { tx_responses: [success] };
  const slim = slimTxList(list) as typeof list;
  assert.equal(txStatus(success).ok, true);
  assert.deepEqual(slim.tx_responses[0].events, []);
  assert.equal(txStatus(slim.tx_responses[0]).ok, true);
});

test("ignore empty failure markers and unrelated events", () => {
  const events = [
    { type: "transfer", attributes: [failure] },
    { type: "ethereum_tx", attributes: [{ key: "ethereumTxFailed", value: "" }] },
  ];
  assert.equal(txStatus({ code: 0, events }).ok, true);
  assert.equal(txStatus({ code: 0, events: [...events, ...response.events] }).reason, "execution reverted");
});

test("native errors and account refusals take precedence over EVM failures", () => {
  const events = [...response.events, {
    type: "abstractaccount_execution_failed",
    attributes: [{ key: "lane", value: "evm" }, { key: "reason", value: "refused" }],
  }];
  const refused = txStatus({ code: 0, events });
  assert.equal(refused.label, "execution failed");
  assert.deepEqual(refused.refused, { lane: "evm", reason: "refused" });
  const native = txStatus({ code: 5, rawLog: "insufficient funds", events });
  assert.equal(native.label, "failed (code 5)");
  assert.equal(native.reason, "insufficient funds");
});
