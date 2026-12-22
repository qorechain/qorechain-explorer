/** Pure helpers for the "what does it cost" numbers (app/api/costs). */

export interface ActionKind {
  id: string;
  label: string;
  typeUrl: string;
}

export const ACTIONS: ActionKind[] = [
  { id: "send", label: "Send QOR", typeUrl: "/cosmos.bank.v1beta1.MsgSend" },
  { id: "delegate", label: "Stake", typeUrl: "/cosmos.staking.v1beta1.MsgDelegate" },
  { id: "undelegate", label: "Unstake", typeUrl: "/cosmos.staking.v1beta1.MsgUndelegate" },
  { id: "rewards", label: "Collect staking rewards", typeUrl: "/cosmos.distribution.v1beta1.MsgWithdrawDelegatorReward" },
  { id: "vote", label: "Vote on a proposal", typeUrl: "/cosmos.gov.v1.MsgVote" },
  { id: "pqckey", label: "Register a quantum-safe key", typeUrl: "/qorechain.pqc.v1.MsgRegisterPQCKeyV2" },
  { id: "evm", label: "EVM transaction", typeUrl: "/cosmos.evm.vm.v1.MsgEthereumTx" },
];

export interface CostSample {
  feeUqor: number;
  gasUsed: number;
  gasWanted: number;
}

export interface CostRow extends ActionKind {
  samples: number;
  medianFeeUqor: number | null;
  lowFeeUqor: number | null;
  highFeeUqor: number | null;
  medianGasUsed: number | null;
}

export function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const v = [...xs].sort((p, q) => p - q);
  const m = Math.floor(v.length / 2);
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

export function costRow(kind: ActionKind, samples: CostSample[]): CostRow {
  const fees = samples.map((x) => x.feeUqor);
  return {
    ...kind,
    samples: samples.length,
    medianFeeUqor: median(fees),
    lowFeeUqor: fees.length ? Math.min(...fees) : null,
    highFeeUqor: fees.length ? Math.max(...fees) : null,
    medianGasUsed: median(samples.map((x) => x.gasUsed)),
  };
}
