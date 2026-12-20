/**
 * Network registry — endpoints resolved from env with the verified public
 * hosts as fallbacks; chain facts come from chain-data/*.json.
 *
 * @file lib/registry.ts
 */

import diana from "@/chain-data/qorechain-diana.json";
import vladi from "@/chain-data/qorechain-vladi.json";

export type NetworkId = "testnet" | "mainnet";

export interface ChainData {
  networkId: NetworkId;
  chainName: string;
  chainId: { cosmos: string; evm: number; evmHex: string };
  bech32: {
    account: string;
    accountPub: string;
    validator: string;
    validatorPub: string;
    consensus: string;
    consensusPub: string;
  };
  slip44: number;
  currency: {
    display: string;
    cosmos: { denom: string; decimals: number };
    evm: { name: string; symbol: string; decimals: number; weiPerUqor: string };
    svm: { decimals: number; lamportsPerUqor: number };
  };
  fees: {
    minGasPrice: string;
    gasPriceStep: { low: number; average: number; high: number };
  };
  endpoints: {
    rpc: string;
    rest: string;
    evmRpc: string;
    svmRpc: string | null;
    ws: string;
    evmWs: string | null;
  };
  assets: { logo: string; icon: string };
  features: string[];
  walletconnect: { namespaces: { eip155: string; cosmos: string } };
}

export const CHAIN_DATA: Record<NetworkId, ChainData> = {
  testnet: diana as unknown as ChainData,
  mainnet: vladi as unknown as ChainData,
};

export interface QoreNetwork {
  id: NetworkId;
  label: string;
  data: ChainData;
  rpc: string;
  rest: string;
  evmRpc: string;
  svmRpc: string | null;
  ws: string;
  evmWs: string | null;
}

function endpoints(id: NetworkId): QoreNetwork {
  const data = CHAIN_DATA[id];
  const p = id === "mainnet" ? "MAINNET" : "TESTNET";
  const env = (k: string) => process.env[`NEXT_PUBLIC_${p}_${k}`];
  return {
    id,
    label: id === "mainnet" ? "Mainnet" : "Testnet",
    data,
    rpc: env("RPC") || data.endpoints.rpc,
    rest: env("REST") || data.endpoints.rest,
    evmRpc: env("EVM_RPC") || data.endpoints.evmRpc,
    svmRpc: env("SVM_RPC") || data.endpoints.svmRpc,
    ws: env("WS") || data.endpoints.ws,
    evmWs: env("EVM_WS") || data.endpoints.evmWs,
  };
}

export const NETWORKS: Record<NetworkId, QoreNetwork> = {
  testnet: endpoints("testnet"),
  mainnet: endpoints("mainnet"),
};

export const NETWORK_COOKIE = "qore-network";
/** The public explorer shows the live network by default. */
export const DEFAULT_NETWORK: NetworkId = "mainnet";

export function isNetworkId(v: unknown): v is NetworkId {
  return v === "testnet" || v === "mainnet";
}

export function getNetwork(id: NetworkId): QoreNetwork {
  return NETWORKS[id];
}

export function getActiveNetworkId(cookieVal?: string | null): NetworkId {
  return isNetworkId(cookieVal) ? cookieVal : DEFAULT_NETWORK;
}

/** URL parameter that selects testnet; mainnet URLs carry no parameter. */
export const NETWORK_PARAM = "network";
/** Header the explorer's own pages send on /api calls: the network of the tab. */
export const NETWORK_HEADER = "x-qore-network";

/**
 * Network for an /api request: the calling tab's network (header) first, so a
 * testnet tab and a mainnet tab open side by side never read each other's
 * data; the cookie only for callers that send no header.
 */
export function networkIdFrom(req: {
  headers: { get(name: string): string | null };
  cookies: { get(name: string): { value: string } | undefined };
}): NetworkId {
  const h = req.headers.get(NETWORK_HEADER);
  if (isNetworkId(h)) return h;
  return getActiveNetworkId(req.cookies.get(NETWORK_COOKIE)?.value);
}

/** Network named by a URL's search string: `?network=testnet` (or `test`) is testnet, anything else mainnet. */
export function networkIdFromSearch(search: string): NetworkId {
  const v = new URLSearchParams(search).get(NETWORK_PARAM)?.toLowerCase();
  return v === "testnet" || v === "test" ? "testnet" : "mainnet";
}

/** `href` for the given network: internal paths get `?network=testnet` on testnet, none on mainnet. */
export function withNetwork(href: string, id: NetworkId): string {
  if (!href.startsWith("/") || href.startsWith("//") || href.startsWith("/api/")) return href;
  const u = new URL(href, "http://x");
  if (id === "testnet") u.searchParams.set(NETWORK_PARAM, "testnet");
  else u.searchParams.delete(NETWORK_PARAM);
  return u.pathname + u.search + u.hash;
}

export const DASHBOARD_ORIGIN =
  process.env.NEXT_PUBLIC_DASHBOARD_ORIGIN || "https://dashboard.qorechain.io";
