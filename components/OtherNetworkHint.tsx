"use client";

/**
 * Shown under a "not found" on /tx and /block: if the same hash or height
 * exists on the other network, say so and link there. The link carries
 * ?network=, so it switches the network for this browser (proxy.ts).
 */

import { useEffect, useState } from "react";

import type { NetworkId } from "@/lib/registry";

const LABEL: Record<NetworkId, string> = { testnet: "Testnet", mainnet: "Mainnet" };
const NOUN = { tx: "transaction", block: "block" } as const;

export function OtherNetworkHint({ kind, id, href }: { kind: "tx" | "block"; id: string; href: string }) {
  const [network, setNetwork] = useState<NetworkId | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/elsewhere?kind=${kind}&id=${encodeURIComponent(id)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b) => {
        if (!cancelled && (b?.network === "testnet" || b?.network === "mainnet")) setNetwork(b.network);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [kind, id]);

  if (!network) return null;
  return (
    <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-sm text-emerald-900 dark:border-emerald-700 dark:bg-emerald-950 dark:text-emerald-100">
      This {NOUN[kind]} is on {LABEL[network]}.{" "}
      <a href={`${href}?network=${network}`} className="font-semibold underline underline-offset-2">
        Open it on {LABEL[network]}
      </a>
    </div>
  );
}
