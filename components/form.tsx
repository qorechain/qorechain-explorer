"use client";

/** Form pieces shared by the tools. */

import { useEffect, useState } from "react";

import { useNetwork } from "@/lib/network-provider";
import { NETWORK_PARAM } from "@/lib/registry";

export const INPUT =
  "w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-800 outline-none transition-colors placeholder:text-slate-400 focus:border-emerald-500 dark:border-[#1a1f2e] dark:bg-[#0f1219] dark:text-slate-200";
export const BUTTON =
  "cursor-pointer rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50";
export const SECONDARY =
  "inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-medium text-slate-700 transition-colors hover:bg-black/5 disabled:cursor-not-allowed disabled:opacity-50 dark:border-[#1a1f2e] dark:text-slate-300 dark:hover:bg-white/10";

export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-slate-700 dark:text-slate-300">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">{hint}</span>}
    </label>
  );
}

export function PageTitle({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">{title}</h1>
      <p className="mt-1 max-w-3xl text-sm text-slate-500 dark:text-slate-400">{children}</p>
    </div>
  );
}

/** Values from the page's own link, read once after load; the link is shareable. */
export function useLinkParams(): URLSearchParams | null {
  const [params, setParams] = useState<URLSearchParams | null>(null);
  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => { if (!cancelled) setParams(new URLSearchParams(window.location.search)); });
    return () => { cancelled = true; };
  }, []);
  return params;
}

/** Address box used by the account tools; keeps the address in the page's link. */
export function AddressForm({ onSubmit, action }: { onSubmit: (value: string) => void; action: string }) {
  const params = useLinkParams();
  const { networkId } = useNetwork();
  const [value, setValue] = useState("");
  useEffect(() => {
    const a = params?.get("address");
    if (!a) return;
    setValue(a);
    onSubmit(a);
    // The link is read once; later searches come from the form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params]);
  return (
    <form
      className="flex flex-col gap-2 sm:flex-row"
      onSubmit={(e) => {
        e.preventDefault();
        const v = value.trim();
        const q = new URLSearchParams({ address: v });
        if (networkId === "testnet") q.set(NETWORK_PARAM, "testnet");
        window.history.replaceState(window.history.state, "", `?${q}`);
        onSubmit(v);
      }}
    >
      <input aria-label="Account address" className={`${INPUT} font-mono`} value={value} onChange={(e) => setValue(e.target.value)} placeholder="qor1… or 0x…" autoComplete="off" spellCheck={false} />
      <button type="submit" className={`${BUTTON} shrink-0`} disabled={!value.trim()}>{action}</button>
    </form>
  );
}
