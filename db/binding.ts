import { getCloudflareContext } from "@opennextjs/cloudflare";

/**
 * OpenNext supplies a distinct context object for each Worker request. Node
 * development and builds have no context and keep their process-local pool.
 */
export function cloudflareRequest() {
  // A missing request context in workerd is a configuration error, never a
  // reason to open an origin connection or share the Node process pool.
  if (typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers") {
    return getCloudflareContext();
  }
  try {
    return getCloudflareContext();
  } catch {
    return null;
  }
}

/**
 * Configuration presence only; connectivity is established when querying.
 * A Worker must have Hyperdrive even when an origin URL is also present.
 */
export function databaseConfigured(): boolean {
  const request = cloudflareRequest();
  if (request) {
    hyperdriveUrl(request.env);
    return true;
  }
  return Boolean(process.env.DATABASE_URL?.trim());
}

export function hyperdriveUrl(env: Pick<CloudflareEnv, "HYPERDRIVE">): string {
  const url = env.HYPERDRIVE?.connectionString;
  if (!url?.trim()) throw new Error("Worker database requires the HYPERDRIVE binding");
  return url;
}
