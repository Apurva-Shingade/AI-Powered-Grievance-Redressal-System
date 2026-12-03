---
trigger: always_on
---

When creating or modifying any Next.js UI file inside `frontend/`:
- Always inspect `frontend/src/components/` and `frontend/components/` first for installed React Bits components (e.g., `CountUp`, `SplitText`, `SpotlightCard`, `Aurora`) alongside `components/ui/skiper-ui/`.
- Read the exact React Bits `.tsx` file before importing so prop types, default vs. named exports, and dependencies (`gsap` / `framer-motion`) match 100%.
- Add `"use client"` at the top of any page or wrapper rendering React Bits animations.
- Keep animations purposeful (hero headlines, KPI counters, highlight cards) without blocking form inputs, tables, or API calls.
