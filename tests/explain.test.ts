// node --experimental-strip-types --test tests/explain.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { explainMessages, coins } from "../lib/explain.ts";
import { decodeCall, decodeEvmTx, decodeRevert } from "../lib/evmTx.ts";
import { cleanLog, explainFailure } from "../lib/failure.ts";
import { cell, toCsv } from "../lib/csv.ts";
import { costRow, median } from "../lib/costSample.ts";

const A = "qor1qqpeesgn79wqvdtgcrwg868yz7c7xgvs7q3ecg";
const B = "qor1qqzgyk7ectja0ep29sqdysde7a5yxljaa282ke";
const send = { "@type": "/cosmos.bank.v1beta1.MsgSend", from_address: A, to_address: B, amount: [{ denom: "uqor", amount: "215700000" }] };
const text = (m: Record<string, unknown>) =>
  explainMessages([m]).lines[0].map((p) => (typeof p === "string" ? p : p.address)).join("");

// Two EVM transactions recorded on mainnet.
const LEGACY = "0xf86709851a3185c500830f4240941b02256343c9b3ee936e735dd9550c2ebd0bd1588080824cb6a068df012e6d72db31864b3d2fc66b0884bf394ddbb11dbc546625621c355d2d56a03e33ccd6728320cdc7fdb62ee1a0ab047423397c242a8ed838a039b99e12fdd0";

test("messages become sentences", () => {
  assert.equal(text(send), `${A} sent 215.7 QOR to ${B}`);
  assert.match(text({ "@type": "/x.y.MsgDoSomethingNew" }), /^A do something new transaction$/);
});

test("repeated messages are counted and the rest is reported", () => {
  const r = explainMessages([send, send], 250);
  assert.equal(r.lines.length, 1);
  assert.equal(r.lines[0].at(-1), " (2 times)");
  assert.equal(r.more, 248);
});

test("amounts keep full precision", () => {
  assert.equal(coins([{ denom: "uqor", amount: "9007199254740993000001" }]), "9,007,199,254,740,993.000001 QOR");
  assert.equal(coins([{ denom: "uqor", amount: "1" }]), "0.000001 QOR");
});

test("raw EVM transactions are read", () => {
  const t = decodeEvmTx(LEGACY);
  assert.equal(t.to, "0x1b02256343c9b3ee936e735dd9550c2ebd0bd158");
  assert.equal(t.gasLimit, 1_000_000n);
  assert.equal(t.gasPriceWei, 112_500_000_000n);
  assert.equal(t.valueWei, 0n);
  assert.throws(() => decodeEvmTx(LEGACY.slice(0, 80)));
  assert.throws(() => decodeEvmTx("0x"));
  // unsigned type 2: [chainId, nonce, tip, maxFee, gas, to, value, data, accessList]
  const t2 = decodeEvmTx("0x02e18226490102038252089400000000000000000000000000000000000000028080c0");
  assert.equal(t2.gasLimit, 21000n);
  assert.equal(t2.to, "0x0000000000000000000000000000000000000002");
});

test("token calls and revert reasons are decoded", () => {
  const word = (h: string) => h.padStart(64, "0");
  const c = decodeCall("0x095ea7b3" + word("1b02256343c9b3ee936e735dd9550c2ebd0bd158") + "f".repeat(64));
  assert.equal(c?.method, "approve");
  assert.equal(c?.address, "0x1b02256343c9b3ee936e735dd9550c2ebd0bd158");
  assert.equal(decodeCall("0x095ea7b3")?.method, null);
  const msg = Buffer.from("not enough").toString("hex").padEnd(64, "0");
  assert.equal(decodeRevert("0x08c379a0" + word("20") + word("a") + msg), "not enough");
  assert.match(decodeRevert("0x4e487b71" + word("12"))!, /divided by zero/);
  assert.equal(decodeRevert("0xdeadbeef"), "contract error 0xdeadbeef");
  assert.equal(decodeRevert(undefined), null);
});

test("real refusals from the network get the right reason", () => {
  const cases: Array<[string, RegExp]> = [
    ["failed to execute message; message index: 0: spendable balance 19685000uqor is smaller than 19730000uqor: insufficient funds", /19\.685 available, 19\.73 needed/],
    ["failed to execute message; message index: 0: failed to delegate; 2207000uqor is smaller than 999999999999999uqor: insufficient funds", /Not enough QOR to stake/],
    ["account sequence mismatch, expected 0, got 5: incorrect account sequence", /Wrong order number/],
    ["failed to execute message; message index: 0: invalid to address: decoding bech32 failed: string not all lowercase", /addresses is not valid/],
    ["rpc error: code = Unknown desc = codespace pqc code 26: no open EVM authorisation window: account qor1x has no usable registered post-quantum key; the EVM lane requires one", /no usable quantum-safe key/],
    ["codespace pqc code 26: no open EVM authorisation window", /no open EVM window/],
    ["rpc error: code = Internal desc = insufficient balance for transfer", /Not enough funds/],
    ["execution reverted: not enough", /contract refused/],
  ];
  for (const [log, want] of cases) assert.match(explainFailure(log)?.title ?? "(none)", want, log);
  assert.equal(explainFailure("something nobody has seen"), null);
  assert.equal(cleanLog("a: b [cosmos/cosmos-sdk@v0.53.8/x/bank/keeper/send.go:298] with gas used: '86900'"), "a: b");
});

test("CSV is quoted and formula-safe", () => {
  assert.equal(cell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
  const tx = { hash: "H", height: "1", time: "t", code: 0, messagesFull: [send], messageCount: 1, feeAmounts: [{ denom: "uqor", amount: "30000" }], memo: "a,b" };
  const sent = toCsv([tx], A).split("\r\n")[1];
  assert.ok(sent.endsWith(',215.700000,,0.030000,"a,b"'), sent);
  const got = toCsv([tx], B).split("\r\n")[1];
  assert.ok(got.endsWith(',,215.700000,,"a,b"'), got);
  assert.ok(toCsv([{ ...tx, code: 5 }], A).split("\r\n")[1].endsWith(',,,0.030000,"a,b"'));
});

test("costs use the middle value and say when there is no data", () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 2, 3]), 2.5);
  const kind = { id: "x", label: "X", typeUrl: "/x" };
  assert.equal(costRow(kind, []).medianFeeUqor, null);
  assert.equal(costRow(kind, [{ feeUqor: 5, gasUsed: 1, gasWanted: 2 }]).highFeeUqor, 5);
});
