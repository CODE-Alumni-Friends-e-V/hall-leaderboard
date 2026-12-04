import type { Config } from "tailwindcss";
import { CODE, METRIC } from "./lib/theme";

/**
 * Every colour here is either a CODE brand value from lib/theme.ts or a CSS
 * variable from app/globals.css, so the same class names render dark
 * (default) or light via [data-theme]. No hex literal lives in this file.
 */
export default {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}", "./lib/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        bg: "var(--bg)",
        grouped: "var(--grouped)",
        elevated: "var(--elevated)",
        selected: "var(--selected)",
        separator: "var(--separator)",
        highlight: "var(--highlight)",
        label: { DEFAULT: "var(--label)", 2: "var(--label-2)", 3: "var(--label-3)" },
        "on-label": "var(--on-label)",
        // Pillar colours as TEXT: the brand value on dark, a darker relative on light.
        pillar: {
          sleep: "var(--sleep-text)",
          recovery: "var(--recovery-text)",
          strain: "var(--strain-text)",
          health: "var(--fitness-text)",
        },
        up: "var(--up-text)",
        down: { DEFAULT: "var(--down-text)", wash: "var(--down-wash)" },
        // Pillar colours as FILLS (rings, meters, leader avatars): always the brand value.
        metric: METRIC,
        code: CODE,
        // Older names still used by the Apple setup page, mapped onto the new tokens.
        cream: "var(--bg)",
        card: "var(--grouped)",
        ivory: "var(--elevated)",
        ink: "var(--label)",
        sub: "var(--label-2)",
        faint: "var(--label-2)",
        hairline: "var(--separator)",
        accent: "var(--label)",
        brass: { DEFAULT: "var(--label)", soft: "var(--label)" },
        lagoon: CODE.orchid,
      },
      fontFamily: {
        text: ["var(--font-text)"],
        display: ["var(--font-display-stack)"],
        num: ["var(--font-num-stack)"],
      },
      boxShadow: {
        card: "none",
      },
    },
  },
  plugins: [],
} satisfies Config;
