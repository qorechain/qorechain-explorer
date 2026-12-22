"use client";

import { useEffect, useState } from "react";

import { fetchValidators } from "@/lib/chain";

/** One read per page load, shared by every name on it. */
let names: Promise<Record<string, string>> | null = null;

export function useValidatorName(address: string): string | null {
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    if (!address.startsWith("qorvaloper1")) return;
    let cancelled = false;
    names ??= fetchValidators()
      .then((v) => Object.fromEntries(v.map((x) => [x.operatorAddress, x.moniker])))
      .catch(() => { names = null; return {}; });
    names.then((n) => !cancelled && setName(n[address] ?? null));
    return () => { cancelled = true; };
  }, [address]);
  return name;
}
