"use client";

import { usePathname, useRouter } from "next/navigation";

export type OfficerViewKey = "queue" | "policy-lab" | "map" | "analytics";

interface AdminViewPillNavProps {
  activeView?: OfficerViewKey;
  onSelectView?: (view: OfficerViewKey) => void;
}

const VIEWS: { key: OfficerViewKey; label: string; href: string }[] = [
  { key: "queue", label: "Triage Queue", href: "/admin/dashboard" },
  { key: "policy-lab", label: "Policy Lab (V1–V4)", href: "/admin/policy-lab" },
  { key: "map", label: "Spatial Hotspot Map", href: "/admin/map" },
  { key: "analytics", label: "Demand Forecasting", href: "/admin/analytics" },
];

export default function AdminViewPillNav({
  activeView,
  onSelectView,
}: AdminViewPillNavProps) {
  const pathname = usePathname();
  const router = useRouter();

  const currentKey: OfficerViewKey = activeView
    ? activeView
    : pathname === "/admin/policy-lab"
    ? "policy-lab"
    : pathname === "/admin/map"
    ? "map"
    : pathname === "/admin/analytics"
    ? "analytics"
    : "queue";

  return (
    <div className="flex items-center gap-6 border-b border-[#DCD9D0]">
      {VIEWS.map((view) => {
        const active = currentKey === view.key;
        return (
          <button
            key={view.key}
            type="button"
            onClick={() => {
              if (onSelectView) {
                onSelectView(view.key);
              } else {
                router.push(view.href);
              }
            }}
            className={`pb-2.5 text-sm font-medium transition-colors cursor-pointer ${
              active
                ? "border-b-2 border-[#154D3E] text-[#154D3E] font-semibold"
                : "text-[#525860] hover:text-[#14171A]"
            }`}
          >
            {view.label}
          </button>
        );
      })}
    </div>
  );
}
