/**
 * Plain-language reasons for a refused or failed transaction. The chain's own
 * message is always shown next to these; an unknown error says so instead of
 * guessing.
 *
 * @file lib/failure.ts
 */

export interface FailureHelp {
  title: string;
  fix: string;
}

const qor = (uqor: string) =>
  (Number(uqor) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 6 });

type Rule = [RegExp, (m: RegExpMatchArray) => FailureHelp];

// First match wins: specific rules before general ones.
const RULES: Rule[] = [
  [/spendable balance (\d+)uqor is smaller than (\d+)uqor/i, (m) => ({
    title: `Not enough QOR: ${qor(m[1])} available, ${qor(m[2])} needed.`,
    fix: "Send a smaller amount or add QOR first. Keep some QOR aside for the fee. Staked and locked QOR cannot be spent.",
  })],
  [/failed to delegate; (\d+)uqor is smaller than (\d+)uqor/i, (m) => ({
    title: `Not enough QOR to stake: ${qor(m[1])} available, ${qor(m[2])} needed.`,
    fix: "Stake a smaller amount and keep some QOR aside for the fee.",
  })],
  [/no open EVM authorisation window|no usable registered post-quantum key/i, (m) => /no usable/i.test(m.input ?? "") ? {
    title: "This account has no usable quantum-safe key.",
    fix: "Register the key first, from QoreX or the dashboard, then try again.",
  } : {
    title: "The account has no open EVM window.",
    fix: "Open an EVM window from QoreX or the dashboard, then try again while it is open.",
  }],
  [/account sequence mismatch, expected (\d+), got (\d+)/i, (m) => ({
    title: `Wrong order number: the account is at ${m[1]}, the transaction says ${m[2]}.`,
    fix: Number(m[2]) < Number(m[1])
      ? "This transaction, or another one made at the same time, was already sent. Check the account's history, then prepare it again."
      : "An earlier transaction is still waiting. Wait a few seconds and prepare it again.",
  })],
  [/tx type not allowed|circuit breaker|is disabled by circuit|message type.*(disabled|paused)/i, () => ({
    title: "The network has paused this type of transaction.",
    fix: "It cannot be sent until a governance vote reopens it.",
  })],
  [/out of gas/i, () => ({
    title: "The gas limit was too low.",
    fix: "Send it again with a higher gas limit.",
  })],
  [/insufficient fee/i, () => ({
    title: "The fee is below what the network asks for.",
    fix: "Raise the fee, or let the wallet work it out.",
  })],
  [/tx (too large|size)|exceeds block gas limit|gas limit.*exceed/i, () => ({
    title: "The transaction is too big for the network.",
    fix: "Split it into smaller transactions.",
  })],
  [/tx timeout|timeout height|has timed out/i, () => ({
    title: "The transaction expired before it was included.",
    fix: "Prepare and sign it again.",
  })],
  [/pqc|post-quantum|dilithium|ml-dsa/i, () => ({
    title: "The quantum-safe signature check did not pass.",
    fix: "Use a wallet that signs with the account's registered quantum-safe key, such as QoreX.",
  })],
  [/signature verification failed|unauthorized.*signature|pubKey does not match/i, () => ({
    title: "The signature does not match the account or the network.",
    fix: "Check that the wallet uses the right account and the right network.",
  })],
  [/bech32|invalid (to |from |recipient |delegator |validator )?address/i, () => ({
    title: "One of the addresses is not valid.",
    fix: "Copy the full address again. Accounts start with qor1, validators with qorvaloper1.",
  })],
  [/is not allowed to receive funds/i, () => ({
    title: "The recipient is a system account that cannot receive transfers.",
    fix: "Check the address and use a normal account.",
  })],
  [/validator does not exist|no validator/i, () => ({
    title: "This validator does not exist on this network.",
    fix: "Pick a validator from the Validators page.",
  })],
  [/no delegation for|delegation does not exist|no delegation distribution info/i, () => ({
    title: "The account has no stake with this validator.",
    fix: "Check which validators the account stakes with, on its address page.",
  })],
  [/invalid shares amount|not enough delegation shares|invalid delegation amount/i, () => ({
    title: "The amount is larger than what is staked with this validator.",
    fix: "Use an amount up to the current stake.",
  })],
  [/too many unbonding/i, () => ({
    title: "There are too many unstaking requests open with this validator.",
    fix: "Wait until one of them finishes.",
  })],
  [/redelegation.*(in progress|transitive)|transitive redelegation/i, () => ({
    title: "This stake was moved recently and cannot be moved again yet.",
    fix: "Wait until the previous move finishes.",
  })],
  [/inactive proposal|not in voting period/i, () => ({
    title: "Voting on this proposal is closed.",
    fix: "Open proposals are listed on the Governance page.",
  })],
  [/insufficient (balance|funds)|smaller than/i, () => ({
    title: "Not enough funds.",
    fix: "Use a smaller amount or add funds, and keep some QOR for the fee.",
  })],
  [/execution reverted/i, () => ({
    title: "The contract refused the call.",
    fix: "Check the values sent to the contract, and whether it needs an approval first.",
  })],
  [/account .* (not found|does not exist)|unknown address/i, () => ({
    title: "The account does not exist on this network yet.",
    fix: "An account appears after it receives its first funds. Also check that the right network is selected.",
  })],
];

export function explainFailure(log: string): FailureHelp | null {
  for (const [re, make] of RULES) {
    const m = log.match(re);
    if (m) return make(m);
  }
  return null;
}

/** The chain's message without source paths and gas trailers. */
export function cleanLog(log: string): string {
  return log
    .replace(/^rpc error: code = \w+ desc = /i, "")
    .replace(/\s*\[[^\]\s]*\.go:\d+\]/g, "")
    .replace(/\s+with gas used: '\d+'/g, "")
    .trim();
}
