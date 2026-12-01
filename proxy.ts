/**
 * Network from the link: `?network=testnet` (or `mainnet`, or the short
 * `test` / `main`) picks the network for this request and keeps it in the
 * `qore-network` cookie, so a shared testnet link opens on testnet in any
 * browser. Without the parameter nothing changes: the cookie decides, and
 * mainnet is the default.
 *
 * The cookie is rewritten on the incoming request as well, so the server
 * render and the first /api calls already see the chosen network.
 */

import { NextRequest, NextResponse } from "next/server";

const COOKIE = "qore-network"; // = NETWORK_COOKIE in lib/registry.ts
const ALIASES: Record<string, "testnet" | "mainnet"> = {
  testnet: "testnet",
  test: "testnet",
  mainnet: "mainnet",
  main: "mainnet",
};

export function proxy(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get("network");
  const want = raw ? ALIASES[raw.toLowerCase()] : undefined;
  if (!want || req.cookies.get(COOKIE)?.value === want) return NextResponse.next();

  req.cookies.set(COOKIE, want);
  const res = NextResponse.next({ request: { headers: req.headers } });
  res.cookies.set(COOKIE, want, { path: "/", maxAge: 60 * 60 * 24 * 365, sameSite: "lax" });
  return res;
}

export const config = {
  // Pages only: API routes, build assets and static files never carry the link parameter.
  matcher: ["/((?!api/|_next/|favicon\\.ico|icon\\.png|assets/).*)"],
};
