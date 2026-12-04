import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

/** OpenNext initializes a local binding proxy even during build/deploy. */
export function buildEnvironment(env) {
  return {
    ...env,
    // Only the CLI's local emulator sees this; deployed Hyperdrive uses its ID.
    CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE:
      env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE ||
      "postgresql://build:build@127.0.0.1:5432/build_only",
  };
}

/** Resolve the platform-issued origin before uploading code that starts OAuth. */
export async function ensurePreviewOrigin({ accountId, workerName, branch, token, request = fetch }) {
  if (!branch || branch === "main" || branch === "HEAD") throw new Error("Preview requires a feature branch, not main.");
  if (!token) throw new Error("CLOUDFLARE_API_TOKEN is required for a hosted preview (Workers Builds supplies it).");
  const base = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/workers/workers/${encodeURIComponent(workerName)}/previews`;
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const send = (url, options) => request(url, { ...options, headers, signal: AbortSignal.timeout(30_000) });
  let response = await send(`${base}/${encodeURIComponent(branch)}`, { method: "GET" });
  let result = await response.json();
  // 10025 means the Preview is absent. A missing parent Worker is a setup error.
  if (response.status === 404 && result.errors?.some(error => error.code === 10025)) {
    response = await send(base, { method: "POST", body: JSON.stringify({ name: branch }) });
    result = await response.json();
  }
  if (!response.ok || !result.success) {
    throw new Error(`Cloudflare preview setup failed (HTTP ${response.status}). Check the Worker import and build-token permissions.`);
  }
  const urls = Array.isArray(result.result?.urls) ? result.result.urls : [];
  const origin = urls.find(value => {
    try {
      const url = new URL(value);
      return url.protocol === "https:" && url.hostname.endsWith(".workers.dev") &&
        !url.username && !url.password && !url.port && url.pathname === "/" && !url.search && !url.hash;
    } catch { return false; }
  });
  if (!origin) throw new Error("No active workers.dev preview URL. Enable preview_urls and deploy main first.");
  return new URL(origin).origin;
}

async function main() {
  const [command, ...extra] = process.argv.slice(2);
  const env = buildEnvironment(process.env);
  let executable = "opennextjs-cloudflare";
  let args;
  if (command === "build") args = ["build", "--env", "production", ...extra];
  else if (command === "deploy") args = ["deploy", "--", "--env", "production", ...extra];
  else if (command === "preview") {
    if (extra.length) throw new Error("Set WORKERS_CI_BRANCH to select a hosted preview branch.");
    const parsed = ts.parseConfigFileTextToJson("wrangler.jsonc", readFileSync("wrangler.jsonc", "utf8"));
    if (parsed.error) throw new Error("Invalid Wrangler configuration");
    const config = parsed.config;
    const workerName = config.env.production.name || `${config.name}-production`;
    const branch = process.env.WORKERS_CI_BRANCH || process.env.GITHUB_HEAD_REF || process.env.GITHUB_REF_NAME ||
      spawnSync("git", ["branch", "--show-current"], { encoding: "utf8" }).stdout?.trim();
    const origin = await ensurePreviewOrigin({ accountId: config.account_id, workerName, branch, token: process.env.CLOUDFLARE_API_TOKEN });
    executable = "wrangler";
    args = ["preview", "--env", "production", "--name", branch, "--var", `APP_URL:${origin}`];
    env.OPEN_NEXT_DEPLOY = "true";
  } else throw new Error("Expected build, deploy, or preview");
  const child = spawnSync(resolve("node_modules/.bin", executable), args, { env, stdio: "inherit" });
  if (child.error) throw child.error;
  process.exitCode = child.status ?? 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
