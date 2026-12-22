/**
 * "Would this transaction fail?": the node's own dry run plus what a dry run
 * leaves out (the post-quantum key, EVM window limits, paused types, the fee).
 *
 * @file lib/check.ts
 */

import { fetchEvmWindow, fetchPausedTypes, fetchProtection, toAccount } from "@/lib/account";
import { evmCall, fetchAccountInfo, isPqcKeyType, lcd } from "@/lib/chain";
import type { CostRow } from "@/lib/costSample";
import { decodeEvmTx, decodeRevert } from "@/lib/evmTx";
import { formatQor } from "@/lib/format";
import { moduleLabel } from "@/lib/modules";
import { ACTION_TYPES, buildTx, parseQor, readPastedTx, simulate, type SimAction } from "@/lib/simulate";
import { evmAddressFromBech32 } from "@/lib/wallet";

export interface CheckStep {
  state: "ok" | "bad" | "warn" | "info";
  title: string;
  text?: string;
  /** Refusal text from the chain; shown with its plain-language reason. */
  log?: string;
}
export interface CheckResult {
  verdict: "pass" | "fail" | "unsure";
  steps: CheckStep[];
  /** Query string that reopens this check. */
  share?: string;
}

const finish = (steps: CheckStep[], share?: string): CheckResult => ({
  verdict: steps.some((s) => s.state === "bad") ? "fail" : steps.some((s) => s.state === "warn") ? "unsure" : "pass",
  // What needs attention first.
  steps: [...steps].sort((x, y) => ORDER[x.state] - ORDER[y.state]),
  share,
});
const ORDER = { bad: 0, warn: 1, ok: 2, info: 3 };

async function accountExists(addr: string): Promise<boolean | null> {
  try {
    await lcd(`cosmos/auth/v1beta1/accounts/${addr}`);
    return true;
  } catch (e) {
    return e instanceof Error && /not found/i.test(e.message) ? false : null;
  }
}

const NO_ACCOUNT: CheckStep = {
  state: "bad",
  title: "The sending account does not exist on this network yet.",
  text: "An account appears after it receives its first funds. Also check that the right network is selected.",
};

/** The dry run does not look at the post-quantum key, so this does. */
async function keyStep(addr: string, typeUrls: string[]): Promise<CheckStep> {
  const p = await fetchProtection(addr).catch(() => null);
  if (!p) return { state: "warn", title: "The quantum-safe key could not be checked.", text: "Try again in a moment." };
  if (p.hasKey) return { state: "ok", title: "The account has a registered quantum-safe key." };
  if (!p.required || typeUrls.every((t) => isPqcKeyType(t) || t === "/cosmos.slashing.v1beta1.MsgUnjail")) {
    return { state: "ok", title: "This transaction does not need a registered quantum-safe key." };
  }
  return {
    state: "bad",
    title: "The account has no registered quantum-safe key.",
    text: "Register the key first, from QoreX or the dashboard. Wallets that support it can do it before your first transaction.",
  };
}

async function pausedStep(typeUrls: string[]): Promise<CheckStep | null> {
  const paused = await fetchPausedTypes();
  if (!paused) return { state: "warn", title: "The list of paused transaction types could not be read." };
  const hit = typeUrls.filter((t) => paused.includes(t));
  return hit.length === 0 ? null : {
    state: "bad",
    title: "The network has paused this type of transaction.",
    text: `It cannot be sent until a governance vote reopens it: ${hit.map((t) => t.split(".").pop()).join(", ")}.`,
  };
}

async function typicalFee(action: SimAction): Promise<{ uqor: string; measured: boolean }> {
  try {
    const r = await fetch("/api/costs", { cache: "no-store" });
    const row = r.ok ? ((await r.json()) as { rows: CostRow[] }).rows.find((x) => x.id === action) : null;
    if (row?.medianFeeUqor) return { uqor: String(Math.round(row.medianFeeUqor)), measured: true };
  } catch { /* fall through to the fixed allowance */ }
  return { uqor: "50000", measured: false };
}

export interface FormInput { action: SimAction; from: string; to: string; amount: string }

export async function checkForm(f: FormInput): Promise<CheckResult> {
  const from = toAccount(f.from);
  let to = f.to.trim();
  if (f.action === "send") to = toAccount(to);
  else if (!/^qorvaloper1[a-z0-9]{20,}$/.test(to)) throw new Error("Choose a validator.");
  const amountUqor = f.action === "rewards" ? "0" : parseQor(f.amount);
  if (amountUqor === null || (f.action !== "rewards" && amountUqor === "0")) {
    throw new Error("Enter an amount larger than zero, with at most 6 decimals.");
  }
  const q = new URLSearchParams({ action: f.action, from });
  q.set(f.action === "send" ? "to" : "validator", to);
  if (f.action !== "rewards") q.set("amount", f.amount.trim());
  const share = q.toString();

  const typeUrls = [ACTION_TYPES[f.action]];
  const [exists, key, paused, fee, recipientExists] = await Promise.all([
    accountExists(from), keyStep(from, typeUrls), pausedStep(typeUrls), typicalFee(f.action),
    f.action === "send" ? accountExists(to) : Promise.resolve(true),
  ]);
  if (exists === false) return finish([NO_ACCOUNT], share);
  const acc = await fetchAccountInfo(from);
  if (!acc) throw new Error("The account could not be read right now. Try again in a moment.");

  const sim = await simulate(buildTx({ action: f.action, from, to, amountUqor }, acc.sequence, fee.uqor, "400000"));
  const steps: CheckStep[] = [sim.ok ? { state: "ok", title: "The network accepted the test run." } : { state: "bad", title: "", log: sim.log }, key];
  if (paused) steps.push(paused);
  steps.push({
    state: "info",
    title: `Likely fee: about ${formatQor(fee.uqor, 6)} QOR`,
    text: fee.measured
      ? "The middle value of recent transactions of this kind. The test included it, so the balance check covers amount and fee together."
      : "Recent fees could not be read, so this is a cautious allowance. The test included it.",
  });
  if (f.action === "send") {
    const mod = moduleLabel(to);
    if (mod) steps.push({ state: "warn", title: `The recipient is the network's own "${mod}" account.`, text: "No person controls it. Funds sent there cannot be sent back to you." });
    else if (to === from) steps.push({ state: "warn", title: "The sender and the recipient are the same account." });
    else if (recipientExists === false) steps.push({ state: "info", title: "The recipient has never been used on this network.", text: "That is normal for a new wallet. Compare the whole address once more." });
  }
  return finish(steps, share);
}

export async function checkPasted(input: string, fromText: string): Promise<CheckResult> {
  const text = input.replace(/\s+/g, "");
  // A raw EVM transaction starts with its type byte or an RLP list.
  if (/^(0x)?(0[124])?[cf][0-9a-f]+$/i.test(text) && text.replace(/^0x/i, "").length % 2 === 0) {
    let tx = null;
    try { tx = decodeEvmTx(text); } catch { /* not EVM: read it as a native transaction */ }
    if (tx) {
      if (!fromText.trim()) throw new Error("This is an EVM transaction. Fill in your account to check it.");
      return runEvm(toAccount(fromText), tx.to, tx.valueWei, tx.data, { gasLimit: tx.gasLimit, gasPriceWei: tx.gasPriceWei });
    }
  }
  const tx = readPastedTx(input);
  if (tx.typeUrls.includes("/cosmos.evm.vm.v1.MsgEthereumTx")) {
    throw new Error("This wraps an EVM transaction. Use the EVM call tab instead.");
  }
  const from = fromText.trim() ? toAccount(fromText) : null;
  const [sim, paused, key] = await Promise.all([
    simulate(tx.txBytes), pausedStep(tx.typeUrls), from ? keyStep(from, tx.typeUrls) : Promise.resolve(null),
  ]);
  const steps: CheckStep[] = [sim.ok ? { state: "ok", title: "The network accepted the test run." } : { state: "bad", title: "", log: sim.log }];
  if (paused) steps.push(paused);
  steps.push(key ?? { state: "warn", title: "The quantum-safe key was not checked.", text: "Fill in your account above and check again." });
  steps.push({ state: "info", title: `Contains: ${tx.typeUrls.map((t) => t.split(".").pop()).join(", ")}` });
  steps.push({ state: "info", title: tx.feeUqor ? `Fee in the transaction: ${formatQor(tx.feeUqor, 6)} QOR` : "The transaction has no fee in QOR yet; the wallet adds one." });
  if (tx.hadSignature) steps.push({ state: "info", title: "Its signatures were removed before the test, so they were not checked." });
  return finish(steps);
}

export async function checkEvm(f: { from: string; to: string; amount: string; data: string }): Promise<CheckResult> {
  const from = toAccount(f.from);
  const to = f.to.trim() ? evmAddressFromBech32(toAccount(f.to)) : null;
  const wei = f.amount.trim() ? parseQor(f.amount, 18) : "0";
  if (wei === null) throw new Error("Enter the QOR amount as a number, or leave it empty.");
  const data = f.data.trim() || "0x";
  if (!/^0x([0-9a-f]{2})*$/i.test(data)) throw new Error("Call data must be hex and start with 0x.");
  if (!to && data === "0x") throw new Error("Enter a recipient, or the contract code to deploy.");
  if (data.length > 262_144) throw new Error("The call data is too long to check here.");
  return runEvm(from, to, BigInt(wei), data, null);
}

async function evmRaw(method: string, params: unknown[]): Promise<{ result?: string; error?: string }> {
  const res = await fetch("/api/evm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ method, params }),
  });
  const b = await res.json().catch(() => null);
  if (!b || typeof b.error === "string") throw new Error(b?.error || `HTTP ${res.status}`);
  if (b.error) {
    const reason = decodeRevert(b.error.data);
    const msg = String(b.error.message ?? "refused");
    return { error: reason && !msg.includes(reason) ? `${msg}: ${reason}` : msg };
  }
  return { result: b.result };
}

const MAX_TX_GAS = 16_777_216n;
const WEI_PER_UQOR = 1_000_000_000_000n;

async function runEvm(
  from: string, to: string | null, valueWei: bigint, data: string,
  own: { gasLimit: bigint; gasPriceWei: bigint } | null,
): Promise<CheckResult> {
  const call = {
    from: evmAddressFromBech32(from), ...(to ? { to } : {}),
    value: "0x" + valueWei.toString(16), ...(data !== "0x" ? { data } : {}),
  };
  const [run, est, win, key, balance, price] = await Promise.all([
    evmRaw("eth_call", [call, "latest"]),
    evmRaw("eth_estimateGas", [call]),
    fetchEvmWindow(from).catch(() => null),
    keyStep(from, ["/cosmos.evm.vm.v1.MsgEthereumTx"]),
    evmCall<string>("eth_getBalance", [call.from, "latest"]).then(BigInt),
    evmCall<string>("eth_gasPrice").then(BigInt),
  ]);
  const steps: CheckStep[] = [key];
  steps.push(run.error ? { state: "bad", title: "", log: run.error } : { state: "ok", title: "The call itself succeeds in the test run." });

  const noWindow = /no open EVM authorisation window|no usable registered/i.test(est.error ?? "");
  const gas = own?.gasLimit ?? (est.result ? BigInt(est.result) : null);
  const maxFee = gas !== null ? gas * (own?.gasPriceWei || price) : null;

  if (!win) steps.push({ state: "warn", title: "The EVM window could not be read. Try again in a moment." });
  else if (!win.live) {
    if (key.state !== "bad") steps.push({ state: "bad", title: "The account has no open EVM window.", text: "Open one from QoreX or the dashboard, then send while it is open." });
  } else {
    const need = (valueWei + (maxFee ?? 0n) + WEI_PER_UQOR - 1n) / WEI_PER_UQOR;
    if (win.remainingTxs === "0") steps.push({ state: "bad", title: "The open EVM window has no transactions left." });
    else if (BigInt(win.remainingValueUqor) < need) {
      steps.push({ state: "bad", title: `The open EVM window has ${formatQor(win.remainingValueUqor, 6)} QOR left; amount and maximum fee need ${formatQor(need, 6)}.`, text: "Open a window with a higher limit." });
    } else steps.push({ state: "ok", title: `The EVM window is open for ${Number(win.remainingBlocks).toLocaleString()} more blocks.` });
  }
  // The same refusal is not repeated when the call or the window already said it.
  if (est.error && !noWindow && !run.error) steps.push({ state: "bad", title: "", log: est.error });
  if (gas !== null && gas > MAX_TX_GAS) steps.push({ state: "bad", title: "It needs more gas than the network allows in one transaction.", text: `The limit is ${MAX_TX_GAS.toLocaleString()}.` });
  if (own && est.result && BigInt(est.result) > own.gasLimit) steps.push({ state: "bad", title: `The gas limit is too low: ${own.gasLimit.toLocaleString()} set, about ${BigInt(est.result).toLocaleString()} needed.` });

  if (maxFee !== null) {
    if (balance < valueWei + maxFee && !run.error) steps.push({ state: "bad", title: "The balance does not cover the amount and the maximum fee together.", text: "Use a smaller amount or add QOR." });
    steps.push({ state: "info", title: `Fee: at most about ${formatQor(maxFee / WEI_PER_UQOR, 6)} QOR`, text: own ? "From the transaction's own gas limit and price." : "From the network's gas estimate and current price." });
  } else {
    steps.push({ state: "info", title: "The network gives a cost only when it would accept the transaction.", text: "Fix the points above and check again." });
  }
  return finish(steps);
}
