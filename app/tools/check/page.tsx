///// Date : 2026-12-22 | Changes : Check a transaction before signing it | Who : Liviu Epure
"use client";

import { useEffect, useState } from "react";

import { FailureReason, StateIcon, type StepState } from "@/components/Explained";
import { BUTTON, Field, INPUT, PageTitle, SECONDARY, useLinkParams } from "@/components/form";
import { CARD, ErrorBanner } from "@/components/ui";
import { fetchValidators, type ValidatorSummary } from "@/lib/chain";
import { checkEvm, checkForm, checkPasted, type CheckResult } from "@/lib/check";
import type { SimAction } from "@/lib/simulate";

type Mode = SimAction | "evm" | "paste";
const MODES: Array<[Mode, string]> = [
  ["send", "Send QOR"], ["delegate", "Stake"], ["undelegate", "Unstake"],
  ["rewards", "Collect rewards"], ["evm", "EVM call"], ["paste", "Paste a transaction"],
];

export default function CheckPage() {
  const params = useLinkParams();
  const [mode, setMode] = useState<Mode>("send");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [validator, setValidator] = useState("");
  const [amount, setAmount] = useState("");
  const [data, setData] = useState("");
  const [pasted, setPasted] = useState("");
  const [validators, setValidators] = useState<ValidatorSummary[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CheckResult | null>(null);

  useEffect(() => {
    if (!params) return;
    const m = params.get("action");
    if (MODES.some(([k]) => k === m)) setMode(m as Mode);
    setFrom(params.get("from") ?? "");
    setTo(params.get("to") ?? "");
    setValidator(params.get("validator") ?? "");
    setAmount(params.get("amount") ?? "");
  }, [params]);

  const staking = mode === "delegate" || mode === "undelegate" || mode === "rewards";
  useEffect(() => {
    if (!staking || validators) return;
    let cancelled = false;
    fetchValidators().then((v) => !cancelled && setValidators(v)).catch(() => undefined);
    return () => { cancelled = true; };
  }, [staking, validators]);

  /** Any edit makes the shown verdict stale, so it goes away. */
  const edit = (set: (v: string) => void) => (e: { target: { value: string } }) => {
    set(e.target.value);
    setResult(null);
    setError(null);
  };

  const run = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(
        mode === "paste" ? await checkPasted(pasted, from)
        : mode === "evm" ? await checkEvm({ from, to, amount, data })
        : await checkForm({ action: mode, from, to: staking ? validator : to, amount }),
      );
    } catch (x) {
      setError(x instanceof Error ? x.message : String(x));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 pb-8">
      <PageTitle title="Check before you sign">
        The network runs the transaction as a test and says whether it would go through. Nothing is sent, and no signature or wallet connection is needed.
      </PageTitle>

      <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
        <form onSubmit={run} className={`${CARD} space-y-4 p-5`}>
          <div className="flex flex-wrap gap-2" role="group" aria-label="What do you want to check?">
            {MODES.map(([k, label]) => (
              <button
                key={k}
                type="button"
                aria-pressed={mode === k}
                onClick={() => { setMode(k); setResult(null); setError(null); }}
                className={`cursor-pointer rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                  mode === k
                    ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                    : "text-slate-600 hover:bg-black/5 dark:text-slate-300 dark:hover:bg-white/10"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {mode === "paste" && (
            <Field label="Transaction" hint="Base64 or hex, signed or not. Signatures are removed in your browser before the test. Never paste a recovery phrase or a private key.">
              <textarea className={`${INPUT} min-h-36 font-mono`} value={pasted} onChange={edit(setPasted)} spellCheck={false} autoComplete="off" />
            </Field>
          )}
          <Field label={mode === "paste" ? "Your account (optional)" : "From"} hint={mode === "paste" ? "Adds the checks for the quantum-safe key. Required for an EVM transaction." : undefined}>
            <input className={`${INPUT} font-mono`} value={from} onChange={edit(setFrom)} placeholder="qor1… or 0x…" spellCheck={false} autoComplete="off" />
          </Field>
          {(mode === "send" || mode === "evm") && (
            <Field label={mode === "evm" ? "Contract or recipient" : "To"} hint={mode === "evm" ? "Leave empty to check a contract deployment." : undefined}>
              <input className={`${INPUT} font-mono`} value={to} onChange={edit(setTo)} placeholder={mode === "evm" ? "0x…" : "qor1… or 0x…"} spellCheck={false} autoComplete="off" />
            </Field>
          )}
          {staking && (
            <Field label="Validator">
              <select className={`${INPUT} cursor-pointer`} value={validator} onChange={edit(setValidator)}>
                <option value="">{validators ? "Choose a validator" : "Loading validators…"}</option>
                {validator && !validators?.some((v) => v.operatorAddress === validator) && <option value={validator}>{validator}</option>}
                {validators?.map((v) => (
                  <option key={v.operatorAddress} value={v.operatorAddress}>{v.moniker}{v.jailed ? " (not active)" : ""}</option>
                ))}
              </select>
            </Field>
          )}
          {mode !== "rewards" && mode !== "paste" && (
            <Field label={mode === "evm" ? "QOR to send with the call" : "Amount in QOR"}>
              <input className={INPUT} value={amount} onChange={edit(setAmount)} inputMode="decimal" placeholder={mode === "evm" ? "0" : "10.5"} autoComplete="off" />
            </Field>
          )}
          {mode === "evm" && (
            <Field label="Call data" hint="Hex, from the app or wallet. Empty for a plain transfer.">
              <textarea className={`${INPUT} min-h-20 font-mono`} value={data} onChange={edit(setData)} placeholder="0x" spellCheck={false} autoComplete="off" />
            </Field>
          )}
          <button type="submit" className={BUTTON} disabled={busy}>{busy ? "Checking…" : "Check transaction"}</button>
        </form>

        <div aria-live="polite" className="space-y-4">
          {error && <ErrorBanner message={error} />}
          {!error && !result && (
            <div className={`${CARD} p-5 text-sm text-slate-500 dark:text-slate-400`}>
              The answer appears here: whether it would go through, the reason if not, and the likely cost.
              The Solana-compatible lane cannot be checked here yet.
            </div>
          )}
          {result && <Verdict result={result} />}
        </div>
      </div>
    </div>
  );
}

const HEAD: Record<CheckResult["verdict"], [string, StepState]> = {
  pass: ["This would go through right now", "ok"],
  fail: ["This would fail", "bad"],
  unsure: ["The test passed, with something to look at", "warn"],
};

function Verdict({ result }: { result: CheckResult }) {
  const [title, state] = HEAD[result.verdict];
  const [copied, setCopied] = useState(false);
  return (
    <div className={`${CARD} p-5`}>
      <div className="flex items-start gap-3">
        <StateIcon state={state} />
        <h2 className="text-lg font-semibold leading-6 text-slate-900 dark:text-white">{title}</h2>
      </div>
      <ul className="mt-4 space-y-3 border-t border-slate-100 pt-4 dark:border-[#1a1f2e]">
        {result.steps.map((s, i) => (
          <li key={i} className="flex gap-3">
            <StateIcon state={s.state} />
            <div className="min-w-0 text-sm text-slate-700 dark:text-slate-300">
              {s.log ? <FailureReason log={s.log} /> : (
                <>
                  <p className="font-medium text-slate-900 dark:text-slate-100">{s.title}</p>
                  {s.text && <p className="text-slate-500 dark:text-slate-400">{s.text}</p>}
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">
        This describes the network at this moment. Balances and rules can change before you sign, and the test does not judge whether the recipient or contract is trustworthy.
      </p>
      {result.share && (
        <button
          type="button"
          className={`${SECONDARY} mt-3`}
          onClick={async () => {
            await navigator.clipboard.writeText(`${window.location.origin}/tools/check?${result.share}${window.location.search.includes("network=testnet") ? "&network=testnet" : ""}`);
            setCopied(true);
          }}
        >
          {copied ? "Link copied" : "Copy link to this check"}
        </button>
      )}
    </div>
  );
}
