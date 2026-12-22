/**
 * Everything the account views read beyond the balance: stake, rewards,
 * unstaking, tokens, permissions and post-quantum protection. A read that fails
 * is null, never an empty list: "none" is only shown when the chain said so.
 *
 * @file lib/account.ts
 */

import { evmCall, fetchTxs, lcd, type TxSummary } from "@/lib/chain";
import { decodeCall, decodeEvmTx } from "@/lib/evmTx";
import { bech32FromEvmAddress, evmAddressFromBech32 } from "@/lib/wallet";

const orNull = <T,>(p: Promise<T>): Promise<T | null> => p.catch(() => null);

/** qor1… for a qor1… or 0x… input; throws when it is neither. */
export function toAccount(input: string): string {
  const v = input.trim();
  if (/^0x[0-9a-fA-F]{40}$/.test(v)) return bech32FromEvmAddress(v);
  if (!/^qor1[a-z0-9]{20,}$/.test(v)) throw new Error("Enter an account address: qor1… or 0x…");
  try {
    evmAddressFromBech32(v);
  } catch {
    throw new Error("This address has a typing mistake: its checksum does not match.");
  }
  return v;
}

export interface Holdings {
  spendable: string | null;
  tokens: Array<{ denom: string; amount: string }> | null;
  stakes: Array<{ validator: string; amount: string }> | null;
  unstaking: Array<{ validator: string; amount: string; doneAt: string }> | null;
  rewards: string | null;
  accountType: string | null;
}

export async function fetchHoldings(addr: string): Promise<Holdings> {
  type Coin = { denom: string; amount: string };
  const [spend, bal, del, unb, rew, acc] = await Promise.all([
    orNull(lcd<{ balances: Coin[] }>(`cosmos/bank/v1beta1/spendable_balances/${addr}?pagination.limit=200`)),
    orNull(lcd<{ balances: Coin[] }>(`cosmos/bank/v1beta1/balances/${addr}?pagination.limit=200`)),
    orNull(lcd<{ delegation_responses: Array<{ delegation: { validator_address: string }; balance: Coin }> }>(`cosmos/staking/v1beta1/delegations/${addr}?pagination.limit=200`)),
    orNull(lcd<{ unbonding_responses: Array<{ validator_address: string; entries: Array<{ completion_time: string; balance: string }> }> }>(`cosmos/staking/v1beta1/delegators/${addr}/unbonding_delegations?pagination.limit=200`)),
    orNull(lcd<{ total: Coin[] }>(`cosmos/distribution/v1beta1/delegators/${addr}/rewards`)),
    orNull(lcd<{ account: { "@type": string } }>(`cosmos/auth/v1beta1/accounts/${addr}`)),
  ]);
  const uqor = (l: Coin[] | undefined) => l?.find((c) => c.denom === "uqor")?.amount ?? "0";
  return {
    spendable: spend ? uqor(spend.balances) : null,
    tokens: bal ? (bal.balances ?? []).filter((c) => c.denom !== "uqor") : null,
    stakes: del ? (del.delegation_responses ?? []).map((d) => ({ validator: d.delegation.validator_address, amount: d.balance.amount })) : null,
    unstaking: unb
      ? (unb.unbonding_responses ?? []).flatMap((u) => u.entries.map((e) => ({ validator: u.validator_address, amount: e.balance, doneAt: e.completion_time })))
      : null,
    rewards: rew ? uqor(rew.total).split(".")[0] : null,
    accountType: acc?.account["@type"].split(".").pop() ?? null,
  };
}

/** Sent and received, newest first, each transaction once. */
export async function fetchAccountTxs(addr: string, limit: number): Promise<TxSummary[]> {
  const [sent, received] = await Promise.all([
    fetchTxs(`message.sender='${addr}'`, limit),
    fetchTxs(`transfer.recipient='${addr}'`, limit),
  ]);
  return newestFirst([...sent, ...received]);
}

const newestFirst = (txs: TxSummary[]) =>
  [...new Map(txs.map((t) => [t.hash, t])).values()].sort((x, y) => Number(y.height) - Number(x.height));

const PAGE = 100;

/** Up to `pages` × 100 transactions in each direction; `more` when older ones exist. */
export async function fetchAccountHistory(addr: string, pages: number): Promise<{ txs: TxSummary[]; more: boolean }> {
  const all: TxSummary[] = [];
  let more = false;
  for (const q of [`message.sender='${addr}'`, `transfer.recipient='${addr}'`]) {
    for (let page = 1; ; page++) {
      if (page > pages) { more = true; break; }
      const txs = await fetchTxs(q, PAGE, page).catch((e) => {
        // The node refuses a page after the last one instead of returning none.
        if (page > 1 && e instanceof Error && /page should be within/i.test(e.message)) return [];
        throw e;
      });
      all.push(...txs);
      if (txs.length < PAGE) break;
    }
  }
  return { txs: newestFirst(all), more };
}

export interface Protection {
  hasKey: boolean;
  algorithm: string | null;
  /** The owner has proved to the network that they hold the key. */
  proven: boolean;
  required: boolean;
  evmWindow: PqcWindow | null;
}

export interface PqcWindow {
  live: boolean;
  remainingBlocks: string;
  remainingTxs: string;
  remainingValueUqor: string;
}

export async function fetchEvmWindow(addr: string): Promise<PqcWindow> {
  const w = await lcd<{ live: boolean; remaining_blocks: string; remaining_txs: string; remaining_value: string }>(
    `qorechain/pqc/v1/evm_window/${addr}`,
  );
  return {
    live: w.live === true,
    remainingBlocks: w.remaining_blocks,
    remainingTxs: w.remaining_txs,
    remainingValueUqor: /^\d+$/.test(w.remaining_value) ? w.remaining_value : "0",
  };
}

/** Throws when the key lookup itself fails: "no key" is never a guess. */
export async function fetchProtection(addr: string): Promise<Protection> {
  const [key, params, evmWindow] = await Promise.all([
    lcd<{ found: boolean; account: Record<string, unknown> | null }>(`qorechain/pqc/v1/account/${addr}`),
    lcd<{ params: { hybrid_signature_mode_name?: string } }>("qorechain/pqc/v1/params"),
    orNull(fetchEvmWindow(addr)),
  ]);
  const algo = key.account?.algorithm_name ?? key.account?.algorithm_id;
  return {
    hasKey: key.found === true,
    proven: key.account?.possession_proven === true,
    algorithm: algo === undefined ? null : String(algo),
    required: params.params.hybrid_signature_mode_name === "required",
    evmWindow,
  };
}

/** Message types the network has paused right now. */
export async function fetchPausedTypes(): Promise<string[] | null> {
  const r = await orNull(lcd<{ disabled_list?: string[] }>("cosmos/circuit/v1/disable_list"));
  return r ? (r.disabled_list ?? []) : null;
}

export interface TokenApproval {
  token: string;
  spender: string;
  /** Raw amount, or "all" for a collection-wide approval. */
  amount: string;
  unlimited: boolean;
}

export interface Permissions {
  grants: Array<{ grantee: string; what: string; expires: string | null }> | null;
  feeGrants: Array<{ grantee: string }> | null;
  /** The chain lists how many keys can act for the account, not which. */
  linkedKeys: number | null;
  approvals: TokenApproval[] | null;
  /** A contract gives approvals from inside its code, where they cannot be listed. */
  isContract: boolean;
  /** True when older EVM transactions exist that were not read. */
  approvalsPartial: boolean;
  evmWindow: PqcWindow | null;
}

const EVM_PAGE = 100;

/**
 * Token approvals still in force. The account's own EVM transactions say which
 * approvals it ever gave; the contract itself says which are still active.
 */
async function fetchApprovals(addr: string): Promise<{ list: TokenApproval[]; partial: boolean }> {
  const txs = await fetchTxs(`message.sender='${addr}' AND message.action='/cosmos.evm.vm.v1.MsgEthereumTx'`, EVM_PAGE);
  const pairs = new Map<string, { token: string; spender: string; all: boolean }>();
  for (const t of txs) {
    for (const m of t.messagesFull) {
      try {
        const tx = decodeEvmTx(String(m.raw ?? ""));
        const call = tx.to ? decodeCall(tx.data) : null;
        if (!tx.to || !call?.address || !call.method) continue;
        const all = call.method === "setApprovalForAll";
        if (!all && !["approve", "increaseAllowance"].includes(call.method)) continue;
        pairs.set(`${tx.to}:${call.address}:${all}`, { token: tx.to, spender: call.address, all });
      } catch { /* not a readable EVM transaction */ }
    }
  }
  const owner = evmAddressFromBech32(addr).slice(2).padStart(64, "0");
  const list = await Promise.all([...pairs.values()].map(async (p): Promise<TokenApproval | null> => {
    const data = (p.all ? "0xe985e9c5" : "0xdd62ed3e") + owner + p.spender.slice(2).padStart(64, "0");
    const out = await evmCall<string>("eth_call", [{ to: p.token, data }, "latest"]);
    const v = /^0x[0-9a-f]+$/i.test(out) ? BigInt(out) : 0n;
    if (v === 0n) return null;
    return { token: p.token, spender: p.spender, amount: p.all ? "all" : v.toString(), unlimited: p.all || v >= 1n << 128n };
  }));
  return { list: list.filter((x): x is TokenApproval => x !== null), partial: txs.length === EVM_PAGE };
}

export async function fetchPermissions(addr: string): Promise<Permissions> {
  const [grants, fees, linked, approvals, evmWindow, code] = await Promise.all([
    orNull(lcd<{ grants: Array<{ grantee: string; expiration: string | null; authorization: Record<string, unknown> }> }>(`cosmos/authz/v1beta1/grants/granter/${addr}?pagination.limit=200`)),
    orNull(lcd<{ allowances: Array<{ grantee: string }> }>(`cosmos/feegrant/v1beta1/issued/${addr}?pagination.limit=200`)),
    lcd<{ account?: { authenticators_count?: number | string; session_keys_count?: number | string } }>(`qorechain/abstractaccount/v1/accounts/${addr}`)
      // "not found" is an answer: the account has no linked keys.
      .catch((e) => (e instanceof Error && /not found/i.test(e.message) ? { account: undefined } : null)),
    orNull(fetchApprovals(addr)),
    orNull(fetchEvmWindow(addr)),
    orNull(evmCall<string>("eth_getCode", [evmAddressFromBech32(addr), "latest"])),
  ]);
  // 0xef0100… marks a normal account that uses contract code (EIP-7702).
  const isContract = code !== null && code.length > 2 && !code.toLowerCase().startsWith("0xef0100");
  return {
    isContract,
    grants: grants
      ? (grants.grants ?? []).map((g) => ({
          grantee: g.grantee,
          what: String(g.authorization.msg ?? g.authorization["@type"] ?? "").split(".").pop()?.replace(/^Msg/, "") ?? "",
          expires: g.expiration,
        }))
      : null,
    feeGrants: fees ? (fees.allowances ?? []).map((f) => ({ grantee: f.grantee })) : null,
    linkedKeys: linked ? Number(linked.account?.authenticators_count ?? 0) + Number(linked.account?.session_keys_count ?? 0) : null,
    approvals: approvals?.list ?? null,
    approvalsPartial: approvals?.partial ?? false,
    evmWindow,
  };
}
