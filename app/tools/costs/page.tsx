///// Date : 2026-12-22 | Changes : Recent cost of each kind of transaction | Who : Liviu Epure
"use client";

import { useEffect, useState } from "react";

import { PageTitle } from "@/components/form";
import { CARD, ErrorBanner, Spinner } from "@/components/ui";
import type { CostRow } from "@/lib/costSample";
import { formatQor } from "@/lib/format";

interface Costs { minGasPriceUqor: number | null; rows: CostRow[]; readAt: string }
const fee = (v: number | null) => (v === null ? "—" : `${formatQor(Math.round(v), 6)} QOR`);

export default function CostsPage() {
  const [data, setData] = useState<Costs | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/costs", { cache: "no-store" })
      .then(async (r) => {
        const b = await r.json();
        if (!r.ok) throw new Error(b.error ?? `HTTP ${r.status}`);
        if (!cancelled) setData(b);
      })
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => { cancelled = true; };
  }, []);
  return (
    <div className="space-y-6 pb-8">
      <PageTitle title="What it costs">Fees people actually paid in their latest successful transactions, for one action per transaction.</PageTitle>
      {error && <ErrorBanner message={`Fees could not be read: ${error}`} />}
      {!error && !data && <Spinner />}
      {data && (
        <>
          <div className={`${CARD} overflow-x-auto`}>
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-slate-500 dark:border-[#1a1f2e] dark:text-slate-400">
                  <th className="px-5 py-3 font-medium">Action</th>
                  <th className="px-5 py-3 text-right font-medium">Typical fee</th>
                  <th className="px-5 py-3 text-right font-medium">Lowest to highest</th>
                  <th className="px-5 py-3 text-right font-medium">Transactions read</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#1a1f2e]">
                {data.rows.map((r) => (
                  <tr key={r.id} className="text-slate-700 dark:text-slate-300">
                    <td className="px-5 py-3 font-medium text-slate-900 dark:text-slate-100">{r.label}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{fee(r.medianFeeUqor)}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{r.samples ? `${formatQor(r.lowFeeUqor ?? 0, 6)} to ${formatQor(r.highFeeUqor ?? 0, 6)}` : "—"}</td>
                    <td className="px-5 py-3 text-right tabular-nums">{r.samples || "none recent"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Typical is the middle value.{" "}
            {data.minGasPriceUqor !== null && <>The lowest gas price the node accepts for native transactions is {data.minGasPriceUqor} uqor per unit. </>}
            On native transactions the fee is not refunded when less gas is used, so a wallet that asks for a lower limit pays less. Read {new Date(data.readAt).toLocaleString()}.
          </p>
        </>
      )}
    </div>
  );
}
