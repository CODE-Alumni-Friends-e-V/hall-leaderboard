import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { evaluateAudit } from "../scripts/audit.mjs";

type Advisory = { name: string; title: string; url: string; severity: string };
type Vulnerability = { severity: string; via: (string | Advisory)[] };
const advisory = (severity = "high", name = "unsafe"): Advisory => ({
  name, severity, title: "Unsafe input", url: "https://github.com/advisories/GHSA-example",
});
const allowance = { id: "GHSA-example", package: "unsafe", reason: "Reviewed exception", until: "2026-10-01" };
const today = "2026-09-21";

function report(vulnerabilities: Record<string, Vulnerability> = {}) {
  const counts = { info: 0, low: 0, moderate: 0, high: 0, critical: 0, total: Object.keys(vulnerabilities).length };
  for (const v of Object.values(vulnerabilities)) counts[v.severity as keyof typeof counts] += 1;
  return { auditReportVersion: 2, vulnerabilities, metadata: { vulnerabilities: counts } };
}
const check = (data: unknown, status = 0, allowlist: typeof allowance[] = []) =>
  evaluateAudit(JSON.stringify(data), status, allowlist, today);

it("accepts a complete clean report, and ignores moderate advisories by policy", () => {
  expect(check(report())).toEqual({ findings: [], accepted: [] });
  expect(check(report({ unsafe: { severity: "moderate", via: [advisory("moderate")] } }), 1).findings).toEqual([]);
});

it("reports new high and critical advisories even when npm returned exit 0", () => {
  for (const severity of ["high", "critical"]) {
    expect(check(report({ unsafe: { severity, via: [advisory(severity)] } })).findings).toEqual([
      `${severity} GHSA-example in unsafe: Unsafe input (https://github.com/advisories/GHSA-example)`,
    ]);
  }
});

it("only accepts exceptions for the matching package through their expiry date", () => {
  const data = report({ unsafe: { severity: "high", via: [advisory()] } });
  expect(check(data, 1, [allowance]).accepted).toHaveLength(1);
  expect(check(data, 1, [{ ...allowance, until: today }]).findings).toEqual([]);
  expect(check(data, 1, [{ ...allowance, until: "2026-09-20" }]).findings).toHaveLength(1);
  expect(check(data, 1, [{ ...allowance, package: "another-package" }]).findings).toHaveLength(1);
});

it("follows transitive pointers, deduplicates advisories and rejects unresolved cycles", () => {
  const leaf = { severity: "high", via: [advisory()] };
  expect(check(report({ parent: { severity: "high", via: ["unsafe"] }, unsafe: leaf }), 1).findings).toHaveLength(1);
  expect(() => check(report({ parent: { severity: "high", via: ["missing"] } }), 1)).toThrow("unresolved dependency");
  expect(() => check(report({ a: { severity: "high", via: ["b"] }, b: { severity: "high", via: ["a"] } }), 1))
    .toThrow("no high/critical advisory");
});

describe("failed or incomplete audits", () => {
  it.each([
    { error: { code: "ENOTFOUND", summary: "Registry unavailable" } },
    {}, null, [],
    { ...report(), auditReportVersion: 1 },
    { ...report(), vulnerabilities: null },
    { ...report(), metadata: {} },
    { ...report(), metadata: { vulnerabilities: { ...report().metadata.vulnerabilities, high: 1 } } },
    { ...report(), vulnerabilities: { unsafe: { severity: "high", via: [] } } },
    { ...report(), error: { code: "EAUDITNOLOCK" } },
  ])("rejects error or malformed JSON reports (%j)", (data) => {
    expect(() => check(data, 1)).toThrow("Invalid npm audit report");
  });

  it("rejects non-JSON output, a killed command, and failed commands with clean-looking output", () => {
    expect(() => evaluateAudit("Registry unavailable", 1, [])).toThrow("not JSON");
    expect(() => check(report(), 1)).toThrow("unsuccessfully without findings");
    expect(() => check(report(), 2)).toThrow("npm audit failed");
    expect(() => evaluateAudit(JSON.stringify(report()), null, [])).toThrow("npm audit failed");
  });

  it("rejects malformed or impossible exception dates", () => {
    expect(() => check(report(), 0, [{ ...allowance, until: "2026-02-31" }])).toThrow("Invalid audit allowlist");
    expect(() => check(report(), 0, [{ ...allowance, reason: "" }])).toThrow("Invalid audit allowlist");
  });
});

// Exercise the real CLI boundary without contacting a registry. This catches
// the original failure: npm exits 1 with JSON describing a network error.
it.each([
  { output: JSON.stringify(report()), status: 0, expected: 0, message: "audit ok" },
  { output: JSON.stringify({ error: { code: "ENOTFOUND" } }), status: 1, expected: 1, message: "Invalid npm audit report" },
  { output: "Registry unavailable", status: 1, expected: 1, message: "not JSON" },
])("the CLI propagates npm audit success/failure ($message)", ({ output, status, expected, message }) => {
  const directory = mkdtempSync(join(tmpdir(), "friends-audit-"));
  try {
    const fakeNpm = `#!${process.execPath}\nprocess.stdout.write(${JSON.stringify(output)}); process.exit(${status});\n`;
    writeFileSync(join(directory, "npm"), fakeNpm, { mode: 0o755 });
    const result = spawnSync(process.execPath, [resolve("scripts/audit.mjs")], {
      encoding: "utf8", env: { ...process.env, PATH: `${directory}:${process.env.PATH}` },
    });
    expect(result.status).toBe(expected);
    expect(result.stdout + result.stderr).toContain(message);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
