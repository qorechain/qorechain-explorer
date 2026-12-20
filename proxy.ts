/**
 * The URL decides the network. A plain URL is mainnet; testnet pages carry
 * `?network=testnet` (the short `test` also works), so a testnet link always
 * says so and always opens on testnet. `?network=mainnet` (or `main`) is
 * redirected to the plain URL.
 *
 * The `qore-network` cookie is kept equal to the page's network on every page
 * request, so the server render and callers that send no network header see
 * the same network as the URL.
 */

import { NextRequest, NextResponse } from "next/server";

const COOKIE = "qore-network"; // = NETWORK_COOKIE in lib/registry.ts
const PARAM = "network"; // = NETWORK_PARAM in lib/registry.ts

export function proxy(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get(PARAM)?.toLowerCase();
  if (raw === "mainnet" || raw === "main") {
    const url = req.nextUrl.clone();
    url.searchParams.delete(PARAM);
    return NextResponse.redirect(url, 308);
  }
  const want = raw === "testnet" || raw === "test" ? "testnet" : "mainnet";
  if (req.cookies.get(COOKIE)?.value === want) return NextResponse.next();

  req.cookies.set(COOKIE, want);
  const res = NextResponse.next({ request: { headers: req.headers } });
  res.cookies.set(COOKIE, want, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  return res;
}

export const config = {
  // Pages only: API routes, build assets and static files never carry the link parameter.
  matcher: ["/((?!api/|_next/|favicon\\.ico|icon\\.png|assets/).*)"],
};
