/**
 * What each kind of transaction recently cost: median fee and gas of the last
 * successful single-message transactions of that kind. Kept in memory for ten
 * minutes per network, so page views do not turn into searches on the node.
 */

import { NextRequest, NextResponse } from "next/server";

import { ACTIONS, costRow, type ActionKind, type CostRow, type CostSample } from "@/lib/costSample";
import { txStatus } from "@/lib/txStatus";
import { chargedFeeUqor } from "@/lib/format";
import { getNetwork, networkIdFrom, type NetworkId } from "@/lib/registry";

export const dynamic = "force-dynamic";

const TTL_MS = 10 * 60_000;
const FEE_COLLECTOR = "qor17xpfvakm2amg962yls6f84z3kell8c5lyj5r7l";

interface Result {
  minGasPriceUqor: number | null;
  rows: CostRow[];
  readAt: string;
}
const cache = new Map<NetworkId, { at: number; value: Promise<Result> }>();

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

interface TxList {
  txs?: Array<{ body?: { messages?: unknown[] }; auth_info?: { fee?: { amount?: Array<{ denom: string; amount: string }> } } }>;
  tx_responses?: Array<{
    code: number; gas_used: string; gas_wanted: string;
    events?: Array<{ type: string; attributes: Array<{ key: string; value: string }> }>;
  }>;
}

async function sample(rest: string, kind: ActionKind, sinceHeight: number): Promise<CostSample[]> {
  const run = (q: string) =>
    getJson<TxList>(`${rest}/cosmos/tx/v1beta1/txs?query=${encodeURIComponent(q)}&order_by=ORDER_BY_DESC&limit=20`);
  const q = `message.action='${kind.typeUrl}'`;
  // Recent blocks first; the whole history only for rare kinds.
  let list = await run(`${q} AND tx.height>${sinceHeight}`);
  if ((list.tx_responses?.length ?? 0) < 5) list = await run(q);
  const out: CostSample[] = [];
  (list.tx_responses ?? []).forEach((r, i) => {
    const tx = list.txs?.[i];
    if (tx?.body?.messages?.length !== 1 || !txStatus(r).ok) return;
    const amounts = tx?.auth_info?.fee?.amount ?? [];
    const evm = amounts.some((x) => x.denom === "aqor");
    const fee = evm
      ? chargedFeeUqor(r.events ?? [], FEE_COLLECTOR)
      : amounts.length === 1 && amounts[0].denom === "uqor" ? BigInt(amounts[0].amount) : null;
    if (fee === null || fee <= 0n) return;
    out.push({ feeUqor: Number(fee), gasUsed: Number(r.gas_used), gasWanted: Number(r.gas_wanted) });
  });
  return out;
}

async function build(id: NetworkId): Promise<Result> {
  const rest = getNetwork(id).rest;
  const [status, config] = await Promise.all([
    getJson<{ height: string }>(`${rest}/cosmos/base/node/v1beta1/status`),
    getJson<{ minimum_gas_price?: string }>(`${rest}/cosmos/base/node/v1beta1/config`).catch(() => null),
  ]);
  const since = Math.max(0, Number(status.height) - 100_000);
  const rows: CostRow[] = [];
  let failed = 0;
  // Two searches at a time: nodes run only a few at once.
  for (let i = 0; i < ACTIONS.length; i += 2) {
    rows.push(...(await Promise.all(ACTIONS.slice(i, i + 2).map(async (kind) => {
      const s = await sample(rest, kind, since).catch(() => { failed++; return [] as CostSample[]; });
      return costRow(kind, s);
    }))));
  }
  if (failed === ACTIONS.length) throw new Error("the node did not answer the searches");
  const m = /^([\d.]+)uqor$/.exec(config?.minimum_gas_price ?? "");
  return { minGasPriceUqor: m ? Number(m[1]) : null, rows, readAt: new Date().toISOString() };
}

export async function GET(req: NextRequest) {
  const id = networkIdFrom(req);
  let hit = cache.get(id);
  if (!hit || Date.now() - hit.at > TTL_MS) {
    hit = { at: Date.now(), value: build(id) };
    cache.set(id, hit);
  }
  try {
    return NextResponse.json(await hit.value, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (cache.get(id) === hit) cache.delete(id);
    return NextResponse.json({ error: e instanceof Error ? e.message : "upstream error" }, { status: 502 });
  }
}
