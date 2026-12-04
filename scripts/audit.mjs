#!/usr/bin/env node
/** A failed audit is never a clean audit; only explicit, unexpired exceptions pass. */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const severities = ["info", "low", "moderate", "high", "critical"];
const blocking = new Set(["high", "critical"]);
const record = (value) => value != null && typeof value === "object" && !Array.isArray(value);
const invalid = (reason) => { throw new Error(`Invalid npm audit report: ${reason}`); };

/** Validate the npm v2 boundary before deciding whether any advisory is acceptable. */
export function evaluateAudit(stdout, status, allowlist, today = new Date().toISOString().slice(0, 10)) {
  if (status !== 0 && status !== 1) throw new Error(`npm audit failed (exit ${status ?? "unknown"})`);
  let report;
  try { report = JSON.parse(stdout); } catch { invalid("not JSON"); }
  if (!record(report) || report.error || report.auditReportVersion !== 2 || !record(report.vulnerabilities))
    invalid("expected a complete version 2 vulnerability report");
  const counts = report.metadata?.vulnerabilities;
  if (!record(counts) || [...severities, "total"].some((key) => !Number.isInteger(counts[key]) || counts[key] < 0))
    invalid("missing vulnerability counts");

  const vulnerabilities = report.vulnerabilities;
  for (const [name, vuln] of Object.entries(vulnerabilities)) {
    if (!record(vuln) || !severities.includes(vuln.severity) || !Array.isArray(vuln.via) || !vuln.via.length)
      invalid(`malformed vulnerability for ${name}`);
    for (const via of vuln.via) {
      if (typeof via === "string") {
        if (!Object.hasOwn(vulnerabilities, via)) invalid(`unresolved dependency ${via}`);
      } else if (!record(via) || !severities.includes(via.severity) ||
        typeof via.name !== "string" || typeof via.title !== "string" || typeof via.url !== "string" || !via.url) {
        invalid(`malformed advisory for ${name}`);
      }
    }
  }
  const entries = Object.values(vulnerabilities);
  if (counts.total !== entries.length || severities.some((level) => counts[level] !== entries.filter((v) => v.severity === level).length))
    invalid("vulnerability counts do not match the findings");
  if (status === 1 && counts.total === 0) invalid("npm exited unsuccessfully without findings");

  if (!Array.isArray(allowlist) || allowlist.some((entry) => !record(entry) ||
    typeof entry.id !== "string" || typeof entry.package !== "string" ||
    typeof entry.reason !== "string" || !entry.reason.trim() ||
    typeof entry.until !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(entry.until) ||
    !Number.isFinite(Date.parse(entry.until)) || new Date(entry.until).toISOString().slice(0, 10) !== entry.until))
    throw new Error("Invalid audit allowlist");

  // Follow npm's transitive pointers instead of silently skipping high-risk packages.
  function advisories(name, seen = new Set()) {
    if (seen.has(name)) return [];
    seen.add(name);
    return vulnerabilities[name].via.flatMap((via) => typeof via === "string" ? advisories(via, seen) : [via]);
  }
  const findings = new Set();
  const accepted = new Set();
  for (const [name, vuln] of Object.entries(vulnerabilities)) {
    if (!blocking.has(vuln.severity)) continue;
    const causes = advisories(name).filter((via) => blocking.has(via.severity));
    if (!causes.length) invalid(`no high/critical advisory explains ${name}`);
    for (const via of causes) {
      const id = via.url.split("/").pop();
      const entry = allowlist.find((a) => a.id === id && a.package === via.name && a.until >= today);
      if (entry) accepted.add(`allowed ${id} (${via.name}): ${entry.reason} — until ${entry.until}`);
      else findings.add(`${via.severity} ${id} in ${via.name}: ${via.title} (${via.url})`);
    }
  }
  return { findings: [...findings], accepted: [...accepted] };
}

function main() {
  try {
    const allowlist = JSON.parse(readFileSync(new URL("./audit-allowlist.json", import.meta.url), "utf8"));
    const audit = spawnSync("npm", ["audit", "--omit=dev", "--json"], { encoding: "utf8", maxBuffer: 10 * 1024 * 1024 });
    if (audit.error) throw new Error(`Could not run npm audit: ${audit.error.message}`);
    const { findings, accepted } = evaluateAudit(audit.stdout, audit.status, allowlist);
    for (const line of accepted) console.log(line);
    if (findings.length) throw new Error("Unallowed high/critical advisories:\n  " + findings.join("\n  "));
    console.log(`audit ok (${accepted.length} allowlisted)`);
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Audit failed");
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
