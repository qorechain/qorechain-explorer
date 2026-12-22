/**
 * One plain sentence per transaction message. Unknown message types return a
 * neutral sentence with the type name, never a guess.
 *
 * @file lib/explain.ts
 */

import { decodeCall, decodeEvmTx } from "./evmTx.ts";

/** Text, or an address the view turns into a link. */
export type Part = string | { address: string };
type Msg = Record<string, unknown>;

const s = (v: unknown) => (typeof v === "string" ? v : "");
const a = (v: unknown): Part => (s(v) ? { address: s(v) } : "an unknown account");

function units(amount: string, decimals: number): string {
  if (!/^\d+$/.test(amount)) return amount;
  const p = amount.padStart(decimals + 1, "0");
  const whole = BigInt(p.slice(0, -decimals)).toLocaleString("en-US");
  const frac = p.slice(-decimals).replace(/0+$/, "").slice(0, 8);
  return frac ? `${whole}.${frac}` : whole;
}

export function coins(v: unknown): string {
  const list = (Array.isArray(v) ? v : [v]).filter(Boolean) as Array<{ denom?: string; amount?: string }>;
  if (list.length === 0) return "nothing";
  return list
    .map((c) =>
      c.denom === "uqor" ? `${units(s(c.amount), 6)} QOR`
      : c.denom === "aqor" ? `${units(s(c.amount), 18)} QOR`
      : `${s(c.amount)} ${s(c.denom)}`)
    .join(" and ");
}

const VOTES: Record<string, string> = {
  VOTE_OPTION_YES: "yes", VOTE_OPTION_NO: "no", VOTE_OPTION_ABSTAIN: "abstain", VOTE_OPTION_NO_WITH_VETO: "no with veto",
};

function evm(m: Msg): Part[] {
  let from: Part = "An EVM account";
  const f = s(m.from);
  if (/^0x[0-9a-f]{40}$/i.test(f)) from = { address: f };
  else if (f) {
    try {
      const b = atob(f);
      if (b.length === 20) from = { address: "0x" + Array.from(b, (c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join("") };
    } catch { /* keep the neutral wording */ }
  }
  try {
    const tx = decodeEvmTx(s(m.raw));
    const value = tx.valueWei > 0n ? `${units(tx.valueWei.toString(), 18)} QOR` : "";
    if (!tx.to) return [from, " deployed a contract", value && ` and sent it ${value}`];
    const call = decodeCall(tx.data);
    if (call?.method === "transfer") return [from, " sent tokens of contract ", { address: tx.to }, " to ", a(call.address)];
    if (call?.method === "transferFrom") return [from, " moved tokens of contract ", { address: tx.to }, " to ", a(call.address)];
    if (call?.method === "approve") {
      return call.amount === 0n
        ? [from, " withdrew the permission of ", a(call.address), " on contract ", { address: tx.to }]
        : [from, " allowed ", a(call.address), " to use its tokens of contract ", { address: tx.to }];
    }
    if (call?.method === "setApprovalForAll") {
      return [from, call.amount === 0n ? " withdrew the permission of " : " allowed ", a(call.address), call.amount === 0n ? " on contract " : " to move all its tokens of contract ", { address: tx.to }];
    }
    if (tx.data.length > 2) return [from, " called contract ", { address: tx.to }, value && ` and sent it ${value}`];
    return [from, ` sent ${value || "0 QOR"} to `, { address: tx.to }];
  } catch {
    return [from, " made an EVM transaction"];
  }
}

function one(m: Msg): Part[] {
  const type = s(m["@type"]);
  const name = type.split(".").pop() ?? type;
  switch (type) {
    case "/cosmos.bank.v1beta1.MsgSend": return [a(m.from_address), ` sent ${coins(m.amount)} to `, a(m.to_address)];
    case "/cosmos.bank.v1beta1.MsgMultiSend": {
      const i = (m.inputs as Msg[] | undefined)?.[0];
      const n = (m.outputs as unknown[] | undefined)?.length ?? 0;
      return [a(i?.address), ` sent ${coins(i?.coins)} to ${n} accounts`];
    }
    case "/cosmos.staking.v1beta1.MsgDelegate": return [a(m.delegator_address), ` staked ${coins(m.amount)} with `, a(m.validator_address)];
    case "/cosmos.staking.v1beta1.MsgUndelegate": return [a(m.delegator_address), ` started unstaking ${coins(m.amount)} from `, a(m.validator_address)];
    case "/cosmos.staking.v1beta1.MsgBeginRedelegate": return [a(m.delegator_address), ` moved ${coins(m.amount)} of stake from `, a(m.validator_src_address), " to ", a(m.validator_dst_address)];
    case "/cosmos.staking.v1beta1.MsgCancelUnbondingDelegation": return [a(m.delegator_address), ` cancelled unstaking ${coins(m.amount)} from `, a(m.validator_address)];
    case "/cosmos.distribution.v1beta1.MsgWithdrawDelegatorReward": return [a(m.delegator_address), " collected staking rewards from ", a(m.validator_address)];
    case "/cosmos.distribution.v1beta1.MsgWithdrawValidatorCommission": return [a(m.validator_address), " collected its validator commission"];
    case "/cosmos.slashing.v1beta1.MsgUnjail": return [a(m.validator_addr), " asked to return as an active validator"];
    case "/cosmos.gov.v1.MsgVote":
    case "/cosmos.gov.v1beta1.MsgVote": return [a(m.voter), ` voted ${VOTES[s(m.option)] ?? s(m.option)} on proposal ${s(m.proposal_id)}`];
    case "/cosmos.gov.v1.MsgSubmitProposal": return [a(m.proposer), s(m.title) ? ` submitted the proposal "${s(m.title)}"` : " submitted a governance proposal"];
    case "/cosmos.gov.v1.MsgDeposit":
    case "/cosmos.gov.v1beta1.MsgDeposit": return [a(m.depositor), ` added a deposit of ${coins(m.amount)} to proposal ${s(m.proposal_id)}`];
    case "/cosmos.authz.v1beta1.MsgRevoke": return [a(m.granter), " withdrew a permission from ", a(m.grantee)];
    case "/cosmos.authz.v1beta1.MsgGrant": return [a(m.granter), " gave a permission to ", a(m.grantee)];
    case "/cosmos.evm.vm.v1.MsgEthereumTx": return evm(m);
    case "/cosmwasm.wasm.v1.MsgExecuteContract": return [a(m.sender), " called contract ", a(m.contract)];
    case "/cosmwasm.wasm.v1.MsgInstantiateContract": return [a(m.sender), ` created a contract from code ${s(m.code_id)}`];
    case "/cosmwasm.wasm.v1.MsgStoreCode": return [a(m.sender), " uploaded contract code"];
    case "/qorechain.pqc.v1.MsgRegisterPQCKey":
    case "/qorechain.pqc.v1.MsgRegisterPQCKeyV2": return [a(m.sender), " registered a quantum-safe key"];
    case "/qorechain.pqc.v1.MsgRotatePQCKey": return [a(m.sender), " replaced its quantum-safe key"];
    case "/qorechain.pqc.v1.MsgProvePQCKeyPossession": return [a(m.sender), " proved it holds its quantum-safe key"];
    case "/qorechain.pqc.v1.MsgRegisterConsensusPQKey": return [a(m.operator), " registered a quantum-safe key for its validator node"];
    case "/qorechain.pqc.v1.MsgOpenEVMWindow": return [a(m.sender), " opened an EVM window with its quantum-safe key"];
    case "/qorechain.pqc.v1.MsgCloseEVMWindow": return [a(m.sender), " closed its EVM window"];
    case "/qorechain.lightnode.v1.MsgRegisterLightNode": return [a(m.operator), " registered a light node"];
    case "/qorechain.lightnode.v1.MsgHeartbeat": return ["The light node of ", a(m.operator), " reported that it is online"];
    case "/qorechain.lightnode.v1.MsgClaimLightNodeRewards": return [a(m.operator), " collected its light node rewards"];
    case "/qorechain.stakingtier.v1.MsgClaimBonus": return [a(m.holder), " collected its staking tier bonus"];
    default: return [`A ${name.replace(/^Msg/, "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()} transaction`];
  }
}

const MAX_LINES = 4;

/** Up to four sentences, identical ones counted once; `more` is what is left out. */
export function explainMessages(messages: Msg[], total = messages.length): { lines: Part[][]; more: number } {
  const seen = new Map<string, { parts: Part[]; n: number }>();
  for (const m of messages) {
    const parts = one(m).filter((p) => p !== "");
    const key = JSON.stringify(parts);
    const hit = seen.get(key);
    if (hit) hit.n++;
    else seen.set(key, { parts, n: 1 });
  }
  const all = [...seen.values()];
  const shown = all.slice(0, MAX_LINES);
  const covered = shown.reduce((sum, x) => sum + x.n, 0);
  return {
    lines: shown.map((x) => (x.n > 1 ? [...x.parts, ` (${x.n} times)`] : x.parts)),
    more: Math.max(0, total - covered),
  };
}
