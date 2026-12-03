---
trigger: always_on
---

When creating or modifying any Next.js UI file inside `frontend/`:
- Always inspect `frontend/src/components/ui/skiper-ui/` (or `frontend/components/ui/skiper-ui/`) first and prioritize using installed Skiper UI components over generic Tailwind markup.
- Read the exact component `.tsx` file before importing so prop types and named/default exports match 100%.
- Add `"use client"` at the top of any component rendering animated Skiper UI or `framer-motion` elements.
- Preserve all existing FastAPI API integrations (`/grievance/submit`, `/ai/classify`, `/analytics/*`), form state, and Tailwind theme tokens.
