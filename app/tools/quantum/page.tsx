///// Date : 2026-12-22 | Changes : Quantum-safe key check for an account | Who : Liviu Epure
"use client";

import { useState } from "react";

import { AddressForm, PageTitle } from "@/components/form";
import { ProtectionCard } from "@/components/ProtectionCard";
import { ErrorBanner } from "@/components/ui";
import { toAccount } from "@/lib/account";

export default function QuantumPage() {
  const [addr, setAddr] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const look = (v: string) => {
    try { setAddr(toAccount(v)); setError(null); } catch (e) { setAddr(null); setError((e as Error).message); }
  };
  return (
    <div className="space-y-6 pb-8">
      <PageTitle title="Quantum-safe check">Enter an account to see whether a post-quantum key is registered for it on the network.</PageTitle>
      <AddressForm onSubmit={look} action="Check account" />
      {error && <ErrorBanner message={error} />}
      {addr && <ProtectionCard address={addr} />}
    </div>
  );
}
