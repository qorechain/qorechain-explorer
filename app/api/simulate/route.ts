/**
 * Dry run of a transaction on the active network. POST { txBytes: base64 }.
 * Only the node's simulate route is ever called: nothing can be broadcast from
 * here. The page has already removed the signatures (lib/simulate.ts).
 */

import { NextRequest, NextResponse } from "next/server";

import { getNetwork, networkIdFrom } from "@/lib/registry";

export const dynamic = "force-dynamic";

const MAX_BASE64 = 400_000;

export async function POST(req: NextRequest) {
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BASE64 + 1000) {
    return NextResponse.json({ error: "transaction too large to check" }, { status: 413 });
  }
  const { txBytes } = (await req.json().catch(() => ({}))) as { txBytes?: unknown };
  if (
    typeof txBytes !== "string" || !txBytes || txBytes.length > MAX_BASE64 ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(txBytes)
  ) {
    return NextResponse.json({ error: "txBytes must be a base64 transaction" }, { status: 400 });
  }
  try {
    const res = await fetch(`${getNetwork(networkIdFrom(req)).rest}/cosmos/tx/v1beta1/simulate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tx_bytes: txBytes }),
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    const body = (await res.json()) as { gas_info?: { gas_used?: string }; message?: string };
    if (res.ok && body.gas_info) {
      return NextResponse.json({ ok: true, gasUsed: body.gas_info.gas_used ?? "0" });
    }
    if (typeof body.message === "string") {
      return NextResponse.json({ ok: false, log: body.message.slice(0, 2000) });
    }
    return NextResponse.json({ error: `node answered HTTP ${res.status}` }, { status: 502 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "upstream error" }, { status: 502 });
  }
}
