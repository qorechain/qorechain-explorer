"use client";

/** Holdings and history of an account (the address page's lower half). */

import { useEffect, useState } from "react";
import { Bookmark, Download } from "lucide-react";

import Link from "@/components/NetLink";
import { AddressName } from "@/components/Explained";
import { INPUT, SECONDARY } from "@/components/form";
import { CARD, ErrorBanner, FactRow, Spinner } from "@/components/ui";
import { fetchAccountHistory, fetchAccountTxs, fetchHoldings, type Holdings } from "@/lib/account";
import { fetchTokenMeta } from "@/lib/tokenMeta";
import { messageLabel, txStatus, type TxSummary } from "@/lib/chain";
import { toCsv } from "@/lib/csv";
import { formatQor, timeAgo, truncateMiddle } from "@/lib/format";
import { useLabels } from "@/lib/labels";

const VALUE = "tabular-nums text-slate-700 dark:text-slate-300";
const HEADING = "mb-2 text-sm font-semibold text-slate-900 dark:text-slate-100";
const qor = (v: string | null) => (v === null ? "unavailable" : `${formatQor(v, 6)} QOR`);
const sum = (xs: Array<{ amount: string }>) => xs.reduce((s, x) => s + BigInt(x.amount), 0n).toString();

export function SaveAddress({ address }: { address: string }) {
  const { labels, setLabel } = useLabels();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const saved = labels[address];
  if (editing) {
    return (
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => { e.preventDefault(); if (setLabel(address, name)) setEditing(false); }}
      >
        <input autoFocus aria-label="Name for this address" className={`${INPUT} w-44 py-1.5`} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="Name" />
        <button type="submit" className={SECONDARY}>Save</button>
        <button type="button" className={SECONDARY} onClick={() => setEditing(false)}>Cancel</button>
      </form>
    );
  }
  return (
    <button type="button" className={SECONDARY} onClick={() => { setName(saved ?? ""); setEditing(true); }}>
      <Bookmark className={`h-4 w-4 ${saved ? "fill-emerald-500 text-emerald-500" : ""}`} /> {saved ? "Rename" : "Save address"}
    </button>
  );
}

export function HoldingsCards({ address }: { address: string }) {
  const [h, setH] = useState<Holdings | null>(null);
  const [meta, setMeta] = useState<Record<string, { symbol: string; decimals: number }>>({});
  useEffect(() => {
    let cancelled = false;
    setH(null);
    fetchHoldings(address).then((v) => !cancelled && setH(v));
    fetchTokenMeta().then((m) => !cancelled && setMeta(m)).catch(() => undefined);
    return () => { cancelled = true; };
  }, [address]);
  if (!h) return <div className={CARD}><Spinner /></div>;
  const vesting = h.accountType !== null && /Vesting|PermanentLocked/.test(h.accountType);
  return (
    <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
      <div className={`${CARD} p-5`}>
        <div className={HEADING}>QOR in this account</div>
        <FactRow label="Free to spend"><span className={VALUE}>{qor(h.spendable)}</span></FactRow>
        <FactRow label="Staked"><span className={VALUE}>{qor(h.stakes && sum(h.stakes))}</span></FactRow>
        <FactRow label="Unstaking"><span className={VALUE}>{qor(h.unstaking && sum(h.unstaking))}</span></FactRow>
        <FactRow label="Rewards to collect"><span className={VALUE}>{qor(h.rewards)}</span></FactRow>
        {vesting && <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">This account has a release schedule: part of its QOR becomes free to spend over time.</p>}
      </div>
      <div className={`${CARD} p-5`}>
        <div className={HEADING}>Stakes and tokens</div>
        {h.stakes?.map((s) => (
          <FactRow key={s.validator} label="Staked with"><AddressName address={s.validator} /> <span className={`ml-2 ${VALUE}`}>{qor(s.amount)}</span></FactRow>
        ))}
        {h.unstaking?.map((u, i) => (
          <FactRow key={i} label={`Free on ${new Date(u.doneAt).toLocaleDateString()}`}><span className={VALUE}>{qor(u.amount)}</span></FactRow>
        ))}
        {h.tokens?.map((t) => {
          const m = meta[t.denom];
          return (
            <FactRow key={t.denom} label={m ? `${m.symbol} (${truncateMiddle(t.denom, 8)})` : truncateMiddle(t.denom, 12)}>
              <Link href={`/token/${encodeURIComponent(t.denom)}`} className={`cursor-pointer hover:underline ${VALUE}`}>
                {m ? (Number(t.amount) / 10 ** m.decimals).toLocaleString("en-US", { maximumFractionDigits: 6 }) : `${t.amount} base units`}
              </Link>
            </FactRow>
          );
        })}
        {h.stakes?.length === 0 && h.unstaking?.length === 0 && h.tokens?.length === 0 && (
          <p className="text-sm text-slate-500 dark:text-slate-400">No stake and no other native tokens.</p>
        )}
        {(h.stakes === null || h.unstaking === null || h.tokens === null) && (
          <p className="text-sm text-amber-600 dark:text-amber-400">Part of this could not be read right now.</p>
        )}
      </div>
    </div>
  );
}

const SHOWN = 15;
const EXPORT_PAGES = 5;

export function History({ address }: { address: string }) {
  const [txs, setTxs] = useState<TxSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setTxs(null);
    setError(null);
    setNote(null);
    fetchAccountTxs(address, SHOWN)
      .then((r) => !cancelled && setTxs(r.slice(0, SHOWN)))
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    return () => { cancelled = true; };
  }, [address]);

  const download = async () => {
    setExporting(true);
    setNote(null);
    try {
      const { txs: list, more } = await fetchAccountHistory(address, EXPORT_PAGES);
      const url = URL.createObjectURL(new Blob([toCsv(list, address)], { type: "text/csv;charset=utf-8" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `qorechain-${address.slice(0, 12)}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setNote(`${list.length.toLocaleString()} transactions saved${more ? ". Older ones are not in the file" : ""}.`);
    } catch (e) {
      setNote(`The file could not be made: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className={`${CARD} p-5`}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">Latest transactions, sent and received</div>
        <button type="button" className={SECONDARY} onClick={download} disabled={exporting || !txs?.length}>
          <Download className="h-4 w-4" /> {exporting ? "Preparing file…" : "Download CSV"}
        </button>
      </div>
      {note && <p className="mb-2 text-xs text-slate-500 dark:text-slate-400" role="status">{note}</p>}
      {error && <ErrorBanner message={`Transactions could not be read: ${error}`} />}
      {!error && !txs && <Spinner />}
      {txs?.length === 0 && <p className="py-4 text-sm text-slate-500 dark:text-slate-400">The network&apos;s index has no transactions for this account.</p>}
      {txs && txs.length > 0 && (
        <ul className="divide-y divide-slate-100 dark:divide-[#1a1f2e]">
          {txs.map((t) => {
            const st = txStatus(t);
            return (
              <li key={t.hash} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 py-2.5 text-sm sm:grid-cols-[11rem_1fr_auto]">
                <Link href={`/tx/${t.hash}`} className="cursor-pointer font-mono text-emerald-600 hover:underline dark:text-emerald-400">{truncateMiddle(t.hash, 8)}</Link>
                <span className="order-last col-span-2 truncate text-slate-600 dark:text-slate-300 sm:order-none sm:col-span-1">
                  {messageLabel(t)}{!st.ok && <span className="ml-2 text-red-500">{st.label}</span>}
                </span>
                <span className="text-right text-xs text-slate-500 dark:text-slate-400">{timeAgo(t.time)}</span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
