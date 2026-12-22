"use client";

/** Plain-language views of a transaction, shared by the tx page and the checker. */

import Link from "@/components/NetLink";
import { CircleAlert, CircleCheck, CircleX, Info } from "lucide-react";

import { explainMessages, type Part } from "@/lib/explain";
import { cleanLog, explainFailure } from "@/lib/failure";
import { truncateMiddle } from "@/lib/format";
import { useLabels } from "@/lib/labels";
import { moduleLabel } from "@/lib/modules";
import { useValidatorName } from "@/lib/validatorNames";

export function AddressName({ address }: { address: string }) {
  const { labels } = useLabels();
  const validatorName = useValidatorName(address);
  const validator = address.startsWith("qorvaloper1");
  const linkable = validator || /^qor1[a-z0-9]{20,}$/.test(address) || /^0x[0-9a-f]{40}$/i.test(address);
  const text = labels[address] ?? moduleLabel(address) ?? validatorName ?? truncateMiddle(address, 8);
  if (!linkable) return <span className="break-all font-mono">{text}</span>;
  return (
    <Link
      href={validator ? `/validator/${address}` : `/address/${address}`}
      title={address}
      className="cursor-pointer font-medium text-emerald-600 hover:underline dark:text-emerald-400"
    >
      {text}
    </Link>
  );
}

export function Sentence({ parts }: { parts: Part[] }) {
  return (
    <>
      {parts.map((p, i) => (typeof p === "string" ? <span key={i}>{p}</span> : <AddressName key={i} address={p.address} />))}.
    </>
  );
}

export function ExplainedMessages({ messages, total }: { messages: Array<Record<string, unknown>>; total: number }) {
  const { lines, more } = explainMessages(messages, total);
  return (
    <div className="space-y-1 text-base leading-relaxed text-slate-800 dark:text-slate-100">
      {lines.map((l, i) => <p key={i}><Sentence parts={l} /></p>)}
      {more > 0 && <p className="text-sm text-slate-500 dark:text-slate-400">And {more.toLocaleString()} more actions in the same transaction.</p>}
    </div>
  );
}

/** Reason and next step, with the network's own words underneath. */
export function FailureReason({ log }: { log: string }) {
  const help = explainFailure(log);
  return (
    <div className="space-y-1 text-sm">
      <p className="font-medium text-slate-900 dark:text-slate-100">
        {help?.title ?? "The network refused it with the message below."}
      </p>
      {help && <p className="text-slate-600 dark:text-slate-300">{help.fix}</p>}
      <p className="break-words font-mono text-xs text-slate-500 dark:text-slate-400">{cleanLog(log).slice(0, 600)}</p>
    </div>
  );
}

export type StepState = "ok" | "bad" | "warn" | "info";
const ICONS = {
  ok: [CircleCheck, "text-emerald-500", "Passed"],
  bad: [CircleX, "text-red-500", "Failed"],
  warn: [CircleAlert, "text-amber-500", "Warning"],
  info: [Info, "text-sky-500", "Note"],
} as const;

export function StateIcon({ state }: { state: StepState }) {
  const [Icon, color, label] = ICONS[state];
  return <Icon className={`mt-0.5 h-5 w-5 shrink-0 ${color}`} aria-label={label} />;
}
