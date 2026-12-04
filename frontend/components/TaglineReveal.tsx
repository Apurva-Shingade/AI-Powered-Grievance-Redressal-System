"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

interface TaglineRevealProps {
  lines: string[];
  className?: string;
}

const subscribeReducedMotion = (cb: () => void) => {
  if (typeof window === "undefined") return () => {};
  const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
};

const getReducedMotion = () =>
  typeof window !== "undefined" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * Word-by-word scroll-triggered tagline reveal using rAF-throttled viewport tracking
 * and IntersectionObserver gating, respecting prefers-reduced-motion.
 */
export default function TaglineReveal({ lines, className = "" }: TaglineRevealProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [revealedCount, setRevealedCount] = useState<number>(0);
  const prefersReduced = useSyncExternalStore(
    subscribeReducedMotion,
    getReducedMotion,
    () => false
  );

  const flatWords = useMemo(() => {
    const out: { word: string; lineIdx: number; index: number }[] = [];
    let counter = 0;
    lines.forEach((line, lineIdx) => {
      line.split(/\s+/).filter(Boolean).forEach((word) => {
        out.push({ word, lineIdx, index: counter++ });
      });
    });
    return out;
  }, [lines]);

  const totalWords = flatWords.length;

  useEffect(() => {
    if (typeof window === "undefined" || prefersReduced) return;

    const node = containerRef.current;
    if (!node) return;

    let inView = false;
    let rafId = 0;

    const measure = () => {
      rafId = 0;
      if (!node) return;
      const rect = node.getBoundingClientRect();
      const vh = window.innerHeight || 800;
      const startY = vh * 0.85;
      const endY = vh * 0.35;
      const raw = (startY - rect.top) / Math.max(1, startY - endY);
      const progress = Math.min(1, Math.max(0, raw));
      const nextCount = Math.round(progress * totalWords);
      setRevealedCount((prev) => Math.max(prev, nextCount));
    };

    const scheduleMeasure = () => {
      if (!inView || rafId) return;
      rafId = window.requestAnimationFrame(measure);
    };

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        inView = Boolean(entry?.isIntersecting);
        if (inView) scheduleMeasure();
      },
      { threshold: [0, 0.15, 0.5, 0.85] }
    );

    observer.observe(node);
    window.addEventListener("scroll", scheduleMeasure, { passive: true });
    window.addEventListener("resize", scheduleMeasure, { passive: true });
    scheduleMeasure();

    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", scheduleMeasure);
      window.removeEventListener("resize", scheduleMeasure);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [totalWords, prefersReduced]);

  return (
    <div ref={containerRef} className={className}>
      <h2 className="heading-2 text-[#18181B] max-w-[680px]">
        {lines.map((line, lineIdx) => {
          const lineWords = flatWords.filter((w) => w.lineIdx === lineIdx);
          return (
            <span key={lineIdx} className="block">
              {lineWords.map((item, wi) => {
                const isLit = prefersReduced || item.index < revealedCount;
                return (
                  <span
                    key={item.index}
                    className={`inline-block transition-opacity duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
                      isLit ? "opacity-100" : "opacity-30"
                    }`}
                  >
                    {item.word}
                    {wi < lineWords.length - 1 ? "\u00A0" : ""}
                  </span>
                );
              })}
            </span>
          );
        })}
      </h2>
    </div>
  );
}
