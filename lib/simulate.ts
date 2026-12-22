/**
 * Builds unsigned transactions for a dry run and reads pasted ones. Signatures
 * found in a pasted transaction are dropped here, in the browser, before
 * anything is sent anywhere: what leaves the page cannot be broadcast.
 *
 * @file lib/simulate.ts
 */

import { TxBody, AuthInfo, TxRaw, Fee, ModeInfo, SignerInfo } from "cosmjs-types/cosmos/tx/v1beta1/tx";
import { MsgSend } from "cosmjs-types/cosmos/bank/v1beta1/tx";
import { MsgDelegate, MsgUndelegate } from "cosmjs-types/cosmos/staking/v1beta1/tx";
import { MsgWithdrawDelegatorReward } from "cosmjs-types/cosmos/distribution/v1beta1/tx";
import { Any } from "cosmjs-types/google/protobuf/any";
import { fromBase64, fromHex, toBase64 } from "@cosmjs/encoding";

export type SimAction = "send" | "delegate" | "undelegate" | "rewards";

export interface SimForm {
  action: SimAction;
  from: string;
  /** Recipient, or the validator. */
  to: string;
  amountUqor: string;
}

export const ACTION_TYPES: Record<SimAction, string> = {
  send: "/cosmos.bank.v1beta1.MsgSend",
  delegate: "/cosmos.staking.v1beta1.MsgDelegate",
  undelegate: "/cosmos.staking.v1beta1.MsgUndelegate",
  rewards: "/cosmos.distribution.v1beta1.MsgWithdrawDelegatorReward",
};

function message(f: SimForm): Any {
  const amount = { denom: "uqor", amount: f.amountUqor };
  const value =
    f.action === "send" ? MsgSend.encode(MsgSend.fromPartial({ fromAddress: f.from, toAddress: f.to, amount: [amount] }))
    : f.action === "delegate" ? MsgDelegate.encode(MsgDelegate.fromPartial({ delegatorAddress: f.from, validatorAddress: f.to, amount }))
    : f.action === "undelegate" ? MsgUndelegate.encode(MsgUndelegate.fromPartial({ delegatorAddress: f.from, validatorAddress: f.to, amount }))
    : MsgWithdrawDelegatorReward.encode(MsgWithdrawDelegatorReward.fromPartial({ delegatorAddress: f.from, validatorAddress: f.to }));
  return Any.fromPartial({ typeUrl: ACTION_TYPES[f.action], value: value.finish() });
}

/** Unsigned transaction carrying the fee, so the dry run also proves it is affordable. */
export function buildTx(f: SimForm, sequence: string, feeUqor: string, gasLimit: string): string {
  const body = TxBody.encode(TxBody.fromPartial({ messages: [message(f)] })).finish();
  const auth = AuthInfo.encode(AuthInfo.fromPartial({
    signerInfos: [SignerInfo.fromPartial({ modeInfo: ModeInfo.fromPartial({ single: { mode: 1 } }), sequence: BigInt(sequence) })],
    fee: Fee.fromPartial({ amount: [{ denom: "uqor", amount: feeUqor }], gasLimit: BigInt(gasLimit) }),
  })).finish();
  return toBase64(TxRaw.encode(TxRaw.fromPartial({ bodyBytes: body, authInfoBytes: auth, signatures: [new Uint8Array(0)] })).finish());
}

export interface PastedTx {
  txBytes: string;
  typeUrls: string[];
  feeUqor: string | null;
  hadSignature: boolean;
}

/** Reads a base64 or hex transaction (or sign document). Throws when it is neither. */
export function readPastedTx(input: string): PastedTx {
  const text = input.replace(/\s+/g, "");
  if (!text) throw new Error("Paste a transaction first.");
  const isHex = /^(0x)?([0-9a-f]{2})+$/i.test(text);
  let raw: TxRaw;
  let body: TxBody;
  let auth: AuthInfo;
  try {
    const bytes = isHex ? fromHex(text.replace(/^0x/i, "")) : fromBase64(text);
    raw = TxRaw.decode(bytes);
    body = TxBody.decode(raw.bodyBytes);
    auth = AuthInfo.decode(raw.authInfoBytes);
  } catch {
    throw new Error("This is not a transaction in base64 or hex form.");
  }
  if (body.messages.length === 0 || body.messages.some((m) => !m.typeUrl.startsWith("/"))) {
    throw new Error("This is not a transaction in base64 or hex form.");
  }
  const n = Math.max(1, auth.signerInfos.length);
  const fee = auth.fee?.amount.find((c) => c.denom === "uqor")?.amount ?? null;
  return {
    txBytes: toBase64(TxRaw.encode(TxRaw.fromPartial({
      bodyBytes: raw.bodyBytes,
      authInfoBytes: raw.authInfoBytes,
      signatures: Array.from({ length: n }, () => new Uint8Array(0)),
    })).finish()),
    typeUrls: [...new Set(body.messages.map((m) => m.typeUrl))],
    feeUqor: fee,
    hadSignature: raw.signatures.some((x) => x.length > 0),
  };
}

/** "1.5" → "1500000"; null when it is not a positive amount with up to 6 decimals. */
export function parseQor(text: string, decimals = 6): string | null {
  const m = /^(\d{1,15})(?:\.(\d+))?$/.exec(text.trim());
  if (!m || (m[2]?.length ?? 0) > decimals) return null;
  return BigInt(m[1] + (m[2] ?? "").padEnd(decimals, "0")).toString();
}

export async function simulate(txBytes: string): Promise<{ ok: true; gasUsed: string } | { ok: false; log: string }> {
  const res = await fetch("/api/simulate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ txBytes }),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body) throw new Error(body?.error || `HTTP ${res.status}`);
  return body;
}
