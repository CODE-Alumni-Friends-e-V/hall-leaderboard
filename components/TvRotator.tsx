"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

export interface Slide {
  id: string;
  title: string;
  node: React.ReactNode;
}

/**
 * Rotates the slides, refreshes the data underneath them, and draws the
 * footer every slide shares: the brand, one pip per slide, and the corner
 * (the join QR).
 */
export default function TvRotator({ slides, intervalSec, refreshSec = 30, alertKey, logo, corner, empty }: {
  slides: Slide[]; intervalSec: number; refreshSec?: number; alertKey?: string;
  logo?: React.ReactNode; corner?: React.ReactNode; empty?: React.ReactNode;
}) {
  const router = useRouter();
  const [selectedId, setSelectedId] = useState(slides[0]?.id);
  const [paused, setPaused] = useState(false);
  const shownAlert = useRef<string | undefined>(undefined);
  const n = slides.length;
  // The server refreshes the slide content without necessarily changing the
  // slide IDs. Keep the rotation timer running across those content updates.
  const slideIds = slides.map((slide) => slide.id).join("\n");
  const index = Math.max(0, slides.findIndex((slide) => slide.id === selectedId));
  const go = useCallback((next: number) => {
    if (n) setSelectedId(slideIds.split("\n")[((next % n) + n) % n]);
  }, [n, slideIds]);

  useEffect(() => {
    if (paused || n < 2) return;
    const timer = setTimeout(() => go(index + 1), intervalSec * 1000);
    return () => clearTimeout(timer);
  }, [index, go, intervalSec, paused, n]);

  useEffect(() => {
    if (alertKey && alertKey !== shownAlert.current) setSelectedId(slides[0]?.id);
    shownAlert.current = alertKey;
  }, [alertKey, slides]);

  useEffect(() => {
    const timer = setInterval(() => router.refresh(), refreshSec * 1000);
    return () => clearInterval(timer);
  }, [router, refreshSec]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.target instanceof Element && event.target.closest("input, textarea, select, button, a, [contenteditable=true]")) return;
      if (event.key === " " && n > 1) {
        event.preventDefault();
        if (!event.repeat) setPaused((value) => !value);
      }
      if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        event.preventDefault();
        go(index + (event.key === "ArrowRight" ? 1 : -1));
      }
      if (event.key === "Escape") router.push("/");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [index, go, n, router]);

  return (
    <div className="tv-shell" data-paused={paused ? "true" : undefined}>
      <div className="tv-stage">
        {n === 0 ? <div className="tv-slide tv-active">{empty}</div> : slides.map((slide, i) => (
          <section key={slide.id} aria-label={slide.title} aria-hidden={i !== index} ref={(element) => { if (element) element.inert = i !== index; }} className={`tv-slide ${i === index ? "tv-active" : ""}`}>
            {slide.node}
          </section>
        ))}
      </div>
      <footer className="tv-footer">
        <div className="tv-brand">{logo}<span>Leaderboard</span></div>
        {n > 1 && (
          <div className="tv-pips" aria-hidden="true">
            {slides.map((slide, i) => <span key={slide.id} data-active={i === index ? "" : undefined} />)}
          </div>
        )}
        <div className="flex flex-1 justify-end">{corner}</div>
      </footer>
    </div>
  );
}
