"use client";

// Whether the SVM lane accepts transactions on the active network, read from
// the chain (svm/v1/cluster_info.execution_enabled) rather than assumed per
// network: mainnet keeps it closed until a governance vote opens it, and the
// text must follow that vote without a redeploy. "unknown" while loading or
// when the read fails; callers then claim neither state.

import { useEffect, useState } from "react";

import { useNetwork } from "@/lib/network-provider";

export type SvmExecution = "open" | "closed" | "unknown";

export function useSvmExecution(): SvmExecution {
  const { networkId } = useNetwork();
  const [state, setState] = useState<SvmExecution>("unknown");

  useEffect(() => {
    let live = true;
    setState("unknown");
    fetch("/api/lcd/qorechain/svm/v1/cluster_info", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b: { execution_enabled?: unknown } | null) => {
        if (!live) return;
        if (b?.execution_enabled === true) setState("open");
        else if (b?.execution_enabled === false) setState("closed");
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [networkId]);

  return state;
}
