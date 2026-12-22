///// Date : 2026-12-22 | Changes : Tx page — plain-language summary, reason and next step for failures | Who : Liviu Epure
"use client";

import { use, useEffect, useState } from "react";
import Link from "@/components/NetLink";
import {
  ArrowRight,
  Boxes,
  Coins,
  FileText,
  KeyRound,
  ListTree,
  Lock,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";

import {
  fetchTx,
  fetchTxNeighbours,
  txSecurityTier,
  type TxEvent,
  type TxSummary,
  txStatus,
} from "@/lib/chain";
import { moduleLabel } from "@/lib/modules";
import { aqorToUqor, chargedFeeUqor, formatQor, timeAgo, truncateMiddle } from "@/lib/format";

// x/auth fee_collector module account (lib/modules.ts labels it).
const FEE_COLLECTOR = "qor17xpfvakm2amg962yls6f84z3kell8c5lyj5r7l";
import { CARD, CopyValue, ErrorBanner, FactRow, Spinner } from "@/components/ui";
import { ExplainedMessages, FailureReason } from "@/components/Explained";
import { Stepper } from "@/components/Pager";
import { OtherNetworkHint } from "@/components/OtherNetworkHint";

// ── helpers ─────────────────────────────────────────────────────────────────

/** "1000000000uqor" | {denom,amount} → "1,000 QOR" (falls back verbatim). */
function coinDisplay(v: unknown): string {
  const list = Array.isArray(v) ? v : [v];
  return list
    .map((c) => {
      if (typeof c === "string") {
        const m = c.match(/^(\d+)(uqor|aqor)$/);
        if (!m) return c;
        return `${formatQor(m[2] === "aqor" ? aqorToUqor(m[1]) : m[1], 6)} QOR`;
      }
      if (c && typeof c === "object" && "denom" in c && "amount" in c) {
        const cc = c as { denom: string; amount: string };
        if (cc.denom === "uqor") return `${formatQor(cc.amount, 6)} QOR`;
        if (cc.denom === "aqor") return `${formatQor(aqorToUqor(cc.amount), 6)} QOR`;
        return `${cc.amount}${cc.denom}`;
      }
      return String(c);
    })
    .join(", ");
}

function isAccountAddress(v: string): boolean {
  return /^qor1[a-z0-9]{20,}$/.test(v);
}

function AddrLink({ value }: { value: string }) {
  const mod = moduleLabel(value);
  if (isAccountAddress(value)) {
    return (
      <span className="inline-flex items-center gap-1.5">
        <Link
          href={`/address/${value}`}
          className="cursor-pointer font-mono text-emerald-600 hover:underline dark:text-emerald-400"
          title={mod ? `${mod} module account — ${value}` : value}
        >
          {truncateMiddle(value, 10)}
        </Link>
        {mod && (
          <span
            className="inline-flex items-center gap-1 rounded bg-sky-500/10 px-1.5 py-0.5 text-xs font-medium text-sky-600 dark:text-sky-400"
            title={`${mod} module account — no private key, controlled by chain logic`}
          >
            <Boxes className="h-3 w-3" />
            {mod}
          </span>
        )}
      </span>
    );
  }
  return <CopyValue value={value} display={truncateMiddle(value, 12)} />;
}

/** Human field renderer for message values (addresses linked, coins formatted). */
function FieldValue({ k, v }: { k: string; v: unknown }) {
  if (typeof v === "string") {
    if (isAccountAddress(v) || /^qorvaloper1[a-z0-9]{20,}$/.test(v)) {
      return <AddrLink value={v} />;
    }
    return <CopyValue value={v} display={v.length > 40 ? truncateMiddle(v, 14) : v} />;
  }
  if (
    (Array.isArray(v) && v.every((x) => x && typeof x === "object" && "denom" in x)) ||
    (v && typeof v === "object" && "denom" in (v as object))
  ) {
    return (
      <span className="font-mono text-slate-700 dark:text-slate-300">{coinDisplay(v)}</span>
    );
  }
  if (v === null || v === undefined) {
    return <span className="text-slate-400">—</span>;
  }
  if (typeof v === "object") {
    return (
      <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
        {JSON.stringify(v).slice(0, 120)}
      </span>
    );
  }
  return <span className="font-mono text-slate-700 dark:text-slate-300">{String(v)}</span>;
}

function labelize(key: string): string {
  return key.replace(/_/g, " ");
}

const ALGO_INFO: Record<string, { name: string; detail: string }> = {
  "1": { name: "ML-DSA-87 (Dilithium-5)", detail: "FIPS 204 · NIST security category 5 (highest)" },
  dilithium5: { name: "ML-DSA-87 (Dilithium-5)", detail: "FIPS 204 · NIST security category 5 (highest)" },
};

// ── page ────────────────────────────────────────────────────────────────────

export default function TxPage({
  params,
}: {
  params: Promise<{ hash: string }>;
}) {
  const { hash } = use(params);
  const [tx, setTx] = useState<TxSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Chain-order neighbours. Resolved after the tx itself, because finding them
  // needs its height, and never blocking the page on them: the transaction is
  // what the visitor came for.
  const [neighbours, setNeighbours] = useState<{ prev: string | null; next: string | null }>({
    prev: null,
    next: null,
  });
  const [neighboursLoading, setNeighboursLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setTx(null);
    setError(null);
    setNeighbours({ prev: null, next: null });
    setNeighboursLoading(true);
    fetchTx(hash)
      .then(async (t) => {
        if (cancelled) return;
        setTx(t);
        const n = await fetchTxNeighbours(t.hash, t.height).catch(() => ({
          prev: null,
          next: null,
        }));
        if (!cancelled) {
          setNeighbours(n);
          setNeighboursLoading(false);
        }
      })
      .catch((e) => {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : String(e));
        setNeighboursLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [hash]);

  return (
    <div className="space-y-6 pb-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
          Transaction
        </h1>
        <Stepper
          prevHref={neighbours.prev ? `/tx/${neighbours.prev}` : null}
          nextHref={neighbours.next ? `/tx/${neighbours.next}` : null}
          prevLabel="Previous transaction"
          nextLabel="Next transaction"
          loading={neighboursLoading}
        />
      </div>

      {error && <ErrorBanner message={`Transaction not found: ${error}. Hash: ${hash}`} />}
      {error && <OtherNetworkHint kind="tx" id={hash} href={`/tx/${hash}`} />}
      {!error && !tx && <Spinner />}

      {tx && (
        <>
          <Summary tx={tx} />
          <Overview tx={tx} />
          <TokenMovements tx={tx} />
          <Messages tx={tx} />
          <QuantumSecurity tx={tx} />
          <Events events={tx.events} />
          <details className={`${CARD} p-5`}>
            <summary className="cursor-pointer text-sm font-semibold text-slate-900 dark:text-slate-100">
              Raw response
            </summary>
            <pre className="mt-3 max-h-96 overflow-auto rounded-lg bg-slate-50 p-3 text-xs text-slate-600 dark:bg-[#0f1620] dark:text-slate-400">
              {JSON.stringify(tx.raw, null, 2)}
            </pre>
          </details>
        </>
      )}
    </div>
  );
}

/** Prefilled check for a failed plain transfer, so it can be corrected and tried. */
function retryHref(tx: TxSummary): string | null {
  const m = tx.messagesFull[0];
  if (tx.messageCount !== 1 || m?.["@type"] !== "/cosmos.bank.v1beta1.MsgSend") return null;
  const c = m.amount as Array<{ denom: string; amount: string }>;
  if (c?.length !== 1 || c[0].denom !== "uqor") return null;
  const p = c[0].amount.padStart(7, "0");
  return `/tools/check?${new URLSearchParams({
    action: "send",
    from: String(m.from_address),
    to: String(m.to_address),
    amount: `${p.slice(0, -6)}.${p.slice(-6)}`.replace(/\.?0+$/, ""),
  })}`;
}

function Summary({ tx }: { tx: TxSummary }) {
  const failed = tx.code !== 0;
  const refused = tx.executionFailure;
  // EVM calls that revert keep code 0; the chain reports them in an event.
  const evmError = tx.events
    .filter((e) => e.type === "ethereum_tx")
    .flatMap((e) => e.attributes)
    .find((a) => a.key === "ethereumTxFailed")?.value;
  const log = failed ? tx.rawLog : refused ? refused.reason || "the authorised execution was refused" : evmError;
  const retry = failed ? retryHref(tx) : null;
  return (
    <div className={`${CARD} p-5`}>
      {log !== undefined && (
        <p className="mb-2 text-sm font-semibold text-red-500">This did not happen. The transaction was included, but it failed:</p>
      )}
      <ExplainedMessages messages={tx.messagesFull} total={tx.messageCount} />
      {log !== undefined && (
        <div className="mt-4 border-t border-slate-100 pt-4 dark:border-[#1a1f2e]">
          <FailureReason log={log} />
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">The network fee is still paid for a failed transaction.</p>
          {retry && <Link href={retry} className="mt-2 inline-block cursor-pointer text-sm font-medium text-emerald-600 hover:underline dark:text-emerald-400">Check it again before you retry</Link>}
        </div>
      )}
    </div>
  );
}

function Overview({ tx }: { tx: TxSummary }) {
  const gasPct =
    Number(tx.gasWanted) > 0 ? (Number(tx.gasUsed) / Number(tx.gasWanted)) * 100 : 0;
  return (
    <div className={`${CARD} p-5`}>
      <FactRow label="Hash">
        <CopyValue value={tx.hash} display={truncateMiddle(tx.hash, 16)} />
      </FactRow>
      <FactRow label="Status">
        <span
          className={`rounded-md px-2 py-0.5 text-xs font-semibold ${
            txStatus(tx).ok
              ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
              : "bg-red-500/10 text-red-500"
          }`}
        >
          {txStatus(tx).label}
        </span>
      </FactRow>
      {tx.executionFailure && (
        <FactRow label="Execution">
          <span className="text-xs text-red-500">
            The transaction was included, but the authorised {tx.executionFailure.lane || "account"} execution was refused
            {tx.executionFailure.reason ? `: ${tx.executionFailure.reason}` : ""}. Nothing moved and the signature&apos;s nonce is used up.
          </span>
        </FactRow>
      )}
      <FactRow label="Block">
        <Link
          href={`/block/${tx.height}`}
          className="cursor-pointer font-mono text-emerald-600 hover:underline dark:text-emerald-400"
        >
          #{Number(tx.height).toLocaleString()}
        </Link>
      </FactRow>
      <FactRow label="Time">
        <span className="text-slate-700 dark:text-slate-300">
          {tx.time ? `${new Date(tx.time).toLocaleString()} (${timeAgo(tx.time)})` : "—"}
        </span>
      </FactRow>
      <FactRow label="Fee">
        {(() => {
          // EVM-lane txs declare the maximum fee (in aqor) and refund unused
          // gas, so show what the fee collector actually kept.
          const evm = tx.feeAmounts.some((f) => f.denom === "aqor");
          const charged = evm ? chargedFeeUqor(tx.events, FEE_COLLECTOR) : null;
          return (
            <span className="font-mono text-slate-700 dark:text-slate-300">
              {charged !== null ? `${formatQor(charged, 6)} QOR` : coinDisplay(tx.feeAmounts)}{" "}
              <span className="text-xs text-slate-400">
                {charged !== null ? `(maximum ${coinDisplay(tx.feeAmounts)}, unused gas refunded)` : `(${tx.fee})`}
              </span>
            </span>
          );
        })()}
      </FactRow>
      <FactRow label="Gas (used / wanted)">
        <span className="font-mono text-slate-700 dark:text-slate-300">
          {Number(tx.gasUsed).toLocaleString()} / {Number(tx.gasWanted).toLocaleString()}{" "}
          <span className="text-xs text-slate-400">({gasPct.toFixed(1)}%)</span>
        </span>
      </FactRow>
      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-[#0f1620]">
        <div
          className="h-full rounded-full bg-emerald-500/70"
          style={{ width: `${Math.min(100, gasPct)}%` }}
        />
      </div>
      {tx.memo && (
        <FactRow label="Memo">
          <span className="text-slate-700 dark:text-slate-300">{tx.memo}</span>
        </FactRow>
      )}
      {tx.timeoutHeight !== "0" && (
        <FactRow label="Timeout height">
          <span className="font-mono text-slate-700 dark:text-slate-300">{tx.timeoutHeight}</span>
        </FactRow>
      )}
    </div>
  );
}

function TokenMovements({ tx }: { tx: TxSummary }) {
  const transfers = tx.events.filter((e) => e.type === "transfer");
  if (transfers.length === 0) return null;
  const rows = transfers.map((e) => {
    const attr = (k: string) => e.attributes.find((a) => a.key === k)?.value ?? "";
    const isFee = e.attributes.every((a) => a.msgIndex === undefined);
    return { sender: attr("sender"), recipient: attr("recipient"), amount: attr("amount"), isFee };
  });
  const routesThroughModule = rows.some(
    (r) => moduleLabel(r.sender) || moduleLabel(r.recipient),
  );
  return (
    <div className={`${CARD} p-5`}>
      <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
        <Coins className="h-4 w-4 text-emerald-500" /> Token movements
      </div>
      {routesThroughModule && (
        <p className="mb-3 rounded-lg bg-sky-500/10 p-3 text-xs text-sky-700 dark:text-sky-300">
          Some legs pass through a <span className="font-semibold">module account</span>{" "}
          (a chain-controlled escrow with no private key, tagged below). EVM
          transfers, for example, route value through the EVM module, so a
          single payment appears as two bank legs — into the module, then out to
          the recipient. It is one transfer, not two.
        </p>
      )}
      <ul className="divide-y divide-slate-100 dark:divide-[#1a1f2e]">
        {rows.map((r, i) => (
          <li key={i} className="flex flex-wrap items-center gap-2 py-2.5 text-sm">
            <AddrLink value={r.sender} />
            <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <AddrLink value={r.recipient} />
            <span className="ml-auto font-mono font-semibold text-slate-800 dark:text-slate-200">
              {coinDisplay(r.amount)}
            </span>
            {r.isFee && (
              <span className="rounded bg-slate-500/10 px-1.5 py-0.5 text-xs text-slate-500">
                fee
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Messages({ tx }: { tx: TxSummary }) {
  return (
    <div className={`${CARD} p-5`}>
      <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
        <FileText className="h-4 w-4 text-emerald-500" /> Messages ({tx.messagesFull.length})
      </div>
      <div className="space-y-4">
        {tx.messagesFull.map((m, i) => {
          const typeUrl = String(m["@type"] ?? "");
          const shortType = typeUrl.split(".").pop() ?? typeUrl;
          const fields = Object.entries(m).filter(([k]) => k !== "@type");
          return (
            <div
              key={i}
              className="rounded-xl border border-slate-100 p-4 dark:border-[#1a1f2e]"
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="font-mono text-sm font-semibold text-slate-800 dark:text-slate-200">
                  {shortType}
                </span>
                <span className="truncate font-mono text-xs text-slate-400">{typeUrl}</span>
              </div>
              {fields.map(([k, v]) => (
                <FactRow key={k} label={labelize(k)}>
                  <FieldValue k={k} v={v} />
                </FactRow>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function QuantumSecurity({ tx }: { tx: TxSummary }) {
  const pqcVerify = tx.events.find((e) => e.type === "pqc_verify");
  const pqcHybrid = tx.events.find((e) => e.type === "pqc_hybrid_verify");
  const attr = (e: TxEvent | undefined, k: string) =>
    e?.attributes.find((a) => a.key === k)?.value;
  const chainAlgo = attr(pqcHybrid, "algorithm_id") ?? attr(pqcVerify, "algorithm_id");
  const verified = attr(pqcHybrid, "status") === "verified";
  const hybridMode = attr(pqcVerify, "hybrid_mode");
  const keyType = attr(pqcVerify, "key_type");
  const tier = txSecurityTier(tx);
  // Emitted by the chain from v3.2.7 when an EVM transaction is admitted by the
  // sender's post-quantum window. The transaction itself stays classically signed.
  const evmWindow = tx.events.find((e) => e.type === "pqc_evm_window_used");
  const windowOpenHeight = attr(evmWindow, "window_open_height");
  const windowUsedTxs = attr(evmWindow, "used_txs");
  const windowUsedValue = attr(evmWindow, "used_value");

  return (
    <div className={`${CARD} p-5`}>
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
        {tier === "pqc" ? (
          <ShieldCheck className="h-4 w-4 text-emerald-500" />
        ) : tier === "enrollment" ? (
          <KeyRound className="h-4 w-4 text-sky-500" />
        ) : (
          <ShieldAlert className="h-4 w-4 text-amber-500" />
        )}
        Signature security
        {tier === "pqc" && (
          <span className="ml-1 rounded-md bg-emerald-500/10 px-2 py-0.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
            quantum-safe
          </span>
        )}
        {tier === "enrollment" && (
          <span className="ml-1 rounded-md bg-sky-500/10 px-2 py-0.5 text-xs font-semibold text-sky-600 dark:text-sky-400">
            post-quantum key enrollment
          </span>
        )}
        {(tier === "shake" || tier === "classical" || tier === "evm-window") && (
          <span className="ml-1 rounded-md bg-amber-500/10 px-2 py-0.5 text-xs font-semibold text-amber-600 dark:text-amber-400">
            not quantum-safe
          </span>
        )}
        {evmWindow && (
          <span className="rounded-md bg-sky-500/10 px-2 py-0.5 text-xs font-semibold text-sky-600 dark:text-sky-400">
            Post-quantum authorized window
          </span>
        )}
        {verified && (
          <span className="rounded-md bg-emerald-500/10 px-2 py-0.5 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
            verified on-chain
          </span>
        )}
      </div>

      {tier === "enrollment" ? (
        <>
          <p className="mb-2 flex items-start gap-2 rounded-lg bg-sky-500/10 p-3 text-xs text-sky-700 dark:text-sky-300">
            <KeyRound className="mt-0.5 h-4 w-4 shrink-0" />
            This transaction <span className="font-semibold">registers a
            post-quantum ML-DSA-87 (FIPS-204) key</span> on-chain. The
            registration itself is signed with the classical key by design — a
            one-time bootstrap, since the post-quantum key does not exist on
            the account yet to sign with. From this transaction onward, every
            tx from this account is expected to carry a hybrid PQC signature.
          </p>
          <FactRow label="Enrolled algorithm">
            <span className="text-slate-700 dark:text-slate-300">
              ML-DSA-87 (FIPS-204, &quot;Dilithium-5&quot;)
            </span>
          </FactRow>
          <FactRow label="Chain hashing">
            <span className="text-slate-700 dark:text-slate-300">
              SHAKE-256 (FIPS 202) at the application layer
            </span>
          </FactRow>
        </>
      ) : tier === "pqc" ? (
        <>
          {tx.pqcExtensions.map((ext, i) => {
            const info =
              ALGO_INFO[String(chainAlgo ?? ext.algorithmId)] ??
              ALGO_INFO[String(ext.algorithmId)];
            return (
              <div key={i}>
                <FactRow label="Post-quantum algorithm">
                  <span className="text-slate-700 dark:text-slate-300">
                    {info?.name ?? `algorithm ${ext.algorithmId}`}
                  </span>
                </FactRow>
                {info && (
                  <FactRow label="Standard / strength">
                    <span className="text-slate-700 dark:text-slate-300">{info.detail}</span>
                  </FactRow>
                )}
                <FactRow label="PQC signature size">
                  <span className="font-mono text-slate-700 dark:text-slate-300">
                    {ext.signatureBytes.toLocaleString()} bytes
                  </span>
                </FactRow>
                <FactRow label="Extension type">
                  <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                    {ext.typeUrl}
                  </span>
                </FactRow>
              </div>
            );
          })}
          {keyType && (
            <FactRow label="Registered key type">
              <span className="text-slate-700 dark:text-slate-300">{keyType}</span>
            </FactRow>
          )}
          {hybridMode && (
            <FactRow label="Chain policy">
              <span className="text-slate-700 dark:text-slate-300">
                hybrid signatures {hybridMode}
              </span>
            </FactRow>
          )}
        </>
      ) : (
        <>
          <p className="mb-2 flex items-start gap-2 rounded-lg bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">
            <Lock className="mt-0.5 h-4 w-4 shrink-0" />
            This transaction carries no post-quantum signature. It is signed
            with classical ECDSA (secp256k1) only and is not protected against
            quantum attacks. EVM-lane transactions are standard
            secp256k1/EIP-155 by design.
          </p>
          {evmWindow && (
            <>
              <p className="mb-2 flex items-start gap-2 rounded-lg bg-sky-500/10 p-3 text-xs text-sky-700 dark:text-sky-300">
                <KeyRound className="mt-0.5 h-4 w-4 shrink-0" />
                Signed with a classical key. Its use was limited in advance by a
                window opened with a post-quantum signature.
              </p>
              {windowOpenHeight && (
                <FactRow label="Window opened at block">
                  <Link
                    href={`/block/${windowOpenHeight}`}
                    className="font-mono text-sky-600 hover:underline dark:text-sky-400"
                  >
                    {Number(windowOpenHeight).toLocaleString("en-US")}
                  </Link>
                </FactRow>
              )}
              {windowUsedTxs && (
                <FactRow label="Transaction in window">
                  <span className="text-slate-700 dark:text-slate-300">
                    #{windowUsedTxs}
                  </span>
                </FactRow>
              )}
              {windowUsedValue && (
                <FactRow label="Window value used so far">
                  <span className="text-slate-700 dark:text-slate-300">
                    {formatQor(windowUsedValue, 6)} QOR
                  </span>
                </FactRow>
              )}
            </>
          )}
          <FactRow label="Chain hashing">
            <span className="text-slate-700 dark:text-slate-300">
              SHAKE-256 (FIPS 202) at the application layer
            </span>
          </FactRow>
        </>
      )}

      <div className="mt-3 border-t border-slate-100 pt-3 dark:border-[#1a1f2e]">
        <div className="mb-1 text-xs font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
          Classical layer
        </div>
        {tx.signers.length === 0 &&
          tx.messagesFull.some((m) =>
            String(m["@type"] ?? "").endsWith("MsgEthereumTx"),
          ) && (
            <FactRow label="Signature scheme">
              <span className="text-slate-700 dark:text-slate-300">
                secp256k1 (ECDSA, EIP-155) — signature carried inside the
                Ethereum transaction envelope
              </span>
            </FactRow>
          )}
        {tx.signers.map((s, i) => (
          <div key={i}>
            <FactRow label="Signature scheme">
              <span className="text-slate-700 dark:text-slate-300">
                {s.pubkeyType.includes("secp256k1") ? "secp256k1 (ECDSA)" : s.pubkeyType}
              </span>
            </FactRow>
            <FactRow label="Sign mode">
              <span className="font-mono text-slate-700 dark:text-slate-300">{s.mode}</span>
            </FactRow>
            <FactRow label="Public key">
              <CopyValue value={s.pubkeyB64} display={truncateMiddle(s.pubkeyB64, 12)} />
            </FactRow>
            <FactRow label="Sequence">
              <span className="font-mono text-slate-700 dark:text-slate-300">{s.sequence}</span>
            </FactRow>
          </div>
        ))}
      </div>
    </div>
  );
}

function Events({ events }: { events: TxEvent[] }) {
  if (events.length === 0) return null;
  return (
    <details className={`${CARD} p-5`}>
      <summary className="cursor-pointer flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
        <ListTree className="h-4 w-4 text-emerald-500" /> Events ({events.length})
      </summary>
      <div className="mt-3 space-y-3">
        {events.map((e, i) => (
          <div key={i} className="rounded-xl border border-slate-100 p-3 dark:border-[#1a1f2e]">
            <div className="mb-1 font-mono text-xs font-semibold text-emerald-600 dark:text-emerald-400">
              {e.type}
            </div>
            {e.attributes
              .filter((a) => a.key !== "msg_index")
              .map((a, j) => (
                <div key={j} className="flex items-start justify-between gap-3 py-0.5 text-xs">
                  <span className="shrink-0 text-slate-400">{a.key}</span>
                  <span className="break-all text-right font-mono text-slate-600 dark:text-slate-300">
                    {isAccountAddress(a.value) ? <AddrLink value={a.value} /> : a.value}
                  </span>
                </div>
              ))}
          </div>
        ))}
      </div>
    </details>
  );
}
