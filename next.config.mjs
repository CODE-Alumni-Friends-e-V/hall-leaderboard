/**
 * Static security headers on every response. The Content-Security-Policy is
 * per request (it carries a nonce) and lives in middleware.ts.
 */
export const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  // Keeps `next dev` from writing AGENTS.md into the repo when it detects a coding agent.
  agentRules: false,
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // Next 16 serves its built-in global error page here with a year-long shared-cache header.
      { source: "/_global-error", headers: [{ key: "Cache-Control", value: "private, no-store" }] },
    ];
  },
  // Bookmarks for retired standings land on the remaining progress boards.
  async redirects() {
    return [
      { source: "/hall", destination: "/?view=progress", statusCode: 301 },
      { source: "/championship", destination: "/?view=progress", statusCode: 301 },
    ];
  },
};

export default nextConfig;
