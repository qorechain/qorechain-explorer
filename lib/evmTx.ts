/**
 * Minimal reader for raw EVM transactions (legacy, 0x01, 0x02, 0x04), signed or
 * unsigned: recipient, value, calldata and gas. Read-only; nothing is signed.
 *
 * @file lib/evmTx.ts
 */

export interface EvmTxFields {
  to: string | null;
  valueWei: bigint;
  data: string;
  gasLimit: bigint;
  gasPriceWei: bigint;
}

type Rlp = Uint8Array | Rlp[];

function hexToBytes(hex: string): Uint8Array {
  const h = hex.replace(/^0x/i, "");
  if (h.length % 2 || !/^[0-9a-f]*$/i.test(h)) throw new Error("not a hex string");
  return Uint8Array.from({ length: h.length / 2 }, (_, i) => parseInt(h.slice(i * 2, i * 2 + 2), 16));
}
const toHex = (b: Uint8Array) => "0x" + Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const toBig = (b: Uint8Array) => (b.length ? BigInt(toHex(b)) : 0n);

function decodeAt(b: Uint8Array, at: number, depth: number): [Rlp, number] {
  if (at >= b.length || depth > 8) throw new Error("malformed transaction");
  const p = b[at];
  if (p < 0x80) return [b.slice(at, at + 1), at + 1];
  const list = p >= 0xc0;
  const base = list ? 0xc0 : 0x80;
  let len = p - base;
  let start = at + 1;
  if (len > 55) {
    const n = len - 55;
    if (n > 4) throw new Error("malformed transaction");
    len = Number(toBig(b.slice(start, start + n)));
    start += n;
  }
  const end = start + len;
  if (end > b.length) throw new Error("malformed transaction");
  if (!list) return [b.slice(start, end), end];
  const items: Rlp[] = [];
  let i = start;
  while (i < end) {
    const [v, next] = decodeAt(b, i, depth + 1);
    items.push(v);
    i = next;
  }
  if (i !== end) throw new Error("malformed transaction");
  return [items, end];
}

/** Fields of a raw EVM transaction; throws when the input is not one. */
export function decodeEvmTx(rawHex: string): EvmTxFields {
  const bytes = hexToBytes(rawHex.trim());
  const type = bytes[0] < 0xc0 ? bytes[0] : 0;
  if (![0, 1, 2, 4].includes(type)) throw new Error("unsupported transaction type");
  const from = bytes[0] < 0xc0 ? 1 : 0;
  const [list, end] = decodeAt(bytes, from, 0);
  if (!Array.isArray(list) || end !== bytes.length) throw new Error("malformed transaction");
  // Position of gasPrice (or maxFeePerGas) in each type's field list.
  const p = type === 0 ? 1 : type === 1 ? 2 : 3;
  const f = (i: number): Uint8Array => {
    const v = list[i];
    if (!(v instanceof Uint8Array)) throw new Error("malformed transaction");
    return v;
  };
  const to = f(p + 2);
  if (to.length !== 0 && to.length !== 20) throw new Error("malformed transaction");
  return {
    gasPriceWei: toBig(f(p)),
    gasLimit: toBig(f(p + 1)),
    to: to.length ? toHex(to) : null,
    valueWei: toBig(f(p + 3)),
    data: toHex(f(p + 4)),
  };
}

/** Calls whose meaning is fixed by the ERC standards. */
const METHODS: Record<string, string> = {
  "0xa9059cbb": "transfer",
  "0x095ea7b3": "approve",
  "0x23b872dd": "transferFrom",
  "0xa22cb465": "setApprovalForAll",
  "0x39509351": "increaseAllowance",
  "0xa457c2d7": "decreaseAllowance",
};

export interface EvmCall {
  selector: string;
  method: string | null;
  address: string | null;
  amount: bigint | null;
}

export function decodeCall(data: string): EvmCall | null {
  if (!/^0x[0-9a-f]{8}/i.test(data)) return null;
  const selector = data.slice(0, 10).toLowerCase();
  const method = METHODS[selector] ?? null;
  const word = (i: number) => data.slice(10 + i * 64, 74 + i * 64);
  if (!method || word(1).length !== 64) return { selector, method: null, address: null, amount: null };
  if (method === "transferFrom" && word(2).length !== 64) return { selector, method: null, address: null, amount: null };
  const shift = method === "transferFrom" ? 1 : 0;
  return {
    selector,
    method,
    address: "0x" + word(shift).slice(24).toLowerCase(),
    amount: BigInt("0x" + word(shift + 1)),
  };
}

const PANICS: Record<string, string> = {
  "1": "an internal check of the contract failed",
  "11": "a number went above or below its allowed range",
  "12": "the contract divided by zero",
  "32": "the contract read past the end of a list",
  "41": "the contract tried to use too much memory",
};

/** Text of a contract's revert data; null when it carries no readable reason. */
export function decodeRevert(data: unknown): string | null {
  if (typeof data !== "string" || !/^0x[0-9a-f]{8,}$/i.test(data)) return null;
  const sel = data.slice(0, 10).toLowerCase();
  const body = data.slice(10);
  if (sel === "0x08c379a0" && body.length >= 128) {
    const len = Number(BigInt("0x" + body.slice(64, 128)));
    if (len > 2000 || body.length < 128 + len * 2) return null;
    return new TextDecoder().decode(hexToBytes(body.slice(128, 128 + len * 2)));
  }
  if (sel === "0x4e487b71" && body.length >= 64) {
    const code = BigInt("0x" + body.slice(0, 64)).toString(16);
    return PANICS[code] ?? `internal contract error 0x${code}`;
  }
  return `contract error ${sel}`;
}
