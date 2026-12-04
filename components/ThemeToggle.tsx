"use client";

import { useEffect, useState } from "react";
import { THEME_STORAGE_KEY } from "@/lib/theme";

/**
 * Dark is the default; light is the opt-in. The choice lives in localStorage
 * and is applied before paint by the inline script in layout.tsx — this
 * switch only has to flip the attribute and remember the choice. It is a
 * labelled switch, not a glyph: the state has to be readable and announced.
 */
export default function ThemeToggle() {
  const [light, setLight] = useState(false);

  useEffect(() => {
    // Server HTML renders dark; read what the inline script chose only after hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLight(document.documentElement.dataset.theme === "light");
  }, []);

  const toggle = () => {
    const next = !light;
    if (next) document.documentElement.dataset.theme = "light";
    else delete document.documentElement.dataset.theme;
    try {
      if (next) localStorage.setItem(THEME_STORAGE_KEY, "light");
      else localStorage.removeItem(THEME_STORAGE_KEY);
    } catch {
      // Storage can be blocked; the attribute still applied for this page.
    }
    setLight(next);
  };

  return (
    <button
      type="button"
      role="switch"
      aria-checked={light}
      aria-label={light ? "Light theme" : "Dark theme"}
      onClick={toggle}
      title={light ? "Switch to dark mode" : "Switch to light mode"}
      className="inline-flex items-center gap-2 font-medium hover:text-label"
    >
      <span className={`relative inline-block h-[18px] w-[30px] rounded-full transition-colors ${light ? "bg-[var(--switch-on)]" : "bg-elevated"}`} aria-hidden="true">
        <span className={`absolute top-[2px] h-[14px] w-[14px] rounded-full bg-white shadow transition-[left] ${light ? "left-[14px]" : "left-[2px]"}`} />
      </span>
      {light ? "Light" : "Dark"}
    </button>
  );
}
