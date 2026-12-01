/**
 * "Is it on the other network?" for the not-found states of /tx and /block.
 *
 * GET /api/elsewhere?kind=tx&id=<64 hex, or 0x + 64 hex for an EVM hash>   or   ?kind=block&id=<height>
 *   → { network: "testnet" | "mainnet" | null }
 *
 * Only the network the visitor is NOT on is asked, through its public REST,
 * with a fixed path built from a validated id (REST for txs, RPC for blocks). Nothing else is forwarded.
 */

import { NextRequest, NextResponse } from "next/server";

import { getActiveNetworkId, getNetwork, NETWORK_COOKIE, type NetworkId } from "@/lib/registry";

export const dynamic = "force-dynamic";

/** The other network's REST paths to try, in order, for a validated id. */
function upstreamPaths(kind: string | null, id: string | null): string[] | null {
  if (!id) return null;
  if (kind === "tx") {
    const h = id.replace(/^0x/i, "");
    if (!/^[0-9a-fA-F]{64}$/.test(h)) return null;
    // An EVM hash is indexed in lower case; a bare 64-hex id may be either kind.
    const evm = `cosmos/tx/v1beta1/txs?query=${encodeURIComponent(`ethereum_tx.ethereumTxHash='0x${h.toLowerCase()}'`)}&limit=1`;
    return /^0x/i.test(id) ? [evm] : [`cosmos/tx/v1beta1/txs/${h.toUpperCase()}`, evm];
  }
  if (kind === "block") {
    return /^[1-9][0-9]{0,15}$/.test(id) ? [`rpc:block?height=${id}`] : null;
  }
  return null;
}

async function exists(url: string, isQuery: boolean): Promise<boolean> {
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(8000) });
  if (!res.ok) return false;
  if (!isQuery) return true;
  const j = (await res.json().catch(() => null)) as { tx_responses?: unknown[] } | null;
  return (j?.tx_responses?.length ?? 0) > 0;
}

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const paths = upstreamPaths(q.get("kind"), q.get("id"));
  const headers = { "Cache-Control": "no-store" };
  if (!paths) return NextResponse.json({ error: "bad request" }, { status: 400, headers });

  const current = getActiveNetworkId(req.cookies.get(NETWORK_COOKIE)?.value);
  const other: NetworkId = current === "mainnet" ? "testnet" : "mainnet";
  const net = getNetwork(other);
  const rest = net.rest.replace(/\/+$/, "");
  const rpc = net.rpc.replace(/\/+$/, "");
  for (const path of paths) {
    // Blocks are asked of the RPC (an unknown height answers non-200), txs of the REST.
    const url = path.startsWith("rpc:") ? `${rpc}/${path.slice(4)}` : `${rest}/${path}`;
    try {
      if (await exists(url, path.includes("?query="))) {
        return NextResponse.json({ network: other }, { headers });
      }
    } catch {
      // try the next form, then answer null
    }
  }
  return NextResponse.json({ network: null }, { headers });
}
