import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "no-console": ["warn", { allow: ["error", "warn"] }],
    },
  },
  {
    // CLI output and the Worker's cron log lines are deliberate.
    files: ["scripts/**/*.mjs", "worker.ts"],
    rules: { "no-console": "off" },
  },
  {
    // PostCSS documents its config as an exported object literal.
    files: ["*.config.{js,mjs,cjs,ts,mts,cts}"],
    rules: { "import/no-anonymous-default-export": "off" },
  },
  globalIgnores([
    ".next/**", "out/**", "build/**", "next-env.d.ts",
    "coverage/**", "test-results/**", "playwright-report/**",
    ".open-next/**", ".wrangler/**", "cloudflare-env.d.ts", ".gstack/**",
  ]),
]);
