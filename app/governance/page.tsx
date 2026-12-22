///// Date : 2026-12-22 | Changes : Proposals and network upgrades with countdown | Who : Liviu Epure
"use client";

import { useEffect, useState } from "react";

import { AddressName } from "@/components/Explained";
import { PageTitle } from "@/components/form";
import { CARD, ErrorBanner, Spinner } from "@/components/ui";
import { fetchBlock, fetchBondedTokens, fetchLatestBlock, lcd } from "@/lib/chain";
import { formatQor } from "@/lib/format";

interface Tally { yes_count: string; no_count: string; abstain_count: string; no_with_veto_count: string }
interface Proposal {
  id: string;
  title: string;
  summary: string;
  status: string;
  proposer: string;
  expedited: boolean;
  failed_reason: string;
  voting_end_time: string | null;
  deposit_end_time: string | null;
  final_tally_result: Tally;
  messages: Array<Record<string, unknown> & { "@type": string }>;
}
interface Plan { name: string; height: string }

const STATUS: Record<string, [string, string]> = {
  PROPOSAL_STATUS_DEPOSIT_PERIOD: ["Waiting for deposit", "bg-sky-500/10 text-sky-600 dark:text-sky-400"],
  PROPOSAL_STATUS_VOTING_PERIOD: ["Voting open", "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"],
  PROPOSAL_STATUS_PASSED: ["Passed", "bg-slate-500/10 text-slate-600 dark:text-slate-300"],
  PROPOSAL_STATUS_REJECTED: ["Rejected", "bg-red-500/10 text-red-500"],
  PROPOSAL_STATUS_FAILED: ["Passed, but could not be applied", "bg-red-500/10 text-red-500"],
};

function left(ms: number): string {
  if (ms <= 0) return "ending now";
  const m = Math.floor(ms / 60_000);
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m % 60}m` : m ? `${m}m ${Math.floor((ms / 1000) % 60)}s` : `${Math.floor(ms / 1000)}s`;
}

export default function GovernancePage() {
  const [proposals, setProposals] = useState<Proposal[] | null>(null);
  const [tallies, setTallies] = useState<Record<string, Tally>>({});
  const [bonded, setBonded] = useState<string | null>(null);
  const [upgrade, setUpgrade] = useState<{ plan: Plan; at: number | null; blocks: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const r = await lcd<{ proposals: Proposal[] }>("cosmos/gov/v1/proposals?pagination.limit=100&pagination.reverse=true");
      if (cancelled) return;
      setProposals(r.proposals ?? []);
      for (const p of r.proposals ?? []) {
        if (p.status !== "PROPOSAL_STATUS_VOTING_PERIOD") continue;
        lcd<{ tally: Tally }>(`cosmos/gov/v1/proposals/${p.id}/tally`)
          .then((t) => !cancelled && setTallies((x) => ({ ...x, [p.id]: t.tally })))
          .catch(() => undefined);
      }
    })().catch((e) => !cancelled && setError(e instanceof Error ? e.message : String(e)));
    fetchBondedTokens().then((b) => !cancelled && setBonded(b)).catch(() => undefined);
    (async () => {
      const { plan } = await lcd<{ plan: Plan | null }>("cosmos/upgrade/v1beta1/current_plan");
      if (!plan) return;
      const tip = await fetchLatestBlock();
      const blocks = Number(plan.height) - Number(tip.height);
      // Pace of the last 5,000 blocks.
      const past = await fetchBlock(String(Math.max(1, Number(tip.height) - 5000))).catch(() => null);
      const pace = past ? (Date.parse(tip.time) - Date.parse(past.time)) / Math.max(1, Number(tip.height) - Number(past.height)) : null;
      if (!cancelled) setUpgrade({ plan, blocks, at: pace ? Date.parse(tip.time) + blocks * pace : null });
    })().catch(() => undefined);
    return () => { cancelled = true; };
  }, []);

  return (
    <div className="space-y-6 pb-8">
      <PageTitle title="Governance">Proposals that change the network, who supports them, and planned upgrades.</PageTitle>
      {upgrade && upgrade.blocks > 0 && (
        <div className={`${CARD} border-emerald-500/40 p-5 dark:border-emerald-500/40`}>
          <h2 className="font-semibold text-slate-900 dark:text-slate-100">Next upgrade: {upgrade.plan.name}</h2>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
            At block {Number(upgrade.plan.height).toLocaleString()}, {upgrade.blocks.toLocaleString()} blocks from when this page was opened.
            {upgrade.at && <> Expected in <span className="font-semibold tabular-nums">{left(upgrade.at - now)}</span>, around {new Date(upgrade.at).toLocaleString()} at the current pace.</>}
          </p>
        </div>
      )}
      {error && <ErrorBanner message={`Proposals could not be read: ${error}`} />}
      {!error && !proposals && <Spinner />}
      {proposals?.length === 0 && <p className="text-sm text-slate-500 dark:text-slate-400">No proposals on this network yet.</p>}
      <div className="space-y-4">
        {proposals?.map((p) => <ProposalCard key={p.id} p={p} tally={p.status === "PROPOSAL_STATUS_VOTING_PERIOD" ? (tallies[p.id] ?? null) : p.final_tally_result} bonded={bonded} now={now} />)}
      </div>
    </div>
  );
}

function ProposalCard({ p, tally, bonded, now }: { p: Proposal; tally: Tally | null; bonded: string | null; now: number }) {
  const [label, tone] = STATUS[p.status] ?? [p.status.replace("PROPOSAL_STATUS_", "").toLowerCase(), "bg-slate-500/10 text-slate-500"];
  const voting = p.status === "PROPOSAL_STATUS_VOTING_PERIOD";
  const end = voting ? p.voting_end_time : p.status === "PROPOSAL_STATUS_DEPOSIT_PERIOD" ? p.deposit_end_time : null;
  const votes = tally
    ? ([["Yes", tally.yes_count, "bg-emerald-500"], ["No", tally.no_count, "bg-red-500"], ["No with veto", tally.no_with_veto_count, "bg-red-800"], ["Abstain", tally.abstain_count, "bg-slate-400"]] as const)
    : null;
  const total = votes?.reduce((s, v) => s + BigInt(v[1]), 0n) ?? 0n;
  const share = (v: string) => (total > 0n ? Number((BigInt(v) * 10_000n) / total) / 100 : 0);
  const plan = p.messages.find((m) => m["@type"].endsWith("MsgSoftwareUpgrade"))?.plan as Plan | undefined;
  return (
    <article className={`${CARD} p-5`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h2 className="min-w-0 break-words font-semibold text-slate-900 dark:text-slate-100">
          <span className="text-slate-500 dark:text-slate-400">#{p.id}</span> {p.title || "Untitled proposal"}
        </h2>
        <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${tone}`}>{label}</span>
      </div>
      <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
        {p.proposer && <>Proposed by <AddressName address={p.proposer} />. </>}
        {end
          ? <>{voting ? "Voting ends" : "Deposit period ends"} in <span className="font-semibold tabular-nums">{left(Date.parse(end) - now)}</span>.</>
          : p.voting_end_time && <>Voting ended {new Date(p.voting_end_time).toLocaleDateString()}.</>}
        {p.expedited && " Fast-track vote."}
        {plan && ` Upgrade to ${plan.name} at block ${Number(plan.height).toLocaleString()}.`}
      </p>
      {votes && total > 0n && (
        <div className="mt-3">
          <div className="flex h-2 overflow-hidden rounded-full bg-slate-100 dark:bg-[#0f1620]">
            {votes.map(([n, v, c]) => <div key={n} className={c} style={{ width: `${share(v)}%` }} />)}
          </div>
          <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
            {votes.filter(([, v]) => v !== "0").map(([n, v]) => `${n} ${share(v).toFixed(1)}% (${formatQor(v, 0)} QOR)`).join(", ")}
            {voting && bonded && BigInt(bonded) > 0n && `. Turnout so far: ${(Number((total * 10_000n) / BigInt(bonded)) / 100).toFixed(1)}% of staked QOR`}
          </p>
        </div>
      )}
      {votes && total === 0n && voting && <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">No votes yet.</p>}
      {p.failed_reason && <p className="mt-2 break-words text-sm text-red-500">{p.failed_reason.slice(0, 400)}</p>}
      {p.summary && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer font-medium text-emerald-600 dark:text-emerald-400">Read the proposal</summary>
          <p className="mt-2 max-w-3xl whitespace-pre-line break-words text-slate-600 dark:text-slate-300">{p.summary}</p>
        </details>
      )}
    </article>
  );
}
