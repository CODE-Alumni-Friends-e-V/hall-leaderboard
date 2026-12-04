/**
 * The Content-Security-Policy, built per request around a nonce.
 *
 * Next's App Router streams its own inline scripts, so a hash-only policy
 * cannot work; a per-request nonce with 'strict-dynamic' lets the scripts
 * Next emits (and only those) run, and nothing injected into the page can.
 * The middleware mints the nonce and sets the header; the layout puts it on
 * the one inline script the app writes itself.
 *
 * Every other directive is as tight as the app allows: styles need
 * 'unsafe-inline' for style props and Next's injected CSS; avatars and the
 * QR are data: images; fonts are self-hosted by next/font; the OAuth hosts
 * are listed under form-action because the join page's forms submit to
 * routes that redirect there, and browsers apply form-action to redirects.
 * WHOOP's API authorization endpoint redirects onward to id.whoop.com.
 */
export function buildCsp(nonce: string, opts: { dev?: boolean } = {}): string {
  const script = [`'self'`, `'nonce-${nonce}'`, `'strict-dynamic'`, ...(opts.dev ? [`'unsafe-eval'`] : [])];
  const connect = [`'self'`, ...(opts.dev ? ["ws:", "wss:"] : [])];
  return [
    `default-src 'self'`,
    `script-src ${script.join(" ")}`,
    `style-src 'self' 'unsafe-inline'`,
    `img-src 'self' data:`,
    `font-src 'self'`,
    `connect-src ${connect.join(" ")}`,
    `frame-ancestors 'none'`,
    `base-uri 'self'`,
    `object-src 'none'`,
    `form-action 'self' https://accounts.google.com https://api.prod.whoop.com https://id.whoop.com https://*.supabase.co`,
  ].join("; ");
}

/** Report-only while a deployment is being watched, enforced otherwise. */
export function cspHeaderName(reportOnly: boolean): string {
  return reportOnly ? "Content-Security-Policy-Report-Only" : "Content-Security-Policy";
}

/** A fresh nonce: 128 bits, base64, as the spec asks. */
export function newNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}
