"use client";

import { usePathname, useRouter } from "next/navigation";
import { LayoutDashboard, BarChart3, Map as MapIcon, FileCode2, LogOut, ShieldCheck } from "lucide-react";
import { Link000, Link001 } from "@/components/ui/skiper-ui/skiper40";
import { Button } from "@/components/ui/button";
import { clearAdminSession } from "@/lib/admin-auth";
import { API_BASE_URL } from "@/lib/api";

export default function AdminNav() {
  const pathname = usePathname();
  const router = useRouter();

  const handleLogout = () => {
    clearAdminSession();
    router.push("/auth/login/admin");
  };

  const navItems = [
    { href: "/admin/dashboard", label: "Officer Queue", icon: LayoutDashboard },
    { href: "/admin/policy-lab", label: "Policy Lab (V1–V4)", icon: FileCode2 },
    { href: "/admin/analytics", label: "AI Forecast & Trends", icon: BarChart3 },
    { href: "/admin/map", label: "GIS Hotspot Map", icon: MapIcon },
  ];

  return (
    <nav className="bg-white border-b border-[#E4E4E7] px-4 sm:px-6 py-3.5 flex flex-wrap justify-between items-center gap-4 sticky top-0 z-40">
      <div className="flex items-center gap-3">
        <div className="bg-[#18181B] p-2 rounded-md text-white">
          <ShieldCheck size={20} />
        </div>
        <div>
          <h1 className="text-base sm:text-lg font-bold text-[#18181B] leading-tight">
            LokVani AI Officer Portal
          </h1>
          <div className="flex items-center gap-4 text-xs text-[#52525B]">
            <Link000 href="/">Citizen Home</Link000>
            <Link001 href={`${API_BASE_URL}/docs`}>API Docs</Link001>
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2 sm:gap-3">
        <div className="flex items-center gap-1 bg-[#F4F4F5] border border-[#E4E4E7] p-1 rounded-md">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href;
            return (
              <Link000
                key={item.href}
                href={item.href}
                className={`px-3 py-1.5 rounded-md text-xs sm:text-sm font-medium flex items-center gap-1.5 transition ${
                  active
                    ? "bg-white text-[#1D4ED8] border border-[#E4E4E7] font-semibold"
                    : "text-[#52525B] hover:text-[#18181B]"
                }`}
              >
                <Icon size={15} />
                <span className="hidden sm:inline">{item.label}</span>
              </Link000>
            );
          })}
        </div>

        <Button
          variant="ghost"
          size="icon"
          onClick={handleLogout}
          aria-label="Logout"
          title="Logout"
          className="text-[#B91C1C] hover:bg-[#FEF2F2] rounded-md cursor-pointer"
        >
          <LogOut size={18} />
        </Button>
      </div>
    </nav>
  );
}
