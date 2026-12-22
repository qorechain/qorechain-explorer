import { lcd } from "@/lib/chain";

/** Symbol and decimals of native tokens that publish them. */
export async function fetchTokenMeta(): Promise<Record<string, { symbol: string; decimals: number }>> {
  const r = await lcd<{ metadatas: Array<{ base: string; display: string; symbol: string; denom_units: Array<{ denom: string; exponent: number }> }> }>(
    "cosmos/bank/v1beta1/denoms_metadata?pagination.limit=500",
  );
  return Object.fromEntries((r.metadatas ?? []).flatMap((m) => {
    const unit = m.denom_units?.find((u) => u.denom === m.display);
    return m.symbol && unit ? [[m.base, { symbol: m.symbol, decimals: unit.exponent }]] : [];
  }));
}
