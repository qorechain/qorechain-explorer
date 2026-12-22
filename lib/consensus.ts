/**
 * Block headers name the proposer by consensus address: the first 20 bytes of
 * SHA-256 over the validator's ed25519 consensus public key. This maps that
 * address back to the validator, so the block page can show a name.
 *
 * @file lib/consensus.ts
 */

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

/** Consensus address (base64, as block headers carry it) of an ed25519 key. */
export async function consensusAddressB64(pubkeyB64: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", b64ToBytes(pubkeyB64) as BufferSource);
  return bytesToB64(new Uint8Array(digest).slice(0, 20));
}

export interface ConsensusValidator {
  operatorAddress: string;
  moniker: string;
  consensusPubkey: { "@type"?: string; key?: string } | null;
}

/** Map consensus address (base64) to validator. Keys that are not ed25519 are skipped. */
export async function proposerIndex(
  validators: ConsensusValidator[],
): Promise<Map<string, { operatorAddress: string; moniker: string }>> {
  const index = new Map<string, { operatorAddress: string; moniker: string }>();
  for (const v of validators) {
    const k = v.consensusPubkey;
    if (!k?.key || !(k["@type"] ?? "").includes("ed25519")) continue;
    index.set(await consensusAddressB64(k.key), {
      operatorAddress: v.operatorAddress,
      moniker: v.moniker,
    });
  }
  return index;
}
