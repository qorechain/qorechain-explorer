/**
 * Client-side chain data fetchers — everything goes through the app's own
 * read-only proxies (/api/lcd, /api/status, /api/evm, /api/svm), which
 * resolve the active network from the qore-network cookie.
 *
 * @file lib/chain.ts
 */

import { proposerIndex } from "@/lib/consensus";

export interface ChainStatus {
  ok: boolean;
  chainId?: string;
  height?: string;
  blockTime?: string;
  catchingUp?: boolean;
  error?: string;
}

export interface BlockSummary {
  height: string;
  hash: string;
  time: string;
  proposer: string;
  txCount: number;
  rawTxs: string[];
}

export interface TxEvent {
  type: string;
  attributes: Array<{ key: string; value: string; msgIndex?: string }>;
}

export interface PqcExtension {
  typeUrl: string;
  algorithmId: number | string;
  /** decoded size of the signature in bytes */
  signatureBytes: number;
}

export interface SignerInfo {
  pubkeyType: string;
  pubkeyB64: string;
  mode: string;
  sequence: string;
}

export interface TxSummary {
  hash: string;
  height: string;
  time: string;
  code: number;
  rawLog: string;
  /** Chain v3.2.8: an authorised authenticator execution (MsgExecuteCosmos /
   *  MsgExecuteEVM) that failed still has code 0; the chain emits
   *  abstractaccount_execution_failed with the reason and burns the nonce. */
  executionFailure: { reason: string; lane: string; account: string } | null;
  messages: Array<{ type: string }>;
  /** Every message in the tx. Lists receive only the first few messages
   *  (lib/slimTxList.ts), so counts come from here, not messages.length. */
  messageCount: number;
  messageTypes: Array<{ typeUrl: string; type: string; count: number }>;
  /** Full LCD message objects (typed rendering + generic fallback). */
  messagesFull: Array<Record<string, unknown>>;
  gasUsed: string;
  gasWanted: string;
  fee: string;
  feeAmounts: Array<{ denom: string; amount: string }>;
  memo: string;
  timeoutHeight: string;
  hasPqcExtension: boolean;
  pqcExtensions: PqcExtension[];
  signers: SignerInfo[];
  events: TxEvent[];
  raw: unknown;
}

/**
 * v3.3.0 nodes run at most a few tx event searches at once and refuse the rest
 * ("already running N transaction event searches"). This tab runs its searches
 * one at a time, and a refused search is retried after a short pause.
 */
const isSearchBusy = (e: unknown) =>
  e instanceof Error && /already running \d+ transaction event searches/i.test(e.message);
const isTxSearch = (path: string) => path.startsWith("cosmos/tx/v1beta1/txs?");
let searchChain: Promise<unknown> = Promise.resolve();

export async function lcd<T>(path: string): Promise<T> {
  if (!isTxSearch(path)) return lcdOnce<T>(path);
  const run = searchChain.then(async () => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await lcdOnce<T>(path);
      } catch (e) {
        if (!isSearchBusy(e) || attempt >= 4) throw e;
        await new Promise((r) => setTimeout(r, 600 * (attempt + 1) + Math.random() * 400));
      }
    }
  });
  searchChain = run.catch(() => undefined);
  return run;
}

async function lcdOnce<T>(path: string): Promise<T> {
  const res = await fetch(`/api/lcd/${path}`, { cache: "no-store" });
  // An empty or non-JSON body (e.g. a platform 413) must surface as an error,
  // never as an empty list.
  const body = await res.json().catch(() => null);
  if (!res.ok || body === null) {
    throw new Error(body?.message || body?.error || `LCD HTTP ${res.status}`);
  }
  return body as T;
}

export async function fetchStatus(): Promise<ChainStatus> {
  const res = await fetch("/api/status", { cache: "no-store" });
  return (await res.json()) as ChainStatus;
}

interface LcdBlock {
  block_id: { hash: string };
  block: {
    header: { height: string; time: string; proposer_address: string };
    data: { txs: string[] };
  };
}

function toBlockSummary(b: LcdBlock): BlockSummary {
  return {
    height: b.block.header.height,
    hash: b.block_id.hash,
    time: b.block.header.time,
    proposer: b.block.header.proposer_address,
    txCount: b.block.data.txs?.length ?? 0,
    rawTxs: b.block.data.txs ?? [],
  };
}

export async function fetchLatestBlock(): Promise<BlockSummary> {
  const b = await lcd<LcdBlock>("cosmos/base/tendermint/v1beta1/blocks/latest");
  return toBlockSummary(b);
}

export async function fetchBlock(height: string): Promise<BlockSummary> {
  const b = await lcd<LcdBlock>(
    `cosmos/base/tendermint/v1beta1/blocks/${height}`,
  );
  return toBlockSummary(b);
}

export async function fetchLatestBlocks(count = 10): Promise<BlockSummary[]> {
  const latest = await fetchLatestBlock();
  const h = BigInt(latest.height);
  const prev = await Promise.all(
    Array.from({ length: Math.min(count - 1, Number(h - 1n)) }, (_, i) =>
      fetchBlock((h - BigInt(i + 1)).toString()).catch(() => null),
    ),
  );
  return [latest, ...prev.filter((b): b is BlockSummary => b !== null)];
}

interface LcdTxResponse {
  tx: {
    body: {
      messages: Array<Record<string, unknown> & { "@type": string }>;
      /** Added by the proxy on list responses (lib/slimTxList.ts). */
      message_count?: number;
      message_type_counts?: Array<{ type_url: string; count: number }>;
      memo: string;
      timeout_height?: string;
      extension_options?: Array<
        Record<string, unknown> & { "@type": string }
      >;
    };
    auth_info: {
      signer_infos?: Array<{
        public_key?: { "@type": string; key?: string };
        mode_info?: { single?: { mode: string } };
        sequence?: string;
      }>;
      fee: { amount: Array<{ denom: string; amount: string }> };
    };
  };
  tx_response: {
    txhash: string;
    height: string;
    timestamp: string;
    code: number;
    raw_log?: string;
    gas_used: string;
    gas_wanted: string;
    events?: Array<{
      type: string;
      attributes: Array<{ key: string; value: string }>;
    }>;
  };
}

// The ONLY extension that carries a post-quantum signature. Other extension
// options exist on the chain (e.g. /cosmos.evm.vm.v1.ExtensionOptionsEthereumTx
// marks EVM-lane txs) and say nothing about signature security — counting them
// as PQC would label plain secp256k1 txs "quantum-safe".
const PQC_HYBRID_SIG_TYPE = "/qorechain.pqc.v1.PQCHybridSignature";

/** Decoded size of a base64 string: 3 bytes per 4 characters, minus the
 *  "=" padding (an ML-DSA-87 signature is 4,627 bytes, 6,172 characters). */
export function base64ByteLength(b64: string): number {
  const s = b64.trim();
  if (!s) return 0;
  const padding = s.endsWith("==") ? 2 : s.endsWith("=") ? 1 : 0;
  return Math.floor((s.length * 3) / 4) - padding;
}

function executionFailureOf(events: TxEvent[]): TxSummary["executionFailure"] {
  const e = events.find((x) => x.type === "abstractaccount_execution_failed");
  if (!e) return null;
  const get = (k: string) => e.attributes.find((a) => a.key === k)?.value ?? "";
  return { reason: get("reason"), lane: get("lane"), account: get("account") };
}

/** One status for every view: chain code first, then a refused execution. */
export function txStatus(tx: Pick<TxSummary, "code" | "executionFailure">): { ok: boolean; label: string; short: string } {
  if (tx.code !== 0) return { ok: false, label: `failed (code ${tx.code})`, short: `code ${tx.code}` };
  if (tx.executionFailure) return { ok: false, label: "execution failed", short: "exec failed" };
  return { ok: true, label: "success", short: "success" };
}

const shortType = (typeUrl: string) => typeUrl.split(".").pop() ?? typeUrl;

/** "MsgSend ×250" / "MsgSend, MsgDelegate" for list rows. */
export function messageLabel(tx: Pick<TxSummary, "messageTypes">): string {
  return (
    tx.messageTypes
      .map((m) => (m.count > 1 ? `${m.type} ×${m.count.toLocaleString()}` : m.type))
      .join(", ") || "—"
  );
}

function messageTypesOf(body: LcdTxResponse["tx"]["body"]): TxSummary["messageTypes"] {
  const fromProxy = body.message_type_counts;
  if (Array.isArray(fromProxy)) {
    return fromProxy.map((m) => ({ typeUrl: m.type_url, type: shortType(m.type_url), count: m.count }));
  }
  const counts = new Map<string, number>();
  for (const m of body.messages ?? []) counts.set(m["@type"], (counts.get(m["@type"]) ?? 0) + 1);
  return [...counts].map(([typeUrl, count]) => ({ typeUrl, type: shortType(typeUrl), count }));
}

function toTxSummary(r: LcdTxResponse): TxSummary {
  const feeAmounts = r.tx.auth_info.fee.amount ?? [];
  const extensions = (r.tx.body.extension_options ?? [])
    .filter((e) => e["@type"] === PQC_HYBRID_SIG_TYPE)
    .map((e) => ({
      typeUrl: e["@type"],
      algorithmId: (e.algorithm_id as number | string) ?? "unknown",
      signatureBytes: base64ByteLength(String(e.pqc_signature ?? "")),
    }))
    .filter((e) => e.signatureBytes > 0);
  const events: TxEvent[] = (r.tx_response.events ?? []).map((e) => {
    const attributes = e.attributes.map((a) => ({ key: a.key, value: a.value }));
    const msgIndex = attributes.find((a) => a.key === "msg_index")?.value;
    return {
      type: e.type,
      attributes: attributes.map((a) => ({ ...a, msgIndex })),
    };
  });
  return {
    hash: r.tx_response.txhash,
    height: r.tx_response.height,
    time: r.tx_response.timestamp,
    code: r.tx_response.code,
    rawLog: r.tx_response.raw_log ?? "",
    executionFailure: executionFailureOf(events),
    messages: (r.tx.body.messages ?? []).map((m) => ({
      type: shortType(m["@type"]),
    })),
    messageCount: r.tx.body.message_count ?? (r.tx.body.messages ?? []).length,
    messageTypes: messageTypesOf(r.tx.body),
    messagesFull: r.tx.body.messages ?? [],
    gasUsed: r.tx_response.gas_used,
    gasWanted: r.tx_response.gas_wanted,
    fee: feeAmounts.map((a) => `${a.amount}${a.denom}`).join(", ") || "0uqor",
    feeAmounts,
    memo: r.tx.body.memo ?? "",
    timeoutHeight: r.tx.body.timeout_height ?? "0",
    hasPqcExtension: extensions.length > 0,
    pqcExtensions: extensions,
    signers: (r.tx.auth_info.signer_infos ?? []).map((s) => ({
      pubkeyType: s.public_key?.["@type"] ?? "unknown",
      pubkeyB64: s.public_key?.key ?? "",
      mode: s.mode_info?.single?.mode ?? "unknown",
      sequence: s.sequence ?? "0",
    })),
    events,
    raw: r,
  };
}

/**
 * Post-quantum security tier of a transaction — the truthful, three-way answer
 * to "is this quantum-safe?".
 *
 *  - "pqc":       carries a real /qorechain.pqc.v1.PQCHybridSignature (ML-DSA-87).
 *                 Signature itself is quantum-resistant.  → green shield
 *  - "shake":     classical secp256k1 signature, but signed over QoreChain's
 *                 native SIGN_MODE_DIRECT sign-bytes which are hashed with
 *                 SHAKE-256 on-chain. Not quantum-safe, but not the plain
 *                 Ethereum path either.  → orange shield
 *  - "classical": EVM-lane (MsgEthereumTx) — keccak256 + secp256k1 end to end,
 *                 no QoreChain quantum layer at all.  → red shield
 *  - "evm-window": EVM-lane, still classically signed, but the chain admitted it
 *                 under a window opened with a post-quantum signature (event
 *                 pqc_evm_window_used, emitted from v3.2.7).  → yellow shield
 *                 plus a blue window symbol
 */
export type TxSecurityTier =
  | "pqc"
  | "enrollment"
  | "shake"
  | "evm-window"
  | "classical";

// Messages that ENROLL or replace a post-quantum key. A first-time registration
// is necessarily signed classically — there is no PQC key yet to sign with, so
// it is a bootstrap-exempt tx. Flagging it "not quantum-safe" reads as if the
// quantum feature were weak, when this is the very tx that turns PQC on.
const PQC_KEY_MGMT_TYPES = [
  "/qorechain.pqc.v1.MsgRegisterPQCKey",
  "/qorechain.pqc.v1.MsgRegisterPQCKeyV2",
  "/qorechain.pqc.v1.MsgRotatePQCKey",
];

export const isPqcKeyType = (typeUrl: string) => PQC_KEY_MGMT_TYPES.includes(typeUrl);

export function isPqcKeyManagement(tx: TxSummary): boolean {
  return tx.messageTypes.some((m) => PQC_KEY_MGMT_TYPES.includes(m.typeUrl));
}

export function txSecurityTier(tx: TxSummary): TxSecurityTier {
  // A key rotation is itself hybrid-signed (the account already has a PQC key),
  // so hasPqcExtension wins and it is genuinely "pqc". Only a first registration
  // with no PQC extension falls through to "enrollment".
  if (tx.hasPqcExtension) return "pqc";
  if (isPqcKeyManagement(tx)) return "enrollment";
  const isEvm = tx.messageTypes.some((m) => m.typeUrl.endsWith("MsgEthereumTx"));
  if (!isEvm) return "shake";
  return tx.events.some((e) => e.type === "pqc_evm_window_used")
    ? "evm-window"
    : "classical";
}

/**
 * A transaction by its Cosmos hash or by the EVM hash (0x...) of an EVM-lane
 * transaction. The node indexes ethereum_tx.ethereumTxHash in lower case.
 */
export async function fetchTx(hash: string): Promise<TxSummary> {
  const h = hash.trim();
  const hex = h.replace(/^0x/i, "");
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) throw new Error("Not a transaction hash (64 hex characters, with or without 0x)");
  const byEvm = async (): Promise<TxSummary | null> => {
    const found = await fetchTxs(`ethereum_tx.ethereumTxHash='0x${hex.toLowerCase()}'`, 1).catch(() => []);
    return found[0] ?? null;
  };
  if (/^0x/i.test(h)) {
    const t = await byEvm();
    if (t) return t;
    throw new Error("No EVM transaction with this hash on this network");
  }
  try {
    return toTxSummary(await lcd<LcdTxResponse>(`cosmos/tx/v1beta1/txs/${hex.toUpperCase()}`));
  } catch (e) {
    const t = await byEvm();
    if (t) return t;
    throw e;
  }
}

export async function fetchTxs(
  query: string,
  limit = 15,
  page = 1,
): Promise<TxSummary[]> {
  // The Cosmos tx service honours the top-level `limit` param; `pagination.limit`
  // is ignored here and returns a full 100-tx page, so we must use `limit`.
  const r = await searchNewest<LcdTxList>(query, limit, (q) =>
    `cosmos/tx/v1beta1/txs?query=${encodeURIComponent(q)}&order_by=ORDER_BY_DESC&limit=${limit}${page > 1 ? `&page=${page}` : ""}`,
  );
  const txs = (r.tx_responses ?? []).slice(0, limit);
  return txs.map((resp, i) =>
    toTxSummary({ tx: r.txs[i], tx_response: resp }),
  );
}

/**
 * The node (v3.3.0 and later) refuses a tx search that matches more than
 * 100,000 transactions and asks for a height range. Busy chains pass that with
 * "everything" or a busy sender, so such a query is retried over a window of
 * recent heights, widened until it holds enough rows and narrowed while it is
 * still refused.
 */
export const isTooMany = (e: unknown) =>
  e instanceof Error && /too many results/i.test(e.message);

const NEWEST_MAX_TRIES = 10;

/** Whether this network's node refused the whole-chain search (per tab session). */
const CAPPED_KEY = () =>
  `qore-everything-capped:${typeof window === "undefined" ? "" : window.location.search.includes("network=testnet") ? "testnet" : "mainnet"}`;
export function everythingCapped(): boolean {
  try {
    return sessionStorage.getItem(CAPPED_KEY()) === "1";
  } catch {
    return false;
  }
}
function markEverythingCapped() {
  try {
    sessionStorage.setItem(CAPPED_KEY(), "1");
  } catch {
    /* private mode: ask again next time */
  }
}

/** Latest height, for windowing. */
async function tipHeight(): Promise<number> {
  const t = await lcd<{ height: string }>("cosmos/base/node/v1beta1/status");
  return Number(t.height);
}

/** `query` restricted to heights above `from` (no restriction when from <= 0). */
const windowed = (query: string | null, from: number) => {
  const range = from > 0 ? `tx.height>${from}` : "tx.height>0";
  return query && query !== "tx.height>0" ? `${query} AND ${range}` : range;
};

/**
 * Runs `path(query)`; when the node refuses it as too broad, runs it over the
 * newest heights instead, so that at least `needed` rows come back when the
 * chain has them. Returns the response plus the window start (0 = whole chain).
 */
async function searchNewest<T extends { tx_responses?: unknown[]; total?: string }>(
  query: string,
  needed: number,
  path: (q: string) => string,
): Promise<T & { windowFrom: number }> {
  // Once this tab has seen "everything" refused, it is not asked unbounded
  // again: it would rank up to the node's cap only to be refused once more.
  const everything = query === "tx.height>0";
  if (!everything || !everythingCapped()) {
    try {
      return { ...(await lcd<T>(path(query))), windowFrom: 0 };
    } catch (e) {
      if (!isTooMany(e)) throw e;
      if (everything) markEverythingCapped();
    }
  }
  const tip = await tipHeight();
  let span = everything ? 2_000 : 20_000;
  let best: (T & { windowFrom: number }) | null = null;
  for (let i = 0; i < NEWEST_MAX_TRIES; i++) {
    const from = Math.max(0, tip - span);
    try {
      const r = await lcd<T>(path(windowed(query, from)));
      best = { ...r, windowFrom: from };
      const have = Number(r.total ?? r.tx_responses?.length ?? 0);
      if (have >= needed || from === 0) return best;
      span *= 8;
    } catch (e) {
      if (!isTooMany(e)) throw e;
      if (best) return best; // the previous, narrower window was the widest allowed
      span = Math.max(1, Math.floor(span / 4));
    }
  }
  if (best) return best;
  throw new Error("the transaction search is too broad for this node");
}

/** One page of transactions, plus the chain-wide total so a pager can size itself. */
export interface TxPage {
  txs: TxSummary[];
  total: number;
  /** Lowest height covered (exclusive) when the node capped the search; 0 = whole chain. */
  windowFrom: number;
}

type LcdTxList = {
  txs: LcdTxResponse["tx"][];
  tx_responses: LcdTxResponse["tx_response"][];
  total?: string;
};

const txListPath = (limit: number, page: number, query = "tx.height>0") =>
  `cosmos/tx/v1beta1/txs?query=${encodeURIComponent(query)}` +
  `&order_by=ORDER_BY_DESC&limit=${limit}&page=${page}`;

/** The node refuses a response above its gRPC message cap (10 MB). Batch
 *  transactions (hundreds of transfers each) reach it at ~40 per page. */
const isTooLarge = (e: unknown) =>
  e instanceof Error && /larger than max|too large/i.test(e.message);

/** Smaller sub-pages that cover exactly the same rows as one big page. */
export const TX_PAGE_CHUNK = 10;

/**
 * One page of transactions, newest first.
 *
 * The LCD honours top-level `page` alongside `limit` and returns `total`, so a
 * page is fetched server-side: asking for page 7 costs one request for 100 txs,
 * not 700 txs thrown away in the browser. `tx.height>0` is the "everything"
 * query — the tx service requires a query and rejects an empty one.
 *
 * When the node refuses the page as too large, the same rows are fetched as
 * `limit / TX_PAGE_CHUNK` sub-pages of TX_PAGE_CHUNK (page p of size L is
 * sub-pages (p-1)*L/C + 1 … p*L/C of size C) and joined in order.
 */
export async function fetchTxPage(page = 1, limit = 100): Promise<TxPage> {
  // Which query to page through: the whole chain, or the newest heights when the
  // node caps the whole-chain search (enough of them to reach this page).
  const head = await searchNewest<LcdTxList>("tx.height>0", page * limit, (q) => txListPath(limit, page, q))
    .catch(async (e) => {
      if (!isTooLarge(e)) throw e;
      // Too large as one page: size the window with a 1-row probe instead.
      const probe = await searchNewest<LcdTxList>("tx.height>0", page * limit, (q) => txListPath(1, 1, q));
      return { ...probe, txs: [], tx_responses: [], oversize: true } as LcdTxList & { windowFrom: number; oversize: true };
    });
  const query = windowed(null, head.windowFrom);
  let parts: LcdTxList[];
  if (!("oversize" in head)) {
    parts = [head];
  } else {
    if (limit <= TX_PAGE_CHUNK || limit % TX_PAGE_CHUNK !== 0) throw new Error("transaction page too large");
    const per = limit / TX_PAGE_CHUNK;
    const first = (page - 1) * per + 1;
    parts = [];
    // Five at a time: enough to be quick, few enough not to hammer the node.
    for (let i = 0; i < per; i += 5) {
      const batch = await Promise.all(
        Array.from({ length: Math.min(5, per - i) }, (_, k) =>
          lcd<LcdTxList>(txListPath(TX_PAGE_CHUNK, first + i + k, query)),
        ),
      );
      parts.push(...batch);
      if (batch.some((b) => (b.tx_responses ?? []).length < TX_PAGE_CHUNK)) break;
    }
  }
  const txs = parts.flatMap((r) =>
    (r.tx_responses ?? []).map((resp, i) => toTxSummary({ tx: r.txs[i], tx_response: resp })),
  );
  return { txs, total: Number(head.total ?? parts[0]?.total ?? txs.length), windowFrom: head.windowFrom };
}

/**
 * `count` blocks ending at `fromHeight`, newest first. Blocks have no list
 * endpoint, so they are fetched by height; only the requested window is
 * requested. A height that does not resolve is dropped rather than failing the
 * whole page — pruned nodes have gaps.
 */
export async function fetchBlocksFrom(
  fromHeight: string,
  count = 100,
): Promise<BlockSummary[]> {
  const top = BigInt(fromHeight);
  const n = Math.max(0, Math.min(count, Number(top)));
  const blocks = await Promise.all(
    Array.from({ length: n }, (_, i) =>
      fetchBlock((top - BigInt(i)).toString()).catch(() => null),
    ),
  );
  return blocks.filter((b): b is BlockSummary => b !== null);
}

/** The transaction immediately before/after this one in the chain. */
export interface TxNeighbours {
  prev: string | null; // older
  next: string | null; // newer
}

/**
 * Chain-order neighbours of a transaction — deliberately NOT filter-aware, so
 * the arrows always mean "the next transaction on the chain" regardless of the
 * list you arrived from.
 *
 * Ordering inside a block is the order the block committed them, so neighbours
 * are found within the block first and only then in the nearest block that
 * actually contains transactions. Blocks are mostly empty on this chain, so
 * stepping height by height would usually walk hundreds of empty blocks.
 */
export async function fetchTxNeighbours(
  hash: string,
  height: string,
): Promise<TxNeighbours> {
  const atHeight = async (q: string, order: "ASC" | "DESC", limit: number) => {
    const r = await lcd<{ tx_responses: LcdTxResponse["tx_response"][] }>(
      `cosmos/tx/v1beta1/txs?query=${encodeURIComponent(q)}` +
        `&order_by=ORDER_BY_${order}&limit=${limit}`,
    ).catch(() => ({ tx_responses: [] as LcdTxResponse["tx_response"][] }));
    return r.tx_responses ?? [];
  };

  const sameBlock = await atHeight(`tx.height=${height}`, "ASC", 100);
  const idx = sameBlock.findIndex(
    (t) => t.txhash.toUpperCase() === hash.toUpperCase(),
  );

  let prev: string | null = null;
  let next: string | null = null;

  if (idx > 0) prev = sameBlock[idx - 1].txhash;
  if (idx >= 0 && idx < sameBlock.length - 1) next = sameBlock[idx + 1].txhash;

  if (!prev) {
    const older = await atHeight(`tx.height<${height}`, "DESC", 1);
    prev = older[0]?.txhash ?? null;
  }
  if (!next) {
    const newer = await atHeight(`tx.height>${height}`, "ASC", 1);
    next = newer[0]?.txhash ?? null;
  }
  return { prev, next };
}

/** Headline numbers for the explorer home, all derived from live chain state. */
export interface NetworkStats {
  height: number;
  /** Epoch number and bounds from x/inflation epoch_info; derived from height only if that query fails. */
  epoch: number;
  epochLength: number;
  epochFirstBlock: number;
  epochLastBlock: number;
  epochProgress: number; // 0..1
  epochSecondsRemaining: number;
  blockSeconds: number; // measured, not assumed
  totalTxs: number;
  /** True when the node refused to count them all; totalTxs is then a lower bound. */
  totalTxsCapped: boolean;
  /** Messages per second; null when the count could not be made (never a fake 0). */
  tps: number | null;
  bonded: string;
  notBonded: string;
  supply: string;
  delinquentStake: string; // tokens held by jailed validators
  validatorCount: number;
  jailedCount: number;
}

/** Fallback epoch length, used only when epoch_info cannot be read. */
const EPOCH_LENGTH = 43200;

export interface EpochInfoResponse {
  current_epoch?: string;
  block_start?: string;
  next_epoch_height?: string;
}

/**
 * Epoch number and bounds as the chain reports them. The chain's epoch counter
 * and start block are not floor(height / 43200) (testnet drifted after
 * upgrades), so the height formula is kept only as a fallback for a missing or
 * malformed answer.
 */
export function resolveEpoch(
  height: number,
  info: EpochInfoResponse | null,
): { epoch: number; first: number; length: number; source: "chain" | "height" } {
  const epoch = Number(info?.current_epoch);
  const first = Number(info?.block_start);
  const next = Number(info?.next_epoch_height);
  if (
    Number.isSafeInteger(epoch) && Number.isSafeInteger(first) && Number.isSafeInteger(next) &&
    epoch >= 0 && first >= 0 && next > first && height >= first
  ) {
    return { epoch, first, length: next - first, source: "chain" };
  }
  const e = Math.floor(height / EPOCH_LENGTH);
  return { epoch: e, first: e * EPOCH_LENGTH, length: EPOCH_LENGTH, source: "height" };
}

/**
 * One pass over the endpoints the home page needs.
 *
 * Block time is MEASURED across a recent window rather than assumed, because
 * every derived figure here (time remaining, TPS) is wrong by whatever the
 * assumption is wrong by.
 */
export async function fetchNetworkStats(): Promise<NetworkStats> {
  const tip = await fetchLatestBlock();
  const height = Number(tip.height);
  const backCount = 500;
  const back = Math.max(1, height - backCount);

  const [older, txHead, throughput, pool, supply, vals, epochInfo] = await Promise.all([
    fetchBlock(String(back)).catch(() => null),
    // v3.3.0 nodes refuse to count past 100,000: show "100,000+" instead of 0.
    (everythingCapped()
      ? Promise.resolve({ total: "100000", capped: true })
      : lcd<{ total?: string }>(
          `cosmos/tx/v1beta1/txs?query=${encodeURIComponent("tx.height>0")}&order_by=ORDER_BY_DESC&limit=1`,
        )
          .then((r) => ({ total: r.total ?? "0", capped: false }))
          .catch((e) => {
            if (isTooMany(e)) markEverythingCapped();
            return { total: isTooMany(e) ? "100000" : "0", capped: isTooMany(e) };
          })),
    // Messages in the window, counted server-side and cached (app/api/throughput).
    fetch("/api/throughput", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { messages: number; fromHeight: number; toHeight: number } | null) => j)
      .catch(() => null),
    lcd<{ pool: { bonded_tokens: string; not_bonded_tokens: string } }>(
      "cosmos/staking/v1beta1/pool",
    ),
    lcd<{ amount: { amount: string } }>(
      "cosmos/bank/v1beta1/supply/by_denom?denom=uqor",
    ),
    lcd<{
      validators: Array<{ jailed: boolean; tokens: string }>;
    }>("cosmos/staking/v1beta1/validators?pagination.limit=300").catch(() => ({
      validators: [] as Array<{ jailed: boolean; tokens: string }>,
    })),
    lcd<EpochInfoResponse>("qorechain/inflation/v1/epoch_info").catch(() => null),
  ]);

  const blockSeconds =
    older && height > back
      ? (new Date(tip.time).getTime() - new Date(older.time).getTime()) /
        1000 /
        (height - back)
      : 0;

  const ep = resolveEpoch(height, epochInfo);
  const epoch = ep.epoch;
  const epochLength = ep.length;
  const epochFirstBlock = ep.first;
  const epochLastBlock = epochFirstBlock + epochLength - 1;
  const into = Math.min(height - epochFirstBlock, epochLength);

  const delinquent = (vals.validators ?? [])
    .filter((v) => v.jailed)
    .reduce((acc, v) => acc + BigInt(v.tokens), 0n);

  return {
    height,
    epoch,
    epochLength,
    epochFirstBlock,
    epochLastBlock,
    epochProgress: into / epochLength,
    epochSecondsRemaining: blockSeconds > 0 ? (epochLength - into) * blockSeconds : 0,
    blockSeconds,
    totalTxs: Number(txHead.total ?? 0),
    totalTxsCapped: txHead.capped,
    // MESSAGES (operations) per second over the last 500 blocks, not
    // transactions: a tx carrying 250 MsgSend counts 250 (owner's decision,
    // 2026-11-13). Nothing is excluded, batch tests included. On a quiet chain
    // this is a small fraction; showing the true figure beats a flattering one.
    tps:
      blockSeconds > 0 && throughput && throughput.toHeight > throughput.fromHeight
        ? throughput.messages / ((throughput.toHeight - throughput.fromHeight) * blockSeconds)
        : null,
    bonded: pool.pool.bonded_tokens,
    notBonded: pool.pool.not_bonded_tokens,
    supply: supply.amount.amount,
    delinquentStake: delinquent.toString(),
    validatorCount: (vals.validators ?? []).length,
    jailedCount: (vals.validators ?? []).filter((v) => v.jailed).length,
  };
}

export interface ValidatorSummary {
  operatorAddress: string;
  moniker: string;
  status: string;
  jailed: boolean;
  tokens: string;
  commission: string;
  website: string;
  details: string;
}

export async function fetchValidators(): Promise<ValidatorSummary[]> {
  const r = await lcd<{
    validators: Array<{
      operator_address: string;
      description: { moniker: string; website: string; details: string };
      status: string;
      jailed: boolean;
      tokens: string;
      commission: { commission_rates: { rate: string } };
    }>;
  }>("cosmos/staking/v1beta1/validators?pagination.limit=200");
  return (r.validators ?? [])
    .map((v) => ({
      operatorAddress: v.operator_address,
      moniker: v.description.moniker,
      status: v.status.replace("BOND_STATUS_", ""),
      jailed: v.jailed,
      tokens: v.tokens,
      commission: v.commission.commission_rates.rate,
      website: v.description.website,
      details: v.description.details,
    }))
    .sort((a, b) => (BigInt(b.tokens) > BigInt(a.tokens) ? 1 : -1));
}

/**
 * Validator behind a block's proposer address (base64 consensus address from
 * the header), or null if it is not in the current validator set.
 */
export async function fetchProposer(
  proposerB64: string,
): Promise<{ operatorAddress: string; moniker: string } | null> {
  const r = await lcd<{
    validators: Array<{
      operator_address: string;
      description: { moniker: string };
      consensus_pubkey: { "@type"?: string; key?: string } | null;
    }>;
  }>("cosmos/staking/v1beta1/validators?pagination.limit=200");
  const index = await proposerIndex(
    (r.validators ?? []).map((v) => ({
      operatorAddress: v.operator_address,
      moniker: v.description.moniker,
      consensusPubkey: v.consensus_pubkey,
    })),
  );
  return index.get(proposerB64) ?? null;
}

export async function fetchSupply(): Promise<string> {
  const r = await lcd<{ amount: { amount: string } }>(
    "cosmos/bank/v1beta1/supply/by_denom?denom=uqor",
  );
  return r.amount.amount;
}

export async function fetchBondedTokens(): Promise<string> {
  const r = await lcd<{ pool: { bonded_tokens: string } }>(
    "cosmos/staking/v1beta1/pool",
  );
  return r.pool.bonded_tokens;
}

export async function fetchBankBalance(qorAddress: string): Promise<string> {
  const r = await lcd<{ balances: Array<{ denom: string; amount: string }> }>(
    `cosmos/bank/v1beta1/balances/${qorAddress}`,
  );
  return r.balances.find((b) => b.denom === "uqor")?.amount ?? "0";
}

export async function fetchAccountInfo(
  qorAddress: string,
): Promise<{ accountNumber: string; sequence: string } | null> {
  try {
    const r = await lcd<{
      account: {
        account_number?: string;
        sequence?: string;
        base_account?: { account_number: string; sequence: string };
      };
    }>(`cosmos/auth/v1beta1/accounts/${qorAddress}`);
    const acc = r.account.base_account ?? r.account;
    return {
      accountNumber: acc.account_number ?? "0",
      sequence: acc.sequence ?? "0",
    };
  } catch {
    return null;
  }
}

export async function evmCall<T>(
  method: string,
  params: unknown[] = [],
): Promise<T> {
  const res = await fetch("/api/evm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ method, params }),
  });
  const body = await res.json();
  if (body.error) {
    throw new Error(
      typeof body.error === "string" ? body.error : body.error.message,
    );
  }
  return body.result as T;
}

export async function svmCall<T>(
  method: string,
  params: unknown[] = [],
): Promise<T> {
  const res = await fetch("/api/svm", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ method, params }),
  });
  const body = await res.json();
  if (body.error) {
    throw new Error(
      typeof body.error === "string" ? body.error : body.error.message,
    );
  }
  return body.result as T;
}

/** SHA-256 of base64 tx bytes → uppercase hex tx hash (for block tx lists). */
export async function txHashFromBase64(b64: string): Promise<string> {
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  )
    .join("")
    .toUpperCase();
}

// ─── Token / asset listings (SCRUM-223: routes linked by wallets) ───

export interface DenomSupply {
  denom: string;
  amount: string;
  /** From bank denoms_metadata when present. */
  display?: string;
  name?: string;
  symbol?: string;
}

/** Full on-chain token supply merged with denom metadata (name/symbol). */
export async function fetchTokenList(): Promise<DenomSupply[]> {
  const [supply, meta] = await Promise.all([
    lcd<{ supply: Array<{ denom: string; amount: string }> }>(
      "cosmos/bank/v1beta1/supply?pagination.limit=500",
    ),
    lcd<{ metadatas: Array<{ base: string; display: string; name: string; symbol: string }> }>(
      "cosmos/bank/v1beta1/denoms_metadata?pagination.limit=500",
    ).catch(() => ({ metadatas: [] })),
  ]);
  const byBase = new Map(meta.metadatas.map((m) => [m.base, m]));
  return (supply.supply ?? []).map((s) => {
    const m = byBase.get(s.denom);
    return { denom: s.denom, amount: s.amount, display: m?.display, name: m?.name, symbol: m?.symbol };
  });
}

/** Supply of one denom (token detail page). */
export async function fetchDenomSupply(denom: string): Promise<DenomSupply | null> {
  const r = await lcd<{ amount?: { denom: string; amount: string } }>(
    `cosmos/bank/v1beta1/supply/by_denom?denom=${encodeURIComponent(denom)}`,
  ).catch(() => null);
  if (!r?.amount) return null;
  return { denom: r.amount.denom, amount: r.amount.amount };
}

export interface WasmCodeInfo {
  codeId: string;
  creator: string;
  dataHash: string;
}

/** Uploaded CosmWasm code list (contracts page). */
export async function fetchWasmCodes(): Promise<WasmCodeInfo[]> {
  const r = await lcd<{ code_infos: Array<{ code_id: string; creator: string; data_hash: string }> }>(
    "cosmwasm/wasm/v1/code?pagination.limit=200&pagination.reverse=true",
  );
  return (r.code_infos ?? []).map((c) => ({ codeId: c.code_id, creator: c.creator, dataHash: c.data_hash }));
}
