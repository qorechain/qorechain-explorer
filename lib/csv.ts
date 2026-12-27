/** Account history as CSV. Pure, so it can be tested. */

import type { TxEvent } from "./chain";
import { txStatus } from "./txStatus.ts";
import { explainMessages } from "./explain.ts";

export interface CsvTx {
  hash: string;
  height: string;
  time: string;
  code: number;
  events?: TxEvent[];
  messagesFull: Array<Record<string, unknown>>;
  messageCount: number;
  feeAmounts: Array<{ denom: string; amount: string }>;
  memo: string;
}

/** Quotes a cell, and keeps spreadsheets from reading chain text as a formula. */
export function cell(v: string): string {
  const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

const qor = (u: bigint) => {
  const p = u.toString().padStart(7, "0");
  return `${p.slice(0, -6)}.${p.slice(-6)}`;
};

export function toCsv(txs: CsvTx[], addr: string): string {
  const rows = txs.map((t) => {
    const { ok } = txStatus(t);
    let out = 0n;
    let inn = 0n;
    for (const m of t.messagesFull) {
      if (!ok || m["@type"] !== "/cosmos.bank.v1beta1.MsgSend") continue;
      for (const c of (m.amount as Array<{ denom: string; amount: string }>) ?? []) {
        if (c.denom !== "uqor") continue;
        if (m.from_address === addr) out += BigInt(c.amount);
        if (m.to_address === addr) inn += BigInt(c.amount);
      }
    }
    const { lines, more } = explainMessages(t.messagesFull, t.messageCount);
    const what = lines.map((l) => l.map((p) => (typeof p === "string" ? p : p.address)).join("")).join("; ") + (more ? `; and ${more} more` : "");
    const mine = Object.entries(t.messagesFull[0] ?? {}).some(([k, v]) => /^(from_address|sender|delegator_address|voter|operator|proposer|holder|granter|depositor)$/.test(k) && v === addr);
    const fee = mine ? t.feeAmounts.find((f) => f.denom === "uqor") : undefined;
    return [
      t.time, t.hash, t.height, ok ? "success" : "failed", what,
      out ? qor(out) : "", inn ? qor(inn) : "", fee ? qor(BigInt(fee.amount)) : "", t.memo,
    ].map(cell).join(",");
  });
  return ["time,hash,block,result,what happened,sent QOR,received QOR,fee QOR,memo", ...rows].join("\r\n") + "\r\n";
}
