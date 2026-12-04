import { defineCloudflareConfig } from "@opennextjs/cloudflare";

/**
 * OpenNext for Cloudflare Workers. Every route is force-dynamic and there is
 * no ISR, so no incremental cache is configured. The two other caches need
 * nothing here: the per-process memo in lib/memo.ts, and the Worker's page
 * cache in lib/page-cache.ts, which keeps anonymous `/` and `/tv` in the
 * Workers Cache API (caches.default) for 20 seconds, outside OpenNext. On
 * *.workers.dev that stores nothing, and every request renders.
 */
export default defineCloudflareConfig({});
