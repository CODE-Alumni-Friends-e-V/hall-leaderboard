import { NextResponse, type NextRequest } from "next/server";
import { buildCsp, cspHeaderName, newNonce } from "@/lib/csp";

/**
 * Mints a nonce per request and sets the Content-Security-Policy with it.
 * Next reads the nonce from the request's CSP header and attaches it to every
 * script it emits; app/layout.tsx reads `x-nonce` for the one inline script
 * of its own. This middleware makes no auth decision — those stay in the
 * route handlers and pages, which read the session cookie themselves.
 */
export function middleware(req: NextRequest) {
  const nonce = newNonce();
  const csp = buildCsp(nonce, { dev: process.env.NODE_ENV === "development" });
  const header = cspHeaderName(process.env.CSP_REPORT_ONLY === "1");

  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set(header, csp);

  const res = NextResponse.next({ request: { headers: requestHeaders } });
  res.headers.set(header, csp);
  return res;
}

export const config = {
  matcher: [
    {
      // Everything except Next's static assets and the favicon; prefetches
      // carry no page and need no policy.
      source: "/((?!_next/static|_next/image|icon.svg).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
