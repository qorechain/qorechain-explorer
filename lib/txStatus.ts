import type { TxEvent } from "./chain";

interface Status {
  ok: boolean;
  label: string;
  short: string;
  reason?: string;
  refused?: { lane: string; reason: string };
}

/** Inclusion with code 0 does not guarantee that the inner execution succeeded. */
export function txStatus(tx: { code: number; events?: TxEvent[]; rawLog?: string }): Status {
  if (tx.code !== 0) {
    return { ok: false, label: `failed (code ${tx.code})`, short: `code ${tx.code}`, reason: tx.rawLog };
  }

  const events = tx.events ?? [];
  const refusal = events.find((e) => e.type === "abstractaccount_execution_failed");
  if (refusal) {
    const get = (key: string) => refusal.attributes.find((a) => a.key === key)?.value ?? "";
    const reason = get("reason");
    return {
      ok: false, label: "execution failed", short: "exec failed",
      reason: reason || "the authorised execution was refused",
      refused: { lane: get("lane"), reason },
    };
  }

  // A hash-only event can precede the event containing the VM result.
  for (const e of events) {
    if (e.type !== "ethereum_tx") continue;
    const reason = e.attributes.find((a) => a.key === "ethereumTxFailed" && a.value?.trim())?.value;
    if (reason) return { ok: false, label: "EVM execution failed", short: "EVM failed", reason };
  }
  return { ok: true, label: "success", short: "success" };
}
