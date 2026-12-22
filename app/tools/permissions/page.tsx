///// Date : 2026-12-22 | Changes : Permissions an account has given | Who : Liviu Epure
"use client";

import { useState } from "react";

import { AddressName, StateIcon, type StepState } from "@/components/Explained";
import { AddressForm, PageTitle } from "@/components/form";
import { CARD, ErrorBanner, Spinner } from "@/components/ui";
import { fetchPermissions, toAccount, type Permissions } from "@/lib/account";
import { formatQor } from "@/lib/format";

function Section({ title, about, known, empty, none = "None.", state: forced, children }: {
  title: string; about: string; known: boolean; empty: boolean; none?: string; state?: StepState; children?: React.ReactNode;
}) {
  const state: StepState = forced ?? (!known ? "info" : empty ? "ok" : "warn");
  return (
    <div className={`${CARD} flex gap-3 p-5`}>
      <StateIcon state={state} />
      <div className="min-w-0 flex-1">
        <h2 className="font-semibold text-slate-900 dark:text-slate-100">{title}</h2>
        <p className="text-sm text-slate-500 dark:text-slate-400">{about}</p>
        <div className="mt-2 text-sm text-slate-700 dark:text-slate-300">
          {!known ? "Could not be read right now." : empty ? none : children}
        </div>
      </div>
    </div>
  );
}

const LIST = "space-y-2 break-words";

export default function PermissionsPage() {
  const [p, setP] = useState<Permissions | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const look = async (v: string) => {
    setP(null);
    setError(null);
    try {
      const addr = toAccount(v);
      setLoading(true);
      setP(await fetchPermissions(addr));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };
  return (
    <div className="space-y-6 pb-8">
      <PageTitle title="Who can use my funds">
        Permissions this account has given and that are still active. This page only shows them; to withdraw one, use the wallet that gave it.
      </PageTitle>
      <AddressForm onSubmit={look} action="Show permissions" />
      {error && <ErrorBanner message={error} />}
      {loading && <Spinner />}
      {p && (
        <div className="space-y-4">
          <Section title="Token approvals" about="EVM contracts or accounts that may move this account's tokens." known={p.approvals !== null} empty={p.approvals?.length === 0} none={p.isContract ? "This address is a contract. Approvals it gives from inside its code cannot be listed here." : "None found."} state={p.isContract ? "info" : undefined}>
            <ul className={LIST}>
              {p.approvals?.map((x) => (
                <li key={x.token + x.spender}>
                  <AddressName address={x.spender} /> may use {x.amount === "all" ? "all items" : x.unlimited ? "an unlimited amount" : `${x.amount} base units`} of token <AddressName address={x.token} />
                </li>
              ))}
            </ul>
          </Section>
          {p.approvals && !p.isContract && (
            <p className="px-1 text-xs text-slate-500 dark:text-slate-400">
              Found by reading the account&apos;s own EVM transactions{p.approvalsPartial ? " (only the latest 100, older ones were not read)" : ""}. Approvals given through another contract or by a signed message are not listed.
            </p>
          )}
          <Section title="Granted actions" about="Accounts that may send certain transactions in this account's name." known={p.grants !== null} empty={p.grants?.length === 0}>
            <ul className={LIST}>
              {p.grants?.map((g, i) => (
                <li key={i}><AddressName address={g.grantee} /> may do: {g.what}. {g.expires ? `Until ${new Date(g.expires).toLocaleString()}` : "No end date"}</li>
              ))}
            </ul>
          </Section>
          <Section title="Fee payments" about="Accounts whose fees this account agreed to pay." known={p.feeGrants !== null} empty={p.feeGrants?.length === 0}>
            <ul className={LIST}>{p.feeGrants?.map((g) => <li key={g.grantee}><AddressName address={g.grantee} /></li>)}</ul>
          </Section>
          <Section title="Linked keys" about="Extra wallets or keys that can act for this account." known={p.linkedKeys !== null} empty={p.linkedKeys === 0}>
            {p.linkedKeys} linked. Their owner can review them in the dashboard.
          </Section>
          <Section title="Open EVM window" about="Time and value limits within which EVM transactions are accepted." known={p.evmWindow !== null} empty={p.evmWindow?.live === false}>
            {p.evmWindow && <>{Number(p.evmWindow.remainingTxs).toLocaleString()} transactions, {formatQor(p.evmWindow.remainingValueUqor, 6)} QOR and {Number(p.evmWindow.remainingBlocks).toLocaleString()} blocks left.</>}
          </Section>
        </div>
      )}
    </div>
  );
}
