///// Date : 2026-12-22 | Changes : Saved addresses, kept only in the browser | Who : Liviu Epure
"use client";

import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";

import { AddressName } from "@/components/Explained";
import { BUTTON, Field, INPUT, PageTitle } from "@/components/form";
import { CARD, ErrorBanner } from "@/components/ui";
import { toAccount } from "@/lib/account";
import { fetchBankBalance } from "@/lib/chain";
import { formatQor, truncateMiddle } from "@/lib/format";
import { MAX_LABELS, useLabels } from "@/lib/labels";

export default function WatchlistPage() {
  const { labels, setLabel } = useLabels();
  const [addr, setAddr] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [balances, setBalances] = useState<Record<string, string | null>>({});
  const keys = Object.keys(labels).sort().join(",");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      for (const a of keys ? keys.split(",") : []) {
        const b = await fetchBankBalance(a).catch(() => null);
        if (cancelled) return;
        setBalances((prev) => ({ ...prev, [a]: b }));
      }
    })();
    return () => { cancelled = true; };
  }, [keys]);

  const entries = Object.entries(labels).sort((x, y) => x[1].localeCompare(y[1]));
  return (
    <div className="space-y-6 pb-8">
      <PageTitle title="Saved addresses">
        Names you give here appear across the explorer in this browser. They are not sent anywhere, and clearing the browser data removes them.
      </PageTitle>
      <form
        className={`${CARD} grid gap-4 p-5 sm:grid-cols-[2fr_1fr_auto] sm:items-end`}
        onSubmit={(e) => {
          e.preventDefault();
          try {
            if (!setLabel(toAccount(addr), name)) throw new Error(`Could not save. The list holds up to ${MAX_LABELS} addresses, and the browser must allow storage.`);
            setAddr("");
            setName("");
            setError(null);
          } catch (x) {
            setError((x as Error).message);
          }
        }}
      >
        <Field label="Address"><input className={`${INPUT} font-mono`} value={addr} onChange={(e) => setAddr(e.target.value)} placeholder="qor1… or 0x…" autoComplete="off" spellCheck={false} /></Field>
        <Field label="Name"><input className={INPUT} value={name} onChange={(e) => setName(e.target.value)} maxLength={40} placeholder="Savings" /></Field>
        <button type="submit" className={BUTTON} disabled={!addr.trim()}>Save address</button>
      </form>
      {error && <ErrorBanner message={error} />}
      {entries.length === 0 ? (
        <p className="text-sm text-slate-500 dark:text-slate-400">No saved addresses yet.</p>
      ) : (
        <ul className={`${CARD} divide-y divide-slate-100 dark:divide-[#1a1f2e]`}>
          {entries.map(([a]) => (
            <li key={a} className="flex items-center gap-3 px-5 py-3 text-sm">
              <div className="min-w-0 flex-1">
                <AddressName address={a} />
                <div className="font-mono text-xs text-slate-500 dark:text-slate-400">{truncateMiddle(a, 12)}</div>
              </div>
              <span className="tabular-nums text-slate-700 dark:text-slate-300">
                {!(a in balances) ? "…" : balances[a] === null ? "unavailable" : `${formatQor(balances[a]!, 6)} QOR`}
              </span>
              <button type="button" onClick={() => setLabel(a, null)} aria-label={`Remove ${labels[a]}`} className="cursor-pointer rounded p-1.5 text-slate-400 hover:text-red-500">
                <Trash2 className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
