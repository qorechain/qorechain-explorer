"use client";

/**
 * next/link that keeps the network in the URL: on testnet every internal link
 * gets `?network=testnet`, on mainnet none. Import it as `Link` in place of
 * next/link.
 */

import NextLink from "next/link";
import type { ComponentProps } from "react";

import { useNetwork } from "@/lib/network-provider";
import { withNetwork } from "@/lib/registry";

export default function Link({ href, ...rest }: ComponentProps<typeof NextLink>) {
  const { networkId } = useNetwork();
  const target = typeof href === "string" ? withNetwork(href, networkId) : href;
  return <NextLink href={target} {...rest} />;
}
