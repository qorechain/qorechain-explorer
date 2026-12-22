///// Date : 2026-12-22 | Changes : Tools hub | Who : Liviu Epure
"use client";

import { BadgeCheck, Bookmark, Coins, KeyRound, ShieldCheck } from "lucide-react";

import Link from "@/components/NetLink";
import { PageTitle } from "@/components/form";
import { CARD } from "@/components/ui";

const TOOLS = [
  { href: "/tools/check", icon: BadgeCheck, title: "Check before you sign", text: "See whether a transaction would go through, why not, and what it would cost." },
  { href: "/tools/costs", icon: Coins, title: "What it costs", text: "Recent fees for sending, staking, voting and more." },
  { href: "/tools/quantum", icon: ShieldCheck, title: "Quantum-safe check", text: "See whether an account has a registered quantum-safe key." },
  { href: "/tools/permissions", icon: KeyRound, title: "Who can use my funds", text: "Token approvals, granted permissions and linked keys of an account." },
  { href: "/tools/watchlist", icon: Bookmark, title: "Saved addresses", text: "Give addresses a name and follow their balances. Kept only in this browser." },
];

export default function ToolsPage() {
  return (
    <div className="space-y-6 pb-8">
      <PageTitle title="Tools">Read-only helpers. None of them asks for a wallet connection, a recovery phrase or a private key.</PageTitle>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {TOOLS.map(({ href, icon: Icon, title, text }) => (
          <Link key={href} href={href} className={`${CARD} block cursor-pointer p-5 transition-colors hover:border-emerald-500/50 dark:hover:border-emerald-500/50`}>
            <Icon className="mb-3 h-6 w-6 text-emerald-500" />
            <h2 className="font-semibold text-slate-900 dark:text-slate-100">{title}</h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{text}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}
