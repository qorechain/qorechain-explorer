"use client";

import { useEffect, useState } from "react";
import { ShieldAlert, ShieldCheck } from "lucide-react";

import { fetchProtection, type Protection } from "@/lib/account";
import { formatQor } from "@/lib/format";
import { CARD, ErrorBanner, FactRow, Spinner } from "@/components/ui";

const VALUE = "text-slate-700 dark:text-slate-300";

/** Is this account protected by a post-quantum key? Facts from the chain only. */
export function ProtectionCard({ address }: { address: string }) {
  const [p, setP] = useState<Protection | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setP(null);
    setError(null);
    fetchProtection(address)
      .then((v) => !cancelled && setP(v))
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => { cancelled = true; };
  }, [address]);

  if (error) return <ErrorBanner message={`The key status could not be read: ${error}`} />;
  if (!p) return <div className={CARD}><Spinner /></div>;
  return (
    <div className={`${CARD} p-5`}>
      <div className="mb-3 flex items-start gap-3">
        {p.hasKey ? <ShieldCheck className="h-6 w-6 shrink-0 text-emerald-500" /> : <ShieldAlert className="h-6 w-6 shrink-0 text-amber-500" />}
        <div>
          <p className="font-semibold text-slate-900 dark:text-slate-100">
            {p.hasKey ? "This account has a quantum-safe key" : "This account has no quantum-safe key yet"}
          </p>
          <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
            {p.hasKey
              ? p.required
                ? "The network asks for this key's signature next to the classic one on native transactions."
                : "The key is registered on the network."
              : "It can receive QOR. To send, it must first register a key, which QoreX and the dashboard can do."}
          </p>
        </div>
      </div>
      {p.hasKey && (
        <>
          <FactRow label="Key type"><span className={VALUE}>{p.algorithm === "dilithium5" || p.algorithm === "1" ? "ML-DSA-87 (FIPS 204)" : (p.algorithm ?? "—")}</span></FactRow>
          <FactRow label="Proof that the owner holds the key"><span className={VALUE}>{p.proven ? "Given" : "Not given yet"}</span></FactRow>
        </>
      )}
      <FactRow label="EVM window">
        <span className={VALUE}>
          {p.evmWindow === null ? "unavailable"
            : p.evmWindow.live
              ? `Open: ${Number(p.evmWindow.remainingTxs).toLocaleString()} transactions, ${formatQor(p.evmWindow.remainingValueUqor, 6)} QOR and ${Number(p.evmWindow.remainingBlocks).toLocaleString()} blocks left`
              : "Closed"}
        </span>
      </FactRow>
    </div>
  );
}
