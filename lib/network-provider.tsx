"use client";

/**
 * Active-network context. The URL decides: `?network=testnet` is testnet, a
 * plain URL is mainnet (proxy.ts keeps the cookie equal to it). Every /api call
 * from this tab names the tab's network in a header, and the parameter is put
 * back if a navigation drops it, so a testnet tab stays on testnet.
 *
 * @file lib/network-provider.tsx
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import { usePathname } from "next/navigation";

import {
  DEFAULT_NETWORK,
  NETWORK_COOKIE,
  NETWORKS,
  NETWORK_HEADER,
  NETWORK_PARAM,
  networkIdFromSearch,
  type NetworkId,
  type QoreNetwork,
} from "@/lib/registry";

interface NetworkContextValue {
  network: QoreNetwork;
  networkId: NetworkId;
  setNetwork: (id: NetworkId) => void;
}

const NetworkContext = createContext<NetworkContextValue>({
  network: NETWORKS[DEFAULT_NETWORK],
  networkId: DEFAULT_NETWORK,
  setNetwork: () => undefined,
});

/** The tab's network, fixed when the page loads (switching reloads the page). */
let tabNetwork: NetworkId | null = null;

function initialNetwork(): NetworkId {
  if (tabNetwork) return tabNetwork;
  tabNetwork = networkIdFromSearch(window.location.search);
  // Every same-origin /api call says which network this tab is on.
  const orig = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const u = new URL(url, window.location.origin);
    if (u.origin === window.location.origin && u.pathname.startsWith("/api/")) {
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      headers.set(NETWORK_HEADER, tabNetwork as NetworkId);
      return orig(input, { ...init, headers });
    }
    return orig(input, init);
  };
  return tabNetwork;
}

export function NetworkProvider({ children }: { children: React.ReactNode }) {
  const [networkId, setNetworkId] = useState<NetworkId>(DEFAULT_NETWORK);

  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => {
      if (!cancelled) setNetworkId(initialNetwork());
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // A navigation that lost the parameter (a link built by hand, the browser's
  // own back button into an old URL) gets it back without a reload.
  const pathname = usePathname();
  useEffect(() => {
    if (tabNetwork !== "testnet") return;
    const url = new URL(window.location.href);
    if (url.searchParams.get(NETWORK_PARAM)?.toLowerCase() === "testnet") return;
    url.searchParams.set(NETWORK_PARAM, "testnet");
    window.history.replaceState(window.history.state, "", url.toString());
  }, [pathname]);

  const setNetwork = useCallback((id: NetworkId) => {
    document.cookie = `${NETWORK_COOKIE}=${id};path=/;max-age=${60 * 60 * 24 * 365};SameSite=Lax`;
    // The URL decides the network: load the same page with or without the parameter.
    const url = new URL(window.location.href);
    if (id === "testnet") url.searchParams.set(NETWORK_PARAM, "testnet");
    else url.searchParams.delete(NETWORK_PARAM);
    window.location.assign(url.toString());
  }, []);

  return (
    <NetworkContext.Provider
      value={{ network: NETWORKS[networkId], networkId, setNetwork }}
    >
      {children}
    </NetworkContext.Provider>
  );
}

export function useNetwork(): NetworkContextValue {
  return useContext(NetworkContext);
}
